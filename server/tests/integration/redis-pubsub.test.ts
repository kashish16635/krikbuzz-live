import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { buildApplication } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { MemoryPubSubBus } from '../../src/realtime/pubsub.js';

test('G1: 2 independent WS instances fan out balls across shared pub/sub bus', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-g1-'));
  const sqlitePath = path.join(tmpDir, 'shared.db');
  const sharedBus = new MemoryPubSubBus('cluster-bus');

  const cfg1 = loadConfig({
    nodeEnv: 'test',
    sqlitePath,
    instanceId: 'api-1',
    jwtSecret: 'shared-cluster-jwt-secret-32-chars-min',
    llmProvider: 'fallback',
  });
  const cfg2 = loadConfig({
    nodeEnv: 'test',
    sqlitePath,
    instanceId: 'api-2',
    jwtSecret: 'shared-cluster-jwt-secret-32-chars-min',
    llmProvider: 'fallback',
  });

  const app1 = await buildApplication(cfg1, { startSimulator: false, customPubSub: sharedBus });
  const app2 = await buildApplication(cfg2, { startSimulator: false, customPubSub: sharedBus });

  await new Promise<void>((r) => app1.httpServer.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => app2.httpServer.listen(0, '127.0.0.1', r));

  const port2 = (app2.httpServer.address() as AddressInfo).port;
  const matches = await app1.db.queryOne<{ last_seq: number }>(
    "SELECT last_seq FROM matches WHERE id = 'demo'"
  );
  const startSeq = Number(matches!.last_seq);

  try {
    // Client connects ONLY to instance 2
    const ws = new WebSocket(`ws://127.0.0.1:${port2}/ws?matchId=demo&since=${startSeq}`);
    const received: Array<{ type: string; seq: number; runs: number }> = [];

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') received.push(msg);
    });

    // Instance 1 bowls a 6!
    await app1.simulator.bowlNextBall('demo', { batterRuns: 6 });

    const deadline = Date.now() + 2000;
    while (received.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(received.length, 1);
    assert.equal(received[0].seq, startSeq + 1);
    assert.equal(received[0].runs, 6);
    ws.close();
  } finally {
    await app1.close();
    await app2.close();
    await sharedBus.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
