import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
  MatchRecord,
  MatchingWeights,
  VerificationQuestion,
} from './src/types/findly';
import {
  GEMINI_MODEL,
  isGeminiConfigured,
  runImageIntelligenceAgent,
  runOwnershipEvaluationAgent,
  runOwnershipQuestionAgent,
} from './src/agents/geminiServerAgents';
import { orchestrateNewReportPipeline } from './src/agents/orchestrator';
import {
  confirmHandoverByParty,
  proposeHandoverState,
} from './src/agents/matchingEngine';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict cap
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// Isolated server-side protected vault for finder verification secrets.
// NEVER returned in any public GET response to claimants.
const protectedFinderSecretVault = new Map<
  string,
  { finderId: string; hiddenCharacteristics: string }
>([
  [
    'demo_found_backpack',
    {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'TI-84 graphing calculator and a spiral green physics notebook inside the front pocket; orange aluminum climbing carabiner keychain clipped to the side loop; teal patterned nylon inner lining.',
    },
  ],
  [
    'demo_found_laptop',
    {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Blue mountain peak lock screen wallpaper with profile name MayaC; small curved scratch next to left USB-C port; hardware serial ending in 7K92.',
    },
  ],
  [
    'demo_found_headphones',
    {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Braided USB-C charging cable and silver 3.5mm audio adapter inside case; small silver monogram sticker M.C. inside right headband fold; light slate gray microsuede interior lining.',
    },
  ],
  [
    'demo_found_id',
    {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Robotics Club metallic foil sticker tucked behind the ID card inside the clear sleeve; small brass locker key on the metal ring; last 3 ID digits 482.',
    },
  ],
]);

