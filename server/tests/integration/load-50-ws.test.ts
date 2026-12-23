import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { buildApplication } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

test('Realtime benchmark: 50 concurrent WS clients receive every ball <1s + reconnect replay', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-load50-'));
  const sqlitePath = path.join(tmpDir, 'load.db');

  const config = loadConfig({
    nodeEnv: 'test',
    sqlitePath,
    jwtSecret: 'load-test-secret-key-at-least-32-chars',
    llmProvider: 'fallback',
  });

  const ctx = await buildApplication(config, { startSimulator: false });
  await new Promise<void>((r) => ctx.httpServer.listen(0, '127.0.0.1', r));
  const port = (ctx.httpServer.address() as AddressInfo).port;
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  const row = await ctx.db.queryOne<{ last_seq: number }>(
    "SELECT last_seq FROM matches WHERE id = 'demo'"
  );
  const baseSeq = Number(row!.last_seq);

  const clients: Array<{ ws: WebSocket; seqs: number[]; timestamps: Map<number, number> }> = [];

  try {
    // Open 50 simultaneous clients
    await Promise.all(
      Array.from({ length: 50 }, () => {
        return new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${wsUrl}&since=${baseSeq}`);
          const entry = { ws, seqs: [] as number[], timestamps: new Map<number, number>() };
          clients.push(entry);

          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'ball') {
              entry.seqs.push(Number(msg.seq));
              entry.timestamps.set(Number(msg.seq), Date.now());
            }
          });
          ws.on('open', () => resolve());
          ws.on('error', reject);
        });
      })
    );

    // Emit 3 balls and measure fan-out latency to all 50 clients
    const targetSeqs = [baseSeq + 1, baseSeq + 2, baseSeq + 3];
    const emittedAt = new Map<number, number>();

    for (let i = 0; i < 3; i++) {
      const start = Date.now();
      const ball = await ctx.simulator.bowlNextBall('demo', { batterRuns: i === 2 ? 6 : 1 });
      emittedAt.set(ball.seq, start);
      await new Promise((r) => setTimeout(r, 40));
    }

    const deadline = Date.now() + 2000;
    while (
      clients.some((c) => c.seqs.length < 3) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }

    let maxLatencyMs = 0;
    for (const c of clients) {
      assert.deepEqual(c.seqs, targetSeqs);
      for (const seq of targetSeqs) {
        const latency = (c.timestamps.get(seq) ?? Infinity) - (emittedAt.get(seq) ?? 0);
        if (latency > maxLatencyMs) maxLatencyMs = latency;
      }
    }

    assert.ok(maxLatencyMs < 1000, `Expected max delivery latency < 1000ms, got ${maxLatencyMs}ms`);

    // Verify staggered reconnect replay: drop 15 clients, emit 2 balls, reconnect with since = baseSeq + 3
    for (let i = 0; i < 15; i++) {
      clients[i].ws.close();
    }
    await ctx.simulator.bowlNextBall('demo', { batterRuns: 4 });
    await ctx.simulator.bowlNextBall('demo', { batterRuns: 2 });

    const reconnected: number[][] = [];
    await Promise.all(
      Array.from({ length: 15 }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const seqs: number[] = [];
          reconnected[idx] = seqs;
          const ws = new WebSocket(`${wsUrl}&since=${baseSeq + 3}`);
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'ball') {
              seqs.push(Number(msg.seq));
              if (seqs.length === 2) {
                ws.close();
                resolve();
              }
            }
          });
          ws.on('error', reject);
        });
      })
    );

    for (const seqs of reconnected) {
      assert.deepEqual(seqs, [baseSeq + 4, baseSeq + 5]);
    }
  } finally {
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.close();
      }
    }
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
