import express, { NextFunction, Request, Response, Router } from 'express';
import { logCloudEvent } from './logger';
import { registerAgentRoutes } from './routes/agentRoutes';
import { registerHealthAndUploadRoutes } from './routes/healthAndUploads';
import { registerRecoveryAndAdminRoutes } from './routes/recoveryAndAdminRoutes';
import { ApiRouterOptions, createRateLimitEnforcer } from './routes/shared';

export type { ApiRouterOptions };

export function createApiRouter(options: ApiRouterOptions): Router {
  const { store, rateLimiter, uploadsDir } = options;
  const router = express.Router();
  const enforceLimit = createRateLimitEnforcer(rateLimiter);

  registerHealthAndUploadRoutes(router, { store, uploadsDir, enforceLimit });
  registerAgentRoutes(router, { store, enforceLimit });
  registerRecoveryAndAdminRoutes(router, { store, enforceLimit });

  return router;
}

function extractHttpStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    if ('status' in err && typeof err.status === 'number') {
      return err.status;
    }
    if ('statusCode' in err && typeof err.statusCode === 'number') {
      return err.statusCode;
    }
  }
  return 500;
}

/**
 * Centralized Express error handler.
 * Never leaks internal file paths, stack traces, API keys, or upstream SDK internals to clients.
 */
export function apiErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const status = extractHttpStatus(err);

  logCloudEvent('ERROR', 'http-server', 'Unhandled API exception', {
    path: req.path,
    method: req.method,
    status,
    error: err instanceof Error ? err.message : String(err),
  });

  if (status === 413) {
    res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: 'Invalid or malformed request.' });
    return;
  }
  res.status(500).json({ error: 'An internal service error occurred. Please try again.' });
}
