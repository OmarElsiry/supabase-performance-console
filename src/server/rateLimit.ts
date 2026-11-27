import type { NextFunction, Request, Response } from 'express';
import { RateLimitError } from './errors';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  now?: () => number;
}

/**
 * Sliding-window per-client rate limiter to protect Express and Supabase
 * endpoints from abusive bursts and credential stuffing.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly now: () => number;

  constructor(options: RateLimiterOptions) {
    this.windowMs = Math.max(1000, options.windowMs);
    this.maxRequests = Math.max(1, options.maxRequests);
    this.now = options.now ?? (() => Date.now());
  }

  public consume(clientKey: string): RateLimitResult {
    const current = this.now();
    const windowStart = current - this.windowMs;
    const timestamps = (this.hits.get(clientKey) ?? []).filter((ts) => ts > windowStart);

    if (timestamps.length >= this.maxRequests) {
      const oldestInWindow = timestamps[0] ?? current;
      const resetAtMs = oldestInWindow + this.windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - current) / 1000));
      this.hits.set(clientKey, timestamps);

      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    timestamps.push(current);
    this.hits.set(clientKey, timestamps);

    const oldestInWindow = timestamps[0] ?? current;
    const resetAtMs = oldestInWindow + this.windowMs;

    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  public reset(clientKey?: string): void {
    if (clientKey) {
      this.hits.delete(clientKey);
    } else {
      this.hits.clear();
    }
  }

  public getTrackedClientCount(): number {
    return this.hits.size;
  }
}

export function resolveClientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    typeof forwarded === 'string' && forwarded.length > 0
      ? forwarded.split(',')[0].trim()
      : req.ip || req.socket.remoteAddress || 'unknown';
  return ip;
}

export function createRateLimitMiddleware(limiter: SlidingWindowRateLimiter) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = resolveClientKey(req);
    const result = limiter.consume(key);

    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));

    if (!result.allowed) {
      next(new RateLimitError(result.retryAfterSeconds));
      return;
    }

    next();
  };
}
