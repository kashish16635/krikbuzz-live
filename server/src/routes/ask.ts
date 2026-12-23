import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { LlmClient } from '../services/ai.js';
import { askTheMatch } from '../services/qa.js';

const askBodySchema = z.object({
  question: z.string().trim().min(2, 'Question is required.').max(300),
});

export function createAskRouter(db: DbClient, llm: LlmClient, jwtSecret: string): Router {
  const router = Router();
  const { optionalAuth } = createAuthMiddleware(jwtSecret);

  router.post('/matches/:id/ask', optionalAuth, async (req, res) => {
    const parsed = askBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid question.' });
      return;
    }

    const matchExists = await db.queryOne<{ id: string }>(
      'SELECT id FROM matches WHERE id = $1',
      [req.params.id]
    );
    if (!matchExists) {
      res.status(404).json({ error: `Match "${req.params.id}" not found.` });
      return;
    }

    const result = await askTheMatch({
      db,
      matchId: String(req.params.id),
      question: parsed.data.question,
      llm,
    });

    res.json(result);
  });

  return router;
}
