import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { NextFunction, Request, Response, Router } from 'express';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
  MatchRecord,
  MatchStatus,
  MatchingWeights,
  VerificationQuestion,
} from '../types/findly';
import {
  GEMINI_MODEL,
  getAgentCacheStats,
  isGeminiConfigured,
  runImageIntelligenceAgent,
  runOwnershipEvaluationAgent,
  runOwnershipQuestionAgent,
} from '../agents/geminiServerAgents';
import { orchestrateNewReportPipeline } from '../agents/orchestrator';
import {
  confirmHandoverByParty,
  proposeHandoverState,
} from '../agents/matchingEngine';
import { logCloudEvent } from './logger';
import {
  ALLOWED_MIME_TYPES,
  AuthenticatedRequest,
  MAX_UPLOAD_BYTES,
  requireAdmin,
  requireAuth,
  sanitizeText,
  SlidingWindowRateLimiter,
  validateImageBufferMagicBytes,
  validateImageExtension,
} from './security';
import { ServerStateStore } from './store';

export interface ApiRouterOptions {
  store: ServerStateStore;
  rateLimiter: SlidingWindowRateLimiter;
  uploadsDir: string;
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

function sanitizeIncomingReport(raw: ItemReport, authUid: string): ItemReport {
  return {
    ...raw,
    id: sanitizeText(raw.id, 128).replace(/[^a-zA-Z0-9_-]/g, '') || `rep_${Date.now()}`,
    // Always bind report ownership to verified server caller identity
    ownerId: authUid,
    ownerName: sanitizeText(raw.ownerName, 100) || 'Campus Member',
    itemName: sanitizeText(raw.itemName, 140),
    description: sanitizeText(raw.description, 2000),
    location: sanitizeText(raw.location, 200),
    distinguishingFeatures: sanitizeText(raw.distinguishingFeatures, 1000),
    handoverLocation: raw.handoverLocation ? sanitizeText(raw.handoverLocation, 200) : undefined,
    dateOccurred: sanitizeText(raw.dateOccurred, 32),
    timeOccurred: sanitizeText(raw.timeOccurred, 32),
    status: raw.status === 'Submitted' || raw.status === 'Searching' ? raw.status : 'Searching',
    flaggedSuspicious: false,
  };
}

export function createApiRouter(options: ApiRouterOptions): Router {
  const { store, rateLimiter, uploadsDir } = options;
  const router = express.Router();

  const enforceLimit = (
    req: Request,
    res: Response,
    scope: string,
    maxRequests: number,
    windowMs = 60_000
  ): boolean => {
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

  // ---------------------------------------------------------------------------
  // 1. Health & Service Integration Transparency
  // ---------------------------------------------------------------------------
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

  // ---------------------------------------------------------------------------
  // 2. Secure Image Upload Validation (MIME, Extension, Size, Magic Bytes)
  // ---------------------------------------------------------------------------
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

  // ---------------------------------------------------------------------------
  // 3. AGENT 1: Standalone Image Intelligence Preview (Cached + Validated)
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/analyze-image',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!enforceLimit(req, res, 'vision', 25)) return;

      try {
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
        const buffer = Buffer.from(imageBase64, 'base64');
        if (!validateImageBufferMagicBytes(buffer, mimeType)) {
          res.status(400).json({ error: 'Image bytes do not match declared MIME type.' });
          return;
        }

        const safeCategory: ItemCategory =
          categoryHint && ITEM_CATEGORIES.includes(categoryHint) ? categoryHint : 'Other';

        const { result, aiError, cached } = await runImageIntelligenceAgent({
          imageBase64,
          mimeType,
          categoryHint: safeCategory,
        });

        res.json({ analysis: result, warning: aiError ?? null, cached: Boolean(cached) });
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 4. Register Protected Finder Secret (Owner-Locked Server Vault)
  // ---------------------------------------------------------------------------
  router.post('/secrets/register', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!enforceLimit(req, res, 'secrets', 30)) return;

    const { reportId, hiddenCharacteristics } = req.body as {
      reportId?: string;
      hiddenCharacteristics?: string;
    };
    const cleanedSecret = sanitizeText(hiddenCharacteristics, 2000);
    if (!reportId || !/^[a-zA-Z0-9_-]{2,128}$/.test(reportId) || cleanedSecret.length < 2) {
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

  // ---------------------------------------------------------------------------
  // 5. CENTRAL ORCHESTRATOR: Process New Report (Agents 1, 2, 3, 4, 6)
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/process-report',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!enforceLimit(req, res, 'orchestrate', 30)) return;

      try {
        const {
          report,
          hiddenCharacteristics,
          imageBase64,
          imageMimeType,
          existingReports,
          existingMatches,
          weights,
        } = req.body as {
          report?: ItemReport;
          hiddenCharacteristics?: string;
          imageBase64?: string;
          imageMimeType?: string;
          existingReports?: ItemReport[];
          existingMatches?: MatchRecord[];
          weights?: MatchingWeights;
        };

        if (
          !report ||
          typeof report !== 'object' ||
          !report.id ||
          !report.itemName ||
          !report.description ||
          !report.location
        ) {
          res.status(400).json({ error: 'Complete report payload is required.' });
          return;
        }
        if (report.type !== 'lost' && report.type !== 'found') {
          res.status(400).json({ error: 'Report type must be "lost" or "found".' });
          return;
        }
        if (!ITEM_CATEGORIES.includes(report.category)) {
          res.status(400).json({ error: 'Invalid item category.' });
          return;
        }

        const sanitizedReport = sanitizeIncomingReport(report, req.authContext!.uid);
        if (!sanitizedReport.itemName || !sanitizedReport.description || !sanitizedReport.location) {
          res.status(400).json({ error: 'Report fields contain no valid text after sanitization.' });
          return;
        }

        // Validate optional inline image bytes before forwarding to Agent 1
        let safeImageBase64: string | undefined;
        let safeImageMimeType: string | undefined;
        if (imageBase64 && imageMimeType && ALLOWED_MIME_TYPES.has(imageMimeType)) {
          const imgBuf = Buffer.from(imageBase64, 'base64');
          if (imgBuf.length <= MAX_UPLOAD_BYTES && validateImageBufferMagicBytes(imgBuf, imageMimeType)) {
            safeImageBase64 = imageBase64;
            safeImageMimeType = imageMimeType;
          }
        }

        // Store protected finder details in isolated vault if this is a Found report
        if (sanitizedReport.type === 'found' && typeof hiddenCharacteristics === 'string') {
          const cleanedSecret = sanitizeText(hiddenCharacteristics, 2000);
          if (cleanedSecret.length >= 2) {
            const secretRes = store.registerSecret(
              sanitizedReport.id,
              req.authContext!.uid,
              req.authContext!.isAdmin,
              cleanedSecret
            );
            if (!secretRes.ok) {
              res.status(secretRes.status).json({ error: secretRes.error });
              return;
            }
          }
        }

        const output = await orchestrateNewReportPipeline({
          report: sanitizedReport,
          imageBase64: safeImageBase64,
          imageMimeType: safeImageMimeType,
          existingReports: Array.isArray(existingReports) ? existingReports.slice(0, 150) : [],
          existingMatches: Array.isArray(existingMatches) ? existingMatches.slice(0, 200) : [],
          weights: weights ?? DEFAULT_MATCHING_WEIGHTS,
        });

        // Register server-authoritative matches so handover endpoints never trust client statuses
        for (const match of output.matches) {
          store.registerMatch(match);
        }

        logCloudEvent('INFO', 'orchestrator', 'Processed campus report pipeline', {
          reportId: sanitizedReport.id,
          type: sanitizedReport.type,
          category: sanitizedReport.category,
          matchCount: output.matches.length,
        });

        res.json(output);
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 6. AGENT 5: Ownership Verification (Rate-Limited, Auth-Checked, Non-Leaking)
  // ---------------------------------------------------------------------------
  router.post(
    '/agents/verification/start',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!enforceLimit(req, res, 'verify-start', 25)) return;

      try {
        const { foundReportId, itemName, category, publicDescription } = req.body as {
          foundReportId?: string;
          itemName?: string;
          category?: ItemCategory;
          publicDescription?: string;
        };

        const safeItemName = sanitizeText(itemName, 140);
        if (!foundReportId || !/^[a-zA-Z0-9_-]{2,128}$/.test(foundReportId) || !safeItemName || !category) {
          res.status(400).json({ error: 'foundReportId, itemName, and category are required.' });
          return;
        }

        const secretEntry = store.getSecret(foundReportId);
        const hiddenFacts =
          secretEntry?.hiddenCharacteristics ??
          `Private distinguishing characteristics submitted by finder for ${safeItemName}.`;

        const generated = await runOwnershipQuestionAgent({
          itemName: safeItemName,
          category: ITEM_CATEGORIES.includes(category) ? category : 'Other',
          publicDescription: sanitizeText(publicDescription ?? '', 1000),
          hiddenCharacteristics: hiddenFacts,
        });

        // SECURITY: Never return hiddenFacts in this response.
        res.json({
          questions: generated.questions,
          source: generated.source,
          hasProtectedSecretOnFile: Boolean(secretEntry),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/agents/verification/evaluate',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!enforceLimit(req, res, 'verify-eval', 20)) return;

      try {
        const {
          matchId,
          lostReportId,
          foundReportId,
          itemName,
          category,
          questions,
          claimantAnswers,
        } = req.body as {
          matchId?: string;
          lostReportId?: string;
          foundReportId?: string;
          itemName?: string;
          category?: ItemCategory;
          questions?: VerificationQuestion[];
          claimantAnswers?: string[];
        };

        const safeItemName = sanitizeText(itemName, 140);
        if (
          !foundReportId ||
          !/^[a-zA-Z0-9_-]{2,128}$/.test(foundReportId) ||
          !safeItemName ||
          !category ||
          !Array.isArray(questions) ||
          !Array.isArray(claimantAnswers)
        ) {
          res.status(400).json({ error: 'Complete verification answers payload is required.' });
          return;
        }

        const secretEntry = store.getSecret(foundReportId);
        if (!secretEntry) {
          if (matchId) {
            store.updateMatchStatus(
              matchId,
              'Manual Review Required',
              {
                timestamp: new Date().toISOString(),
                stage: 'verification_submitted',
                actor: req.authContext!.uid,
                note: 'No automated private traits on file; escalated for staff review.',
              },
              lostReportId
                ? {
                    lostReportId,
                    foundReportId,
                    lostOwnerId: req.authContext!.uid,
                    foundOwnerId: 'campus_finder',
                  }
                : undefined
            );
          }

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

        const sanitizedAnswers = claimantAnswers
          .slice(0, 6)
          .map((a) => sanitizeText(a, 400));

        const evaluation = await runOwnershipEvaluationAgent({
          itemName: safeItemName,
          category: ITEM_CATEGORIES.includes(category) ? category : 'Other',
          questions: questions.slice(0, 6),
          claimantAnswers: sanitizedAnswers,
          hiddenCharacteristics: secretEntry.hiddenCharacteristics,
        });

        // Update authoritative server match status so handover routes trust ONLY server-verified state
        if (matchId && /^[a-zA-Z0-9_-]{2,128}$/.test(matchId)) {
          const nextMatchStatus: MatchStatus =
            evaluation.status === 'Verification Successful'
              ? 'Verified'
              : evaluation.status === 'Manual Review Required'
                ? 'Manual Review Required'
                : 'Verification Pending';
          store.updateMatchStatus(
            matchId,
            nextMatchStatus,
            {
              timestamp: new Date().toISOString(),
              stage: evaluation.status === 'Verification Successful' ? 'verified' : 'verification_submitted',
              actor: req.authContext!.uid,
              note: `Ownership verification completed (${evaluation.status}, score ${evaluation.consistencyScore}%).`,
            },
            lostReportId
              ? {
                  lostReportId,
                  foundReportId,
                  lostOwnerId: req.authContext!.uid,
                  foundOwnerId: secretEntry.finderId,
                }
              : undefined
          );
        }

        logCloudEvent('INFO', 'agent-5-verification', 'Evaluated ownership claim', {
          matchId: matchId ?? 'unlinked',
          status: evaluation.status,
          consistencyScore: evaluation.consistencyScore,
        });

        // SECURITY: Secret ground truth is never sent to browser.
        res.json(evaluation);
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 7. AGENT 7: Recovery Handover Validation (Server-Authoritative Status & Auth)
  // ---------------------------------------------------------------------------
  router.post('/agents/handover/propose', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!enforceLimit(req, res, 'handover', 30)) return;

    const { match, handoverLocation, handoverTime } = req.body as {
      match?: MatchRecord;
      handoverLocation?: string;
      handoverTime?: string;
    };
    const safeLocation = sanitizeText(handoverLocation, 200);
    const safeTime = sanitizeText(handoverTime, 120);

    if (!match || !match.id || !safeLocation || !safeTime) {
      res.status(400).json({ error: 'match, handoverLocation, and handoverTime are required.' });
      return;
    }

    const authRecord = store.getMatch(match.id);
    if (!authRecord) {
      res.status(403).json({
        error: 'Match is not registered as server-verified. Complete ownership verification first.',
      });
      return;
    }

    const caller = req.authContext!;
    const isParticipant =
      caller.isAdmin ||
      caller.uid === authRecord.lostOwnerId ||
      caller.uid === authRecord.foundOwnerId;
    if (!isParticipant) {
      res.status(403).json({ error: 'Only verified match participants may schedule handover.' });
      return;
    }

    // Never trust client-provided match.status or confirmation booleans
    const authoritativeMatch: MatchRecord = {
      ...match,
      status: authRecord.status,
      claimantConfirmed: authRecord.claimantConfirmed,
      finderConfirmed: authRecord.finderConfirmed,
      recoveryHistory: authRecord.recoveryHistory,
    };

    try {
      const updated = proposeHandoverState(authoritativeMatch, safeLocation, safeTime, caller.uid);
      store.saveMatchHandover(updated);
      res.json({ match: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to propose handover.' });
    }
  });

  router.post('/agents/handover/confirm', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!enforceLimit(req, res, 'handover', 30)) return;

    const { match, role } = req.body as { match?: MatchRecord; role?: 'claimant' | 'finder' };
    if (!match || !match.id || (role !== 'claimant' && role !== 'finder')) {
      res.status(400).json({ error: 'Valid match and party role (claimant or finder) are required.' });
      return;
    }

    const authRecord = store.getMatch(match.id);
    if (!authRecord) {
      res.status(403).json({
        error: 'Match is not verified on the server. Handover confirmation denied.',
      });
      return;
    }

    const caller = req.authContext!;
    // Enforce party identity (demo personas or admins may also verify in demo workspace)
    if (!caller.isAdmin && !caller.isDemo) {
      if (role === 'claimant' && caller.uid !== authRecord.lostOwnerId) {
        res.status(403).json({ error: 'Only the verified item owner can submit claimant confirmation.' });
        return;
      }
      if (role === 'finder' && caller.uid !== authRecord.foundOwnerId) {
        res.status(403).json({ error: 'Only the finder can submit finder confirmation.' });
        return;
      }
    }

    const authoritativeMatch: MatchRecord = {
      ...match,
      status: authRecord.status,
      claimantConfirmed: authRecord.claimantConfirmed,
      finderConfirmed: authRecord.finderConfirmed,
      handoverLocation: authRecord.handoverLocation ?? match.handoverLocation,
      handoverTime: authRecord.handoverTime ?? match.handoverTime,
      recoveryHistory: authRecord.recoveryHistory,
    };

    try {
      const result = confirmHandoverByParty(authoritativeMatch, role);
      store.saveMatchHandover(result.updatedMatch);
      logCloudEvent('INFO', 'agent-7-recovery', 'Recorded handover confirmation', {
        matchId: match.id,
        role,
        fullyRecovered: result.fullyRecovered,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to confirm handover.' });
    }
  });

  // ---------------------------------------------------------------------------
  // 8. ADMIN MODERATION: Server-Side Role-Verified Verification Decisions
  // ---------------------------------------------------------------------------
  router.post(
    '/admin/verifications/decision',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      if (!enforceLimit(req, res, 'admin', 60)) return;

      const { verificationId, matchId, decision, note } = req.body as {
        verificationId?: string;
        matchId?: string;
        decision?: 'approve' | 'reject';
        note?: string;
      };

      if (
        !verificationId ||
        !matchId ||
        (decision !== 'approve' && decision !== 'reject')
      ) {
        res.status(400).json({ error: 'verificationId, matchId, and valid decision are required.' });
        return;
      }

      const safeNote =
        sanitizeText(note ?? '', 500) ||
        (decision === 'approve'
          ? 'Approved by Campus Lost & Found administrator.'
          : 'Denied by Campus Lost & Found administrator.');

      const nextStatus: MatchStatus = decision === 'approve' ? 'Verified' : 'Rejected';
      const updated = store.updateMatchStatus(matchId, nextStatus, {
        timestamp: new Date().toISOString(),
        stage: decision === 'approve' ? 'admin_approved' : 'admin_rejected',
        actor: req.authContext!.uid,
        note: safeNote,
      });

      logCloudEvent('INFO', 'admin-moderation', 'Admin verification decision applied', {
        verificationId,
        matchId,
        decision,
        adminUid: req.authContext!.uid,
      });

      res.json({
        verificationId,
        matchId,
        decision,
        matchStatus: nextStatus,
        note: safeNote,
        reviewedBy: req.authContext!.email,
        recoveryHistory: updated?.recoveryHistory ?? [],
      });
    }
  );

  return router;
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
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;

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
