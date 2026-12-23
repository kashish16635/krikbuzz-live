import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { enforceRateLimit, type SlidingWindowLimiter } from '../middleware/rateLimit.js';
import type { PubSubBus } from '../realtime/pubsub.js';
import type { LlmClient } from '../services/ai.js';
import { moderateChatMessage } from '../services/moderation.js';

const chatBodySchema = z.object({
  text: z.string().trim().min(1, 'Chat message cannot be empty.').max(280, 'Max 280 characters.'),
});

export function createChatRouter(params: {
  db: DbClient;
  pubsub: PubSubBus;
  llm: LlmClient;
  limiter: SlidingWindowLimiter;
  shieldLimiter?: SlidingWindowLimiter;
  jwtSecret: string;
}): Router {
  const { db, pubsub, llm, limiter, shieldLimiter, jwtSecret } = params;
  const router = Router();
  const { requireAuth } = createAuthMiddleware(jwtSecret);

  router.get('/matches/:id/chat', async (req, res) => {
    const rows = await db.query<{
      id: string;
      match_id: string;
      user_id: string;
      user_name: string;
      user_role: string;
      text: string;
      created_at: string;
    }>(
      `SELECT id, match_id, user_id, user_name, user_role, text, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT 60`,
      [req.params.id]
    );

    res.json({
      messages: rows.reverse().map((r) => ({
        type: 'chat' as const,
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        userName: r.user_name,
        userRole: r.user_role,
        text: r.text,
        createdAt: r.created_at,
      })),
    });
  });

  router.post(
    '/matches/:id/chat',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      if (shieldLimiter) {
        const shieldOk = await enforceRateLimit(shieldLimiter, 'chat-shield', req, res);
        if (!shieldOk) return;
      }

      const matchId = String(req.params.id);
      const matchExists = await db.queryOne<{ id: string }>(
        'SELECT id FROM matches WHERE id = $1',
        [matchId]
      );
      if (!matchExists) {
        res.status(404).json({ error: `Match "${matchId}" not found.` });
        return;
      }

      const parsed = chatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat text.' });
        return;
      }

      const moderation = await moderateChatMessage(parsed.data.text, llm);
      if (!moderation.allowed) {
        res.status(422).json({
          error: moderation.reason || 'Message blocked by AI moderation.',
          moderated: true,
          layer: moderation.layer,
        });
        return;
      }

      const withinLimit = await enforceRateLimit(limiter, 'chat', req, res);
      if (!withinLimit) return;

      const message = {
        type: 'chat' as const,
        id: crypto.randomUUID(),
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        text: parsed.data.text,
        createdAt: new Date().toISOString(),
      };

      await db.execute(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          message.id,
          message.matchId,
          message.userId,
          message.userName,
          message.userRole,
          message.text,
          message.createdAt,
        ]
      );

      await pubsub.publish(matchId, {
        type: 'chat',
        matchId,
        payload: message,
      });

      res.status(201).json({ message });
    }
  );

  return router;
}
