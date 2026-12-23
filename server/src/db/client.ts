import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Pool, type PoolClient } from 'pg';

export type DbDialect = 'postgres' | 'sqlite';

export interface QueryExecutor {
  dialect: DbDialect;
  query<T extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
}

export interface DbClient extends QueryExecutor {
  execDDL(sql: string): Promise<void>;
  transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Translates PostgreSQL-style `$1, $2` positional parameters to SQLite `?`
 * placeholders while ignoring string literals and supporting repeated params.
 */
export function bindPostgresToSqlite(sql: string, params: unknown[] = []): { sql: string; params: SQLInputValue[] } {
  const mappedParams: SQLInputValue[] = [];
  let out = '';
  let i = 0;
  let inSingleQuote = false;

  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      i += 1;
      continue;
    }

    if (!inSingleQuote && ch === '$') {
      let j = i + 1;
      while (j < sql.length && sql[j] >= '0' && sql[j] <= '9') {
        j += 1;
      }
      if (j > i + 1) {
        const index = Number(sql.slice(i + 1, j)) - 1;
        if (index < 0 || index >= params.length) {
          throw new Error(`Missing SQL parameter $${index + 1}`);
        }
        const val = params[index];
        mappedParams.push(toSqliteValue(val));
        out += '?';
        i = j;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return { sql: out, params: mappedParams };
}

function toSqliteValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') {
    return value;
  }
  if (value instanceof Uint8Array) return value;
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

class SqliteDbClient implements DbClient {
  public readonly dialect: DbDialect = 'sqlite';
  private readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(filePath: string) {
    if (filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    this.db = new DatabaseSync(filePath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  }

  async execDDL(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const bound = bindPostgresToSqlite(sql, params);
    const stmt = this.db.prepare(bound.sql);
    return stmt.all(...bound.params) as unknown as T[];
  }

  async queryOne<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
    const bound = bindPostgresToSqlite(sql, params);
    const stmt = this.db.prepare(bound.sql);
    const result = stmt.run(...bound.params);
    return { rowCount: Number(result.changes ?? 0) };
  }

  async transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const isOuter = this.txDepth === 0;
    const savepoint = `sp_${this.txDepth}`;
    this.txDepth += 1;

    if (isOuter) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT ${savepoint}`);
    }

    try {
      const result = await fn(this);
      if (isOuter) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      return result;
    } catch (error) {
      if (isOuter) {
        this.db.exec('ROLLBACK');
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      }
      throw error;
    } finally {
      this.txDepth -= 1;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PostgresExecutor implements QueryExecutor {
  public readonly dialect: DbDialect = 'postgres';
  constructor(protected readonly runner: Pool | PoolClient) {}

  async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.runner.query<T>(sql, params);
    return res.rows;
  }

  async queryOne<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
    const res = await this.runner.query(sql, params);
    return { rowCount: res.rowCount ?? 0 };
  }
}

class PostgresDbClient extends PostgresExecutor implements DbClient {
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    const needsSsl = !databaseUrl.includes('localhost') && !databaseUrl.includes('127.0.0.1');
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: needsSsl ? { rejectUnauthorized: false } : false,
      max: 20,
    });
    super(pool);
    this.pool = pool;
  }

  async execDDL(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txExecutor = new PostgresExecutor(client);
      const result = await fn(txExecutor);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createDbClient(options: { databaseUrl: string | null; sqlitePath: string }): DbClient {
  if (options.databaseUrl) {
    return new PostgresDbClient(options.databaseUrl);
  }
  return new SqliteDbClient(options.sqlitePath);
}
