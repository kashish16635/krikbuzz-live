import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import type { PushService } from '../services/push.js';

const subscribeSchema = z.object({
  matchId: z.string().trim().min(1).default('demo'),
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

export function createPushRouter(push: PushService, jwtSecret: string): Router {
  const router = Router();
  const { optionalAuth } = createAuthMiddleware(jwtSecret);

  router.get('/push/vapid-key', (_req, res) => {
    res.json({ publicKey: push.publicKey });
  });

  router.post('/push/subscribe', optionalAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subscription.' });
      return;
    }

    await push.subscribe({
      endpoint: parsed.data.subscription.endpoint,
      keys: parsed.data.subscription.keys,
      userId: req.user?.id ?? null,
      matchId: parsed.data.matchId,
    });

    res.status(201).json({ subscribed: true });
  });

  return router;
}
