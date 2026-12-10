import { Request, Response } from 'express';
import { SlidingWindowRateLimiter } from '../security';
import { ServerStateStore } from '../store';

export interface ApiRouterOptions {
  store: ServerStateStore;
  rateLimiter: SlidingWindowRateLimiter;
  uploadsDir: string;
}

export type EnforceRateLimitFn = (
  req: Request,
  res: Response,
  scope: string,
  maxRequests: number,
  windowMs?: number
) => boolean;

export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{2,128}$/;

export function isSafeEntityId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_PATTERN.test(value);
}

export function createRateLimitEnforcer(rateLimiter: SlidingWindowRateLimiter): EnforceRateLimitFn {
  return (req, res, scope, maxRequests, windowMs = 60_000): boolean => {
    const ip = req.ip ?? 'local';
    const check = rateLimiter.check(`${scope}:${ip}`, maxRequests, windowMs);
    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return false;
    }
    return true;
  };
}
