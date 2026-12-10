import { Response, Router } from 'express';
import { MatchRecord, MatchStatus } from '../../types/findly';
import {
  confirmHandoverByParty,
  proposeHandoverState,
} from '../../agents/recoveryCoordination';
import { logCloudEvent } from '../logger';
import {
  AuthenticatedRequest,
  requireAdmin,
  requireAuth,
  sanitizeText,
} from '../security';
import { ServerStateStore } from '../store';
import { EnforceRateLimitFn } from './shared';

export function registerRecoveryAndAdminRoutes(
  router: Router,
  deps: {
    store: ServerStateStore;
    enforceLimit: EnforceRateLimitFn;
  }
): void {
  const { store, enforceLimit } = deps;

  // AGENT 7: Propose Safe Handover (Server-Authoritative Status & Auth)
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

  // AGENT 7: Confirm Dual-Party Handover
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

  // ADMIN MODERATION: Server-Side Role-Verified Verification Decisions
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
}
