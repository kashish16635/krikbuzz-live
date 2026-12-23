import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  getMatchLeaderboard,
  PredictionError,
  submitPrediction,
} from '../services/predictions.js';

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export function createPredictionsRouter(db: DbClient, jwtSecret: string): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(jwtSecret);

  router.post(
    '/matches/:id/predictions',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const parsed = predictionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid prediction payload.',
        });
        return;
      }

      try {
        const prediction = await submitPrediction({
          db,
          matchId: String(req.params.id),
          userId: req.user!.id,
          userName: req.user!.name,
          innings: parsed.data.innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
        });
        res.status(201).json({ prediction });
      } catch (err) {
        if (err instanceof PredictionError) {
          res.status(err.statusCode).json({ error: err.message, ...(err.meta ?? {}) });
          return;
        }
        throw err;
      }
    }
  );

  router.get(
    '/matches/:id/predictions/me',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchRow = await db.queryOne<{ cycle: number }>(
        'SELECT cycle FROM matches WHERE id = $1',
        [req.params.id]
      );
      if (!matchRow) {
        res.status(404).json({ error: `Match "${req.params.id}" not found.` });
        return;
      }

      const rows = await db.query<{
        id: string;
        innings: number;
        over_num: number;
        bucket: string;
        points: number | null;
        status: string;
        actual_runs: number | null;
        created_at: string;
      }>(
        `SELECT id, innings, over_num, bucket, points, status, actual_runs, created_at
         FROM predictions
         WHERE match_id = $1 AND cycle = $2 AND user_id = $3
         ORDER BY innings DESC, over_num DESC`,
        [req.params.id, matchRow.cycle, req.user!.id]
      );

      res.json({
        predictions: rows.map((r) => ({
          id: r.id,
          innings: Number(r.innings),
          over: Number(r.over_num),
          bucket: r.bucket,
          points: r.points !== null ? Number(r.points) : null,
          status: r.status,
          actualRuns: r.actual_runs !== null ? Number(r.actual_runs) : null,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.get('/matches/:id/leaderboard', async (req, res) => {
    const matchExists = await db.queryOne<{ id: string }>(
      'SELECT id FROM matches WHERE id = $1',
      [req.params.id]
    );
    if (!matchExists) {
      res.status(404).json({ error: `Match "${req.params.id}" not found.` });
      return;
    }

    const leaderboard = await getMatchLeaderboard(db, String(req.params.id));
    res.json({ leaderboard });
  });

  return router;
}