// Simple in-memory rate limiter for AI endpoints (prevents abuse / denial of wallet)
const rateBucket = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests = 40, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateBucket.get(key);
  if (!entry || now > entry.resetAt) {
    rateBucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function readFirebaseConfigStatus(): {
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  storageBucket: string | null;
} {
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

function validateImageBufferMagicBytes(buffer: Buffer, mimeType: string): boolean {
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  // Ensure local uploads folder exists for validated uploads when GCS/Storage bucket isn't active
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir, { maxAge: '1d' }));

  // ---------------------------------------------------------------------------
  // 1. Health & Service Integration Transparency
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req: Request, res: Response) => {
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
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Secure Image Upload Validation
  // ---------------------------------------------------------------------------
  app.post('/api/uploads/image', (req: Request, res: Response) => {
    const ip = req.ip ?? 'local';
    if (!checkRateLimit(`upload:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Upload rate limit exceeded. Please wait a moment.' });
      return;
    }

    const { dataUrl, mimeType } = req.body as { dataUrl?: string; mimeType?: string };
    if (typeof dataUrl !== 'string' || typeof mimeType !== 'string') {
      res.status(400).json({ error: 'Image dataUrl and mimeType are required.' });
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Unsupported image format. Upload JPEG, PNG, or WEBP only.' });
      return;
    }

    const base64Match = dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!base64Match) {
      res.status(400).json({ error: 'Malformed base64 image payload.' });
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
    const fileName = `item_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const resolvedPath = path.resolve(uploadsDir, fileName);
    if (!resolvedPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(resolvedPath, buffer);
    res.json({
      url: `/uploads/${fileName}`,
      sizeBytes: buffer.length,
      mimeType,
    });
  });

  // ---------------------------------------------------------------------------
  // 3. AGENT 1: Standalone Image Intelligence Preview
  // ---------------------------------------------------------------------------
  app.post('/api/agents/analyze-image', async (req: Request, res: Response) => {
    const ip = req.ip ?? 'local';
    if (!checkRateLimit(`vision:${ip}`, 25, 60_000)) {
      res.status(429).json({ error: 'Too many image analysis requests. Please wait a minute.' });
      return;
    }

    const { imageBase64, mimeType, categoryHint } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      categoryHint?: ItemCategory;
    };

    if (!imageBase64 || !mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Valid base64 JPEG/PNG/WEBP image data is required.' });
      return;
    }
    if (imageBase64.length > 7_000_000) {
      res.status(413).json({ error: 'Image payload exceeds maximum analysis size.' });
      return;
    }

    const safeCategory: ItemCategory =
      categoryHint && ITEM_CATEGORIES.includes(categoryHint) ? categoryHint : 'Other';

    const { result, aiError } = await runImageIntelligenceAgent({
      imageBase64,
      mimeType,
      categoryHint: safeCategory,
    });

    res.json({ analysis: result, warning: aiError ?? null });
  });

  // ---------------------------------------------------------------------------
  // 4. Register Protected Finder Secret (Isolated Server Vault)
  // ---------------------------------------------------------------------------
  app.post('/api/secrets/register', (req: Request, res: Response) => {
    const { reportId, finderId, hiddenCharacteristics } = req.body as {
      reportId?: string;
      finderId?: string;
      hiddenCharacteristics?: string;
    };
    if (
      !reportId ||
      !/^[a-zA-Z0-9_-]{2,128}$/.test(reportId) ||
      !finderId ||
      typeof hiddenCharacteristics !== 'string' ||
      hiddenCharacteristics.trim().length < 2
    ) {
      res.status(400).json({ error: 'Valid reportId, finderId, and hiddenCharacteristics are required.' });
      return;
    }

    protectedFinderSecretVault.set(reportId, {
      finderId,
      hiddenCharacteristics: hiddenCharacteristics.trim().slice(0, 2000),
    });

    res.json({ stored: true, reportId });
  });

  // ---------------------------------------------------------------------------
  // 5. CENTRAL ORCHESTRATOR: Process New Report (Agents 1, 2, 3, 4, 6)
  // ---------------------------------------------------------------------------
  app.post('/api/agents/process-report', async (req: Request, res: Response) => {
    const ip = req.ip ?? 'local';
    if (!checkRateLimit(`orchestrate:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded for report processing.' });
      return;
    }

    const { report, hiddenCharacteristics, imageBase64, imageMimeType, existingReports, weights } =
      req.body as {
        report?: ItemReport;
        hiddenCharacteristics?: string;
        imageBase64?: string;
        imageMimeType?: string;
        existingReports?: ItemReport[];
        weights?: MatchingWeights;
      };

    if (!report || !report.id || !report.itemName || !report.description || !report.location) {
      res.status(400).json({ error: 'Complete report payload is required.' });
      return;
    }
    if (!ITEM_CATEGORIES.includes(report.category)) {
      res.status(400).json({ error: 'Invalid item category.' });
      return;
    }

    // Store protected finder details in isolated vault if this is a Found report
    if (report.type === 'found' && typeof hiddenCharacteristics === 'string' && hiddenCharacteristics.trim()) {
      protectedFinderSecretVault.set(report.id, {
        finderId: report.ownerId,
        hiddenCharacteristics: hiddenCharacteristics.trim().slice(0, 2000),
      });
    }

    try {
      const output = await orchestrateNewReportPipeline({
        report,
        imageBase64: imageMimeType && ALLOWED_MIME_TYPES.has(imageMimeType) ? imageBase64 : undefined,
        imageMimeType: imageMimeType && ALLOWED_MIME_TYPES.has(imageMimeType) ? imageMimeType : undefined,
        existingReports: Array.isArray(existingReports) ? existingReports.slice(0, 150) : [],
        weights: weights ?? DEFAULT_MATCHING_WEIGHTS,
      });

      res.json(output);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Multi-agent orchestration failed.';
      res.status(500).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // 6. AGENT 5: Ownership Verification (Start + Evaluate without leaking secrets)
  // ---------------------------------------------------------------------------
  app.post('/api/agents/verification/start', async (req: Request, res: Response) => {
    const { foundReportId, itemName, category, publicDescription } = req.body as {
      foundReportId?: string;
      itemName?: string;
      category?: ItemCategory;
      publicDescription?: string;
    };

    if (!foundReportId || !itemName || !category) {
      res.status(400).json({ error: 'foundReportId, itemName, and category are required.' });
      return;
    }

    const secretEntry = protectedFinderSecretVault.get(foundReportId);
    const hiddenFacts =
      secretEntry?.hiddenCharacteristics ??
      `Private distinguishing characteristics submitted by finder for ${itemName}.`;

    const generated = await runOwnershipQuestionAgent({
      itemName,
      category: ITEM_CATEGORIES.includes(category) ? category : 'Other',
      publicDescription: publicDescription ?? '',
      hiddenCharacteristics: hiddenFacts,
    });

    // IMPORTANT: Never return hiddenFacts in this response!
    res.json({
      questions: generated.questions,
      source: generated.source,
      hasProtectedSecretOnFile: Boolean(secretEntry),
    });
  });

  app.post('/api/agents/verification/evaluate', async (req: Request, res: Response) => {
    const { foundReportId, itemName, category, questions, claimantAnswers } = req.body as {
      foundReportId?: string;
      itemName?: string;
      category?: ItemCategory;
      questions?: VerificationQuestion[];
      claimantAnswers?: string[];
    };

    if (
      !foundReportId ||
      !itemName ||
      !category ||
      !Array.isArray(questions) ||
      !Array.isArray(claimantAnswers)
    ) {
      res.status(400).json({ error: 'Complete verification answers payload is required.' });
      return;
    }

    const secretEntry = protectedFinderSecretVault.get(foundReportId);
    if (!secretEntry) {
      // If finder did not provide private facts, route safely to Manual Review (never auto-approve!)
      res.json({
        status: 'Manual Review Required',
        consistencyScore: 50,
        flaggedInconsistency: false,
        requiresHumanReview: true,
        evaluationSummary:
          'No automated private verification traits were on file for this found report. Routed to Campus Lost & Found staff for manual ownership confirmation.',
        source: 'deterministic',
      });
      return;
    }

    const evaluation = await runOwnershipEvaluationAgent({
      itemName,
      category: ITEM_CATEGORIES.includes(category) ? category : 'Other',
      questions,
      claimantAnswers: claimantAnswers.map((a) => String(a ?? '').slice(0, 400)),
      hiddenCharacteristics: secretEntry.hiddenCharacteristics,
    });

    // IMPORTANT: Secret ground truth is never sent to browser.
    res.json(evaluation);
  });

  // ---------------------------------------------------------------------------
  // 7. AGENT 7: Recovery Handover Validation
  // ---------------------------------------------------------------------------
  app.post('/api/agents/handover/propose', (req: Request, res: Response) => {
    const { match, handoverLocation, handoverTime, proposedByUid } = req.body as {
      match?: MatchRecord;
      handoverLocation?: string;
      handoverTime?: string;
      proposedByUid?: string;
    };
    if (!match || !handoverLocation || !handoverTime || !proposedByUid) {
      res.status(400).json({ error: 'match, handoverLocation, handoverTime, and proposedByUid are required.' });
      return;
    }
    try {
      const updated = proposeHandoverState(match, handoverLocation, handoverTime, proposedByUid);
      res.json({ match: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to propose handover.' });
    }
  });

  app.post('/api/agents/handover/confirm', (req: Request, res: Response) => {
    const { match, role } = req.body as { match?: MatchRecord; role?: 'claimant' | 'finder' };
    if (!match || (role !== 'claimant' && role !== 'finder')) {
      res.status(400).json({ error: 'Valid match and party role (claimant or finder) are required.' });
      return;
    }
    try {
      const result = confirmHandoverByParty(match, role);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to confirm handover.' });
    }
  });

  // ---------------------------------------------------------------------------
  // Vite Dev Middleware / Production Static Serving
  // ---------------------------------------------------------------------------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Findly AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Findly AI server:', err);
  process.exit(1);
});
