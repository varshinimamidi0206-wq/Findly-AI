import { NextFunction, Response, Router } from 'express';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
  MatchRecord,
  MatchStatus,
  MatchingWeights,
  VerificationQuestion,
} from '../../types/findly';
import { runImageIntelligenceAgent } from '../../agents/server/imageVisionRunner';
import { orchestrateNewReportPipeline } from '../../agents/server/orchestrator';
import {
  runOwnershipEvaluationAgent,
  runOwnershipQuestionAgent,
} from '../../agents/server/verificationLlmRunner';
import { logCloudEvent } from '../logger';
import {
  ALLOWED_MIME_TYPES,
  AuthenticatedRequest,
  MAX_UPLOAD_BYTES,
  requireAuth,
  sanitizeText,
  validateImageBufferMagicBytes,
} from '../security';
import { ServerStateStore } from '../store';
import { EnforceRateLimitFn, isSafeEntityId } from './shared';

export function sanitizeIncomingReport(raw: ItemReport, authUid: string): ItemReport {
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

export function registerAgentRoutes(
  router: Router,
  deps: {
    store: ServerStateStore;
    enforceLimit: EnforceRateLimitFn;
  }
): void {
  const { store, enforceLimit } = deps;

  // AGENT 1: Standalone Image Intelligence Preview (Cached + Validated)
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

  // CENTRAL ORCHESTRATOR: Process New Report (Agents 1, 2, 3, 4, 6)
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

  // AGENT 5: Ownership Verification (Start)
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
        if (!isSafeEntityId(foundReportId) || !safeItemName || !category) {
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

  // AGENT 5: Ownership Verification (Evaluate)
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
          !isSafeEntityId(foundReportId) ||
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
          const updatedRecord = isSafeEntityId(matchId)
            ? store.updateMatchStatus(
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
              )
            : undefined;

          res.json({
            status: 'Manual Review Required',
            consistencyScore: 50,
            flaggedInconsistency: false,
            requiresHumanReview: true,
            evaluationSummary:
              'No automated private verification traits were on file for this found report. Routed to Campus Lost & Found staff for manual ownership confirmation.',
            source: 'deterministic',
            recoveryHistory: updatedRecord?.recoveryHistory ?? [],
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

        let updatedRecord;
        if (isSafeEntityId(matchId)) {
          const nextMatchStatus: MatchStatus =
            evaluation.status === 'Verification Successful'
              ? 'Verified'
              : evaluation.status === 'Manual Review Required'
                ? 'Manual Review Required'
                : 'Verification Pending';
          updatedRecord = store.updateMatchStatus(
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
        res.json({
          ...evaluation,
          recoveryHistory: updatedRecord?.recoveryHistory ?? [],
        });
      } catch (err) {
        next(err);
      }
    }
  );
}
