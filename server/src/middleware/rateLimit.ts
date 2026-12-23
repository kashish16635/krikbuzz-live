import type { NextFunction, Response } from 'express';
import { Redis } from 'ioredis';
import type { AuthenticatedRequest } from './auth.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAfterMs: number;
  limit: number;
}

export interface SlidingWindowLimiter {
  check(key: string): Promise<RateLimitResult>;
  close(): Promise<void>;
}

/**
 * Exact in-memory sliding-window rate limiter (stores per-key timestamps).
 * Automatically prunes idle keys to prevent unbounded memory growth.
 */
export class MemorySlidingWindowLimiter implements SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly nowFn: () => number = () => Date.now()
  ) {
    this.cleanupTimer = setInterval(() => this.prune(), Math.max(windowMs * 3, 30_000));
    this.cleanupTimer.unref();
  }

  async check(key: string): Promise<RateLimitResult> {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (list.length >= this.maxRequests) {
      const oldest = list[0];
      const resetAfterMs = Math.max(1, oldest + this.windowMs - now);
      this.hits.set(key, list);
      return {
        allowed: false,
        remaining: 0,
        resetAfterMs,
        limit: this.maxRequests,
      };
    }

    list.push(now);
    this.hits.set(key, list);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - list.length),
      resetAfterMs: this.windowMs,
      limit: this.maxRequests,
    };
  }

  private prune(): void {
    const cutoff = this.nowFn() - this.windowMs;
    for (const [key, timestamps] of this.hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, fresh);
      }
    }
  }

  async close(): Promise<void> {
    clearInterval(this.cleanupTimer);
    this.hits.clear();
  }
}

/**
 * Distributed Redis sorted-set sliding-window limiter for multi-instance deployments.
 */
export class RedisSlidingWindowLimiter implements SlidingWindowLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  async check(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const redisKey = `ratelimit:${key}`;
    const member = `${now}-${Math.random().toString(36).slice(2, 9)}`;

    // Atomic sliding-window Lua script prevents race conditions across instances.
    const lua = `
      redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1])
      local count = redis.call('ZCARD', KEYS[1])
      if count >= tonumber(ARGV[2]) then
        local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
        local reset = tonumber(ARGV[4])
        if oldest[2] then
          reset = math.max(1, tonumber(oldest[2]) + tonumber(ARGV[4]) - tonumber(ARGV[3]))
        end
        return {0, 0, reset}
      end
      redis.call('ZADD', KEYS[1], ARGV[3], ARGV[5])
      redis.call('PEXPIRE', KEYS[1], ARGV[4])
      return {1, tonumber(ARGV[2]) - count - 1, tonumber(ARGV[4])}
    `;

    const res = (await this.redis.eval(
      lua,
      1,
      redisKey,
      String(cutoff),
      String(this.maxRequests),
      String(now),
      String(this.windowMs),
      member
    )) as [number, number, number];

    return {
      allowed: res[0] === 1,
      remaining: Number(res[1]),
      resetAfterMs: Number(res[2]),
      limit: this.maxRequests,
    };
  }

  async close(): Promise<void> {
    // Shared Redis lifecycle managed by server bootstrap
  }
}

export async function enforceRateLimit(
  limiter: SlidingWindowLimiter,
  prefix: string,
  req: AuthenticatedRequest,
  res: Response,
  errorLabel?: string
): Promise<boolean> {
  const actor = req.user?.id ?? req.ip ?? 'anonymous';
  const matchId = req.params.id ?? 'global';
  const result = await limiter.check(`${prefix}:${matchId}:${actor}`);

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));

  if (!result.allowed) {
    const retryAfterSec = Math.ceil(result.resetAfterMs / 1000);
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error:
        errorLabel ||
        `Rate limit exceeded: max ${result.limit} messages per 10 seconds. Please wait ${retryAfterSec}s.`,
      retryAfterMs: result.resetAfterMs,
    });
    return false;
  }

  return true;
}

export function createRateLimitMiddleware(limiter: SlidingWindowLimiter, prefix: string) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const allowed = await enforceRateLimit(limiter, prefix, req, res);
    if (allowed) next();
  };
}
