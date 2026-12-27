import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { DbClient } from '../db/client.js';
import {
  createAuthMiddleware,
  signToken,
  type AuthenticatedRequest,
  type AuthUser,
} from '../middleware/auth.js';

const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().trim().min(1, 'Name is required').max(60),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export function createAuthRouter(db: DbClient, config: AppConfig): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(config.jwtSecret);

  router.post('/auth/signup', async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup data.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.queryOne<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      email,
    ]);
    if (existing) {
      res.status(409).json({ error: 'Account already exists with this email. Please log in instead.' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    // Role is ALWAYS enforced as 'fan' on public signup to prevent privilege escalation.
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email,
      name: parsed.data.name,
      role: 'fan',
    };

    await db.execute(
      `INSERT INTO users (id, email, name, password_hash, role, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user.id, user.email, user.name, passwordHash, user.role, new Date().toISOString()]
    );

    const token = signToken(user, config.jwtSecret, config.jwtExpiresIn);
    res.status(201).json({ token, user });
  });

  router.post('/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login data.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const row = await db.queryOne<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      role: 'fan' | 'admin';
    }>('SELECT id, email, name, password_hash, role FROM users WHERE email = $1', [email]);

    if (!row) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const ok = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!ok) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user: AuthUser = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
    };

    const token = signToken(user, config.jwtSecret, config.jwtExpiresIn);
    res.json({ token, user });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
