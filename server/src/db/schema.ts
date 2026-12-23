import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { AppConfig } from '../config.js';
import type { DbClient } from './client.js';

export async function runMigrations(db: DbClient): Promise<void> {
  const boolCol = db.dialect === 'postgres' ? 'BOOLEAN' : 'INTEGER';

  await db.execDDL(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL,
      overs_limit INTEGER NOT NULL,
      team1 TEXT NOT NULL,
      team2 TEXT NOT NULL,
      status TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      last_seq INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL,
      innings_summaries_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      over_label TEXT NOT NULL,
      runs INTEGER NOT NULL,
      batter_runs INTEGER NOT NULL,
      extras INTEGER NOT NULL,
      extra_type TEXT,
      is_legal ${boolCol} NOT NULL,
      is_wicket ${boolCol} NOT NULL,
      wicket_type TEXT,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      commentary TEXT NOT NULL,
      scoreboard_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_seq ON balls(match_id, cycle, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL,
      points INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      actual_runs INTEGER,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE(match_id, cycle, user_id, innings, over_num)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions(match_id, cycle, innings, over_num, status);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      endpoint TEXT NOT NULL UNIQUE,
      keys_json TEXT NOT NULL,
      user_id TEXT,
      match_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export async function seedOptionalAdmin(db: DbClient, config: AppConfig): Promise<void> {
  if (!config.adminEmail || !config.adminPassword) {
    return;
  }

  const email = config.adminEmail.toLowerCase();
  const existing = await db.queryOne<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  const passwordHash = await bcrypt.hash(config.adminPassword, 10);
  const now = new Date().toISOString();

  if (!existing) {
    await db.execute(
      `INSERT INTO users (id, email, name, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, 'admin', $5)`,
      [crypto.randomUUID(), email, config.adminName, passwordHash, now]
    );
  } else {
    await db.execute(
      `UPDATE users SET role = 'admin', password_hash = $1, name = $2 WHERE id = $3`,
      [passwordHash, config.adminName, existing.id]
    );
  }
}
