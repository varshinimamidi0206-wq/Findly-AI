import 'dotenv/config';
import express, { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { logCloudEvent } from './src/server/logger';
import {
  corsAndSecurityHeaders,
  rejectDangerousPayloads,
  resolveRequestAuth,
  SlidingWindowRateLimiter,
} from './src/server/security';
import { ServerStateStore } from './src/server/store';
import { SERVER_CONFIG } from './src/server/config';
import { apiErrorHandler, createApiRouter } from './src/server/routes';

const PORT = SERVER_CONFIG.port;

export interface CreateAppOptions {
  uploadsDir?: string;
  store?: ServerStateStore;
  rateLimiter?: SlidingWindowRateLimiter;
}

/**
 * Composes the Express API application cleanly so integration tests can mount
 * isolated server instances without spawning Vite or binding port 3000.
 */
export function createApp(options: CreateAppOptions = {}): {
  app: Express;
  store: ServerStateStore;
  rateLimiter: SlidingWindowRateLimiter;
} {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const store = options.store ?? new ServerStateStore();
  const rateLimiter = options.rateLimiter ?? new SlidingWindowRateLimiter();
  const uploadsDir = options.uploadsDir ?? path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  app.use(corsAndSecurityHeaders);
  app.use(express.json({ limit: '8mb' }));
  app.use(rejectDangerousPayloads);
  app.use(resolveRequestAuth);

  app.use(
    '/uploads',
    express.static(uploadsDir, {
      maxAge: '1d',
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', 'inline');
      },
    })
  );

  app.use('/api', createApiRouter({ store, rateLimiter, uploadsDir }));
  app.use(apiErrorHandler);

  return { app, store, rateLimiter };
}

async function startServer(): Promise<void> {
  const { app } = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logCloudEvent('INFO', 'server', `Findly AI server listening on 0.0.0.0:${PORT}`, {
      port: PORT,
      environment: isProd ? 'production' : 'development',
    });
  });

  // Graceful Cloud Run shutdown handling
  const shutdown = (signal: string) => {
    logCloudEvent('INFO', 'server', `Received ${signal}; shutting down gracefully.`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

const isDirectEntry =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  startServer().catch((err) => {
    logCloudEvent('ERROR', 'server', 'Failed to start Findly AI server', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
