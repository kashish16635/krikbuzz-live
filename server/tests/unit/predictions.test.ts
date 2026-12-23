import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { applyBall, createInitialMatchState } from '../../src/cricket/engine.js';
import { createDbClient } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/schema.js';
import { MemoryPubSubBus } from '../../src/realtime/pubsub.js';
import {
  getMatchLeaderboard,
  PredictionError,
  scoreBucketPrediction,
  scoreCompletedOverPredictions,
  submitPrediction,
} from '../../src/services/predictions.js';

test('scoreBucketPrediction awards 10 for exact, 3 for adjacent, 0 otherwise', () => {
  assert.equal(scoreBucketPrediction('0-5', 0), 10);
  assert.equal(scoreBucketPrediction('0-5', 5), 10);
  assert.equal(scoreBucketPrediction('0-5', 6), 3);
  assert.equal(scoreBucketPrediction('0-5', 11), 0);

  assert.equal(scoreBucketPrediction('6-10', 8), 10);
  assert.equal(scoreBucketPrediction('6-10', 4), 3);
  assert.equal(scoreBucketPrediction('6-10', 14), 3);

  assert.equal(scoreBucketPrediction('11+', 16), 10);
  assert.equal(scoreBucketPrediction('11+', 9), 3);
  assert.equal(scoreBucketPrediction('11+', 2), 0);
});

test('predictions enforce over-start locking, uniqueness, and live leaderboard scoring', async () => {
  const db = createDbClient({ databaseUrl: null, sqlitePath: ':memory:' });
  await runMigrations(db);
  const pubsub = new MemoryPubSubBus('test');

  const now = new Date().toISOString();
  const initialState = createInitialMatchState({ matchId: 'demo', title: 'Demo', oversLimit: 5 });
  await db.execute(
    `INSERT INTO matches (id, title, format, overs_limit, team1, team2, status, cycle, last_seq, state_json, innings_summaries_json, created_at, updated_at)
     VALUES ('demo', 'Demo', 'T10', 5, 'IND', 'AUS', 'live', 1, 0, $1, '[]', $2, $2)`,
    [JSON.stringify(initialState), now]
  );

  // Fan 1 predicts Over 1 ('6-10') before Over 1 starts
  const p1 = await submitPrediction({
    db,
    matchId: 'demo',
    userId: 'u1',
    userName: 'Alice',
    innings: 1,
    over: 1,
    bucket: '6-10',
  });
  assert.equal(p1.status, 'pending');

  // Duplicate prediction for same user/over rejected with 409
  await assert.rejects(
    () =>
      submitPrediction({
        db,
        matchId: 'demo',
        userId: 'u1',
        userName: 'Alice',
        innings: 1,
        over: 1,
        bucket: '11+',
      }),
    (err: unknown) => err instanceof PredictionError && err.statusCode === 409
  );

  // Even a wide ball starts Over 1 and locks Over 1 predictions
  const afterWide = applyBall(initialState, { batterRuns: 0, extras: 1, extraType: 'wd' }, crypto.randomUUID());
  await db.execute('UPDATE matches SET state_json = $1, last_seq = $2 WHERE id = $3', [
    JSON.stringify(afterWide.nextState),
    afterWide.nextState.lastSeq,
    'demo',
  ]);

  await assert.rejects(
    () =>
      submitPrediction({
        db,
        matchId: 'demo',
        userId: 'u2',
        userName: 'Bob',
        innings: 1,
        over: 1,
        bucket: '0-5',
      }),
    (err: unknown) => err instanceof PredictionError && err.statusCode === 409
  );

  // Fan 2 predicts Over 2 while Over 1 is active
  await submitPrediction({
    db,
    matchId: 'demo',
    userId: 'u2',
    userName: 'Bob',
    innings: 1,
    over: 2,
    bucket: '11+',
  });

  // Score Over 1 with 8 runs -> Alice gets 10 pts
  await scoreCompletedOverPredictions({
    db,
    pubsub,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    totalRuns: 8,
  });

  const lb = await getMatchLeaderboard(db, 'demo');
  assert.equal(lb[0].userName, 'Alice');
  assert.equal(lb[0].points, 10);
  assert.equal(lb[0].exactHits, 1);

  await pubsub.close();
  await db.close();
});
