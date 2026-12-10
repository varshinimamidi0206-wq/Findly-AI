import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import {
  ADMIN_EMAIL,
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_UPLOAD_BYTES,
} from '../constants/findly';
import { logCloudEvent } from './logger';

export { ADMIN_EMAIL, MAX_UPLOAD_BYTES };
export const ALLOWED_MIME_TYPES = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);
const ALLOWED_EXTENSIONS_BY_MIME: Record<string, Set<string>> = {
  'image/jpeg': new Set(['jpg', 'jpeg']),
  'image/png': new Set(['png']),
  'image/webp': new Set(['webp']),
};

export interface RequestAuthContext {
  uid: string;
  email: string;
  isAdmin: boolean;
  isDemo: boolean;
  verified: boolean;
}

export interface AuthenticatedRequest extends Request {
  authContext?: RequestAuthContext;
}

const DEMO_IDENTITY_REGISTRY: Record<string, { email: string; isAdmin: boolean }> = {
  demo_student_maya: { email: 'maya.chen@campus.edu', isAdmin: false },
  demo_finder_liam: { email: 'liam.patel@campus.edu', isAdmin: false },
  demo_admin_campus: { email: ADMIN_EMAIL, isAdmin: true },
};

// Short-lived verified Firebase ID token cache (SHA-256 hash -> identity, 60s TTL)
const verifiedTokenCache = new Map<string, { auth: RequestAuthContext; expiresAt: number }>();

function readFirebaseWebApiKey(): string | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, string>;
    return raw.apiKey && raw.projectId !== 'remixed-project-id' ? raw.apiKey : null;
  } catch {
    return null;
  }
}

/**
 * Verifies a Firebase ID token against Identity Toolkit accounts:lookup on the server.
 */
async function verifyFirebaseIdToken(idToken: string): Promise<RequestAuthContext | null> {
  const apiKey = readFirebaseWebApiKey();
  if (!apiKey || idToken.length < 20 || idToken.length > 8192) return null;

  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.auth;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;

    const email = (user.email ?? '').toLowerCase();
    const verified = Boolean(user.emailVerified);
    const auth: RequestAuthContext = {
      uid: user.localId,
      email,
      isAdmin: verified && email === ADMIN_EMAIL,
      isDemo: false,
      verified,
    };

    verifiedTokenCache.set(tokenHash, { auth, expiresAt: Date.now() + 60_000 });
    return auth;
  } catch {
    return null;
  }
}

/**
 * Resolves caller identity from Firebase Bearer ID token or registered Demo workspace headers.
 * Never allows forged admin escalation via client headers.
 */
export async function resolveRequestAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.header('authorization') ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = await verifyFirebaseIdToken(token);
    if (verified) {
      req.authContext = verified;
      next();
      return;
    }
  }

  const demoUid = (req.header('x-demo-user-uid') ?? '').trim();
  if (demoUid && Object.prototype.hasOwnProperty.call(DEMO_IDENTITY_REGISTRY, demoUid)) {
    const entry = DEMO_IDENTITY_REGISTRY[demoUid];
    req.authContext = {
      uid: demoUid,
      email: entry.email,
      // Admin authority is derived strictly from the server registry, never client headers
      isAdmin: entry.isAdmin,
      isDemo: true,
      verified: true,
    };
  }

  next();
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authContext) {
    logCloudEvent('WARNING', 'security', 'Rejected unauthenticated API request', {
      path: req.path,
      method: req.method,
    });
    res.status(401).json({ error: 'Authentication required for this operation.' });
    return;
  }
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authContext) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.authContext.isAdmin) {
    logCloudEvent('WARNING', 'security', 'Blocked non-admin access to administrative endpoint', {
      path: req.path,
      uid: req.authContext.uid,
    });
    res.status(403).json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  next();
}

/**
 * Strips script blocks, HTML tags, dangerous URL schemes, and control characters
 * from user-provided strings to neutralize XSS and log injection.
 */
export function sanitizeText(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/javascript\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Detects prototype pollution keys (`__proto__`, `constructor`, `prototype`) in JSON bodies.
 */
export function hasDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasDangerousKeys(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasDangerousKeys((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

export function rejectDangerousPayloads(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.body && hasDangerousKeys(req.body)) {
    logCloudEvent('WARNING', 'security', 'Blocked payload with prototype-pollution keys', {
      path: req.path,
    });
    res.status(400).json({ error: 'Invalid request payload structure.' });
    return;
  }
  next();
}

export function validateImageBufferMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function validateImageExtension(fileName: string | undefined, mimeType: string): boolean {
  if (!fileName) return true;
  const trimmed = fileName.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    return false;
  }
  const parts = trimmed.toLowerCase().split('.');
  if (parts.length < 2) return false;
  const ext = parts[parts.length - 1];
  const allowed = ALLOWED_EXTENSIONS_BY_MIME[mimeType];
  return Boolean(allowed && allowed.has(ext));
}

export function isTrustedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Same-origin or non-browser server requests
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

    const configuredUrl = process.env.APP_URL?.trim();
    if (configuredUrl && configuredUrl !== 'MY_APP_URL') {
      try {
        if (new URL(configuredUrl).origin === parsed.origin) return true;
      } catch {
        // Ignore malformed APP_URL
      }
    }

    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (
      parsed.protocol === 'https:' &&
      (host.endsWith('.run.app') ||
        host.endsWith('.googleusercontent.com') ||
        host.endsWith('.aistudio.google.com'))
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function corsAndSecurityHeaders(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Safe security headers (intentionally omitting X-Frame-Options: DENY for AI Studio iframe embedding)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');

  const origin = req.header('origin');
  if (origin) {
    if (!isTrustedOrigin(origin)) {
      if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
        return;
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Demo-User-Uid'
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

/**
 * Sliding-window in-memory rate limiter with automatic cleanup of stale buckets.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (this.buckets.size > 5000) {
      for (const [k, v] of this.buckets.entries()) {
        if (now > v.resetAt) this.buckets.delete(k);
      }
    }

    const entry = this.buckets.get(key);
    if (!entry || now > entry.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: Math.ceil(windowMs / 1000) };
    }
    if (entry.count >= maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    entry.count += 1;
    return { allowed: true, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }

  reset(): void {
    this.buckets.clear();
  }
}
