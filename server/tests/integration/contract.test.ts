import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { buildApplication } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

function openWs(url: string): Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(String(data)));
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(fn: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

test('full API and WebSocket contract verification (M1-M6, G2)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-contract-'));
  const sqlitePath = path.join(tmpDir, 'test.db');
  const adminPassword = 'StrongAdminPassword!123';

  const config = loadConfig({
    nodeEnv: 'test',
    sqlitePath,
    jwtSecret: 'test-contract-jwt-secret-key-at-least-32-chars',
    adminEmail: 'admin@krikbuzz.live',
    adminPassword,
    demoOversPerInnings: 4,
    llmProvider: 'fallback',
  });

  const ctx = await buildApplication(config, { startSimulator: false });
  await new Promise<void>((resolve) => ctx.httpServer.listen(0, '127.0.0.1', resolve));
  const port = (ctx.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  try {
    // 1. GET /api/health -> { "status": "ok" }
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { status: 'ok' });

    // 2. Auth signup (role escalation ignored -> always 'fan') + login
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan1@example.com',
        password: 'password123',
        name: 'Fan One',
        role: 'admin',
      }),
    });
    assert.equal(signupRes.status, 201);
    const fanAuth = (await signupRes.json()) as { token: string; user: { role: string } };
    assert.equal(fanAuth.user.role, 'fan');
    assert.ok(fanAuth.token);

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: adminPassword }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminAuth = (await adminLoginRes.json()) as { token: string; user: { role: string } };
    assert.equal(adminAuth.user.role, 'admin');

    // 3. Admin-only simulate enforcement (401 unauth, 403 fan, 200 admin)
    const simUnauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(simUnauth.status, 401);

    const simFan = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAuth.token}` },
    });
    assert.equal(simFan.status, 403);

    // 4. GET /api/matches & GET /api/matches/demo/balls?since=<seq>
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesJson = (await matchesRes.json()) as {
      matches: Array<{ id: string; lastSeq: number; innings: number; nextPredictableOver: number }>;
    };
    const demo = matchesJson.matches.find((m) => m.id === 'demo');
    assert.ok(demo);
    const startSeq = demo.lastSeq;

    const ballsSinceRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${startSeq - 3}`);
    assert.equal(ballsSinceRes.status, 200);
    const ballsSinceJson = (await ballsSinceRes.json()) as { balls: Array<{ seq: number }> };
    assert.equal(ballsSinceJson.balls.length, 3);
    assert.deepEqual(
      ballsSinceJson.balls.map((b) => b.seq),
      [startSeq - 2, startSeq - 1, startSeq]
    );

    // 5. Reconnect replay over WebSocket /ws?matchId=demo&since=<seq>
    // Simulate 3 balls while disconnected
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAuth.token}`,
        },
        body: JSON.stringify({ batterRuns: 2 }),
      });
      assert.equal(r.status, 200);
    }

    const { ws, messages } = await openWs(`${wsBase}/ws?matchId=demo&since=${startSeq}`);
    await waitFor(() => messages.filter((m) => m.type === 'ball').length >= 3);

    // Simulate 1 more live ball while connected
    await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ batterRuns: 4 }),
    });

    await waitFor(() => messages.filter((m) => m.type === 'ball').length >= 4);
    const ballSeqs = messages.filter((m) => m.type === 'ball').map((m) => Number(m.seq));
    assert.deepEqual(ballSeqs, [startSeq + 1, startSeq + 2, startSeq + 3, startSeq + 4]);
    ws.close();

    // 6. Predictions: submit for next open over, verify locking & no double predictions, score over
    const freshMatches = (await (await fetch(`${baseUrl}/api/matches`)).json()) as typeof matchesJson;
    const openOver = freshMatches.matches.find((m) => m.id === 'demo')!.nextPredictableOver;

    const predOk = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanAuth.token}`,
      },
      body: JSON.stringify({ innings: 1, over: openOver, bucket: '6-10' }),
    });
    assert.equal(predOk.status, 201);

    // Duplicate rejected with 409
    const predDup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanAuth.token}`,
      },
      body: JSON.stringify({ innings: 1, over: openOver, bucket: '0-5' }),
    });
    assert.equal(predDup.status, 409);

    // Finish current over, then complete `openOver` with 6x1 = 6 runs ('6-10' -> 10 pts)
    await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ action: 'complete_over', batterRuns: 1 }),
    });
    await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAuth.token}`,
      },
      body: JSON.stringify({ action: 'complete_over', batterRuns: 1 }),
    });

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbJson = (await lbRes.json()) as {
      leaderboard: Array<{ userName: string; points: number }>;
    };
    assert.equal(lbJson.leaderboard[0].userName, 'Fan One');
    assert.equal(lbJson.leaderboard[0].points, 10);

    // 7. Fan chat: AI moderation blocks abuse (422) and rate limit blocks >5 msgs/10s (429)
    const abusiveRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanAuth.token}`,
      },
      body: JSON.stringify({ text: 'you are a fucking idiot' }),
    });
    assert.equal(abusiveRes.status, 422);

    for (let i = 0; i < 5; i++) {
      const chatOk = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanAuth.token}`,
        },
        body: JSON.stringify({ text: `Great shot #${i + 1}!` }),
      });
      assert.equal(chatOk.status, 201);
    }

    const chatLimited = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanAuth.token}`,
      },
      body: JSON.stringify({ text: '6th message within 10s' }),
    });
    assert.equal(chatLimited.status, 429);

    // 8. Ask the match: grounded answer + refusal
    const askTop = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(askTop.status, 200);
    const askTopJson = (await askTop.json()) as { answer: string; refused: boolean };
    assert.equal(askTopJson.refused, false);
    assert.ok(askTopJson.answer.length > 10);

    const askWeather = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather forecast tomorrow?' }),
    });
    assert.equal(askWeather.status, 200);
    const askWeatherJson = (await askWeather.json()) as { answer: string; refused: boolean };
    assert.equal(askWeatherJson.refused, true);
  } finally {
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
