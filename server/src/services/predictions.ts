import crypto from 'node:crypto';
import { getActiveInnings, type MatchState } from '../cricket/engine.js';
import type { DbClient } from '../db/client.js';
import type { PubSubBus } from '../realtime/pubsub.js';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scoreBucketPrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = runsToBucket(actualRuns);
  const predIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predIdx - actualIdx);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

export class PredictionError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly meta?: Record<string, unknown>
  ) {
    super(message);
  }
}

export async function submitPrediction(params: {
  db: DbClient;
  matchId: string;
  userId: string;
  userName: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}) {
  const { db, matchId, userId, userName, innings, over, bucket } = params;

  return db.transaction(async (tx) => {
    const matchRow = await tx.queryOne<{
      id: string;
      cycle: number;
      status: string;
      state_json: string;
    }>('SELECT id, cycle, status, state_json FROM matches WHERE id = $1', [matchId]);

    if (!matchRow) {
      throw new PredictionError(404, `Match "${matchId}" not found.`);
    }

    const state = JSON.parse(matchRow.state_json) as MatchState;
    if (state.status === 'completed') {
      throw new PredictionError(409, 'Match cycle has already completed.');
    }

    if (innings !== state.activeInnings) {
      throw new PredictionError(
        409,
        `Innings ${innings} is not active (currently in innings ${state.activeInnings}).`,
        { activeInnings: state.activeInnings }
      );
    }

    if (over < 1 || over > state.oversLimit) {
      throw new PredictionError(
        400,
        `Over must be between 1 and ${state.oversLimit}.`
      );
    }

    const inn = getActiveInnings(state);
    if (over <= inn.startedOver) {
      const openOver = inn.startedOver + 1 <= state.oversLimit ? inn.startedOver + 1 : null;
      throw new PredictionError(
        409,
        `Predictions for over ${over} are locked because over ${over} has already started.`,
        { startedOver: inn.startedOver, openOver }
      );
    }

    const existing = await tx.queryOne<{ id: string }>(
      `SELECT id FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND user_id = $3 AND innings = $4 AND over_num = $5`,
      [matchId, matchRow.cycle, userId, innings, over]
    );
    if (existing) {
      throw new PredictionError(
        409,
        `Duplicate prediction: you already predicted innings ${innings}, over ${over}.`
      );
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await tx.execute(
      `INSERT INTO predictions (id, match_id, cycle, user_id, user_name, innings, over_num, bucket, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
      [id, matchId, matchRow.cycle, userId, userName, innings, over, bucket, now]
    );

    return {
      id,
      matchId,
      cycle: matchRow.cycle,
      userId,
      userName,
      innings,
      over,
      bucket,
      status: 'pending' as const,
      points: null,
      createdAt: now,
    };
  });
}

export async function scoreCompletedOverPredictions(params: {
  db: DbClient;
  pubsub: PubSubBus;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  totalRuns: number;
}): Promise<void> {
  const { db, pubsub, matchId, cycle, innings, over, totalRuns } = params;
  const now = new Date().toISOString();

  const updatedCount = await db.transaction(async (tx) => {
    const pendingRows = await tx.query<{
      id: string;
      bucket: PredictionBucket;
    }>(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'`,
      [matchId, cycle, innings, over]
    );

    for (const row of pendingRows) {
      const points = scoreBucketPrediction(row.bucket, totalRuns);
      await tx.execute(
        `UPDATE predictions
         SET status = 'scored', points = $1, actual_runs = $2, scored_at = $3
         WHERE id = $4`,
        [points, totalRuns, now, row.id]
      );
    }

    return pendingRows.length;
  });

  if (updatedCount > 0) {
    const leaderboard = await getMatchLeaderboard(db, matchId);
    await pubsub.publish(matchId, {
      type: 'leaderboard',
      matchId,
      payload: {
        type: 'leaderboard',
        matchId,
        innings,
        over,
        actualRuns: totalRuns,
        actualBucket: runsToBucket(totalRuns),
        leaderboard,
      },
    });
  }
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  closeHits: number;
}

export async function getMatchLeaderboard(
  db: DbClient,
  matchId: string
): Promise<LeaderboardEntry[]> {
  const rows = await db.query<{
    user_id: string;
    user_name: string;
    total_points: number | string;
    predictions_count: number | string;
    exact_hits: number | string;
    close_hits: number | string;
  }>(
    `SELECT
       user_id,
       MAX(user_name) AS user_name,
       COALESCE(SUM(COALESCE(points, 0)), 0) AS total_points,
       COUNT(*) AS predictions_count,
       SUM(CASE WHEN points = 10 THEN 1 ELSE 0 END) AS exact_hits,
       SUM(CASE WHEN points = 3 THEN 1 ELSE 0 END) AS close_hits
     FROM predictions
     WHERE match_id = $1
     GROUP BY user_id
     ORDER BY total_points DESC, exact_hits DESC, predictions_count ASC`,
    [matchId]
  );

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    userName: row.user_name,
    points: Number(row.total_points),
    predictionsCount: Number(row.predictions_count),
    exactHits: Number(row.exact_hits),
    closeHits: Number(row.close_hits),
  }));
}
