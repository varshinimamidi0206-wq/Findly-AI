import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Request, Response, Router } from 'express';
import {
  GEMINI_MODEL,
  getAgentCacheStats,
  isGeminiConfigured,
} from '../../agents/server/geminiClient';
import { logCloudEvent } from '../logger';
import {
  ALLOWED_MIME_TYPES,
  AuthenticatedRequest,
  MAX_UPLOAD_BYTES,
  requireAuth,
  sanitizeText,
  validateImageBufferMagicBytes,
  validateImageExtension,
} from '../security';
import { ServerStateStore } from '../store';
import { EnforceRateLimitFn, isSafeEntityId } from './shared';

interface FirebaseConfigStatus {
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  storageBucket: string | null;
}

function readFirebaseConfigStatus(): FirebaseConfigStatus {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      return {
        firebaseConfigured: false,
        firebaseProjectId: null,
        firestoreDatabaseId: null,
        storageBucket: null,
      };
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, string>;
    const valid = Boolean(raw.projectId && raw.projectId !== 'remixed-project-id' && raw.apiKey);
    return {
      firebaseConfigured: valid,
      firebaseProjectId: valid ? raw.projectId : null,
      firestoreDatabaseId: valid ? raw.firestoreDatabaseId ?? null : null,
      storageBucket: valid ? raw.storageBucket ?? null : null,
    };
  } catch {
    return {
      firebaseConfigured: false,
      firebaseProjectId: null,
      firestoreDatabaseId: null,
      storageBucket: null,
    };
  }
}

export function registerHealthAndUploadRoutes(
  router: Router,
  deps: {
    store: ServerStateStore;
    uploadsDir: string;
    enforceLimit: EnforceRateLimitFn;
  }
): void {
  const { store, uploadsDir, enforceLimit } = deps;

  // 1. Health & Service Integration Transparency
  router.get('/health', (_req: Request, res: Response) => {
    const fb = readFirebaseConfigStatus();
    res.json({
      ok: true,
      geminiConfigured: isGeminiConfigured(),
      geminiModel: GEMINI_MODEL,
      firebaseConfigured: fb.firebaseConfigured,
      firebaseProjectId: fb.firebaseProjectId,
      firestoreDatabaseId: fb.firestoreDatabaseId,
      storageBucket: fb.storageBucket,
      gcsConfigured: Boolean(process.env.GCS_BUCKET_NAME?.trim() || fb.storageBucket),
      cacheStats: getAgentCacheStats(),
    });
  });

  // 2. Secure Image Upload Validation (MIME, Extension, Size, Magic Bytes)
  router.post('/uploads/image', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!enforceLimit(req, res, 'upload', 30)) return;

    const { dataUrl, mimeType, fileName } = req.body as {
      dataUrl?: string;
      mimeType?: string;
      fileName?: string;
    };
    if (typeof dataUrl !== 'string' || typeof mimeType !== 'string') {
      res.status(400).json({ error: 'Image dataUrl and mimeType are required.' });
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Unsupported image format. Upload JPEG, PNG, or WEBP only.' });
      return;
    }
    if (!validateImageExtension(fileName, mimeType)) {
      res.status(400).json({ error: 'File name or extension does not match the declared image type.' });
      return;
    }

    const base64Match = dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!base64Match) {
      res.status(400).json({ error: 'Malformed base64 image payload.' });
      return;
    }
    if (`image/${base64Match[1]}` !== mimeType) {
      res.status(400).json({ error: 'Declared MIME type does not match data URL header.' });
      return;
    }

    const buffer = Buffer.from(base64Match[2], 'base64');
    if (buffer.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Image exceeds the 5 MB security size limit.' });
      return;
    }
    if (!validateImageBufferMagicBytes(buffer, mimeType)) {
      res.status(400).json({ error: 'File signature does not match declared image type.' });
      return;
    }

    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const generatedName = `item_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const resolvedPath = path.resolve(uploadsDir, generatedName);
    if (!resolvedPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(resolvedPath, buffer);
    logCloudEvent('INFO', 'uploads', 'Validated image stored', {
      uid: req.authContext?.uid,
      mimeType,
      sizeBytes: buffer.length,
    });

    res.json({
      url: `/uploads/${generatedName}`,
      sizeBytes: buffer.length,
      mimeType,
    });
  });

  // 3. Register Protected Finder Secret (Owner-Locked Server Vault)
  router.post('/secrets/register', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!enforceLimit(req, res, 'secrets', 30)) return;

    const { reportId, hiddenCharacteristics } = req.body as {
      reportId?: string;
      hiddenCharacteristics?: string;
    };
    const cleanedSecret = sanitizeText(hiddenCharacteristics, 2000);
    if (!isSafeEntityId(reportId) || cleanedSecret.length < 2) {
      res.status(400).json({ error: 'Valid reportId and hiddenCharacteristics are required.' });
      return;
    }

    const result = store.registerSecret(
      reportId,
      req.authContext!.uid,
      req.authContext!.isAdmin,
      cleanedSecret
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    logCloudEvent('INFO', 'secret-vault', 'Protected finder secret registered', {
      reportId,
      ownerUid: req.authContext!.uid,
    });
    res.json({ stored: true, reportId });
  });
}
