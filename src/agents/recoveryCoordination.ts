import {
  MatchRecord,
  NotificationItem,
  NotificationType,
  RecoveryHistoryEvent,
  VerificationStatus,
} from '../types/findly';

// ============================================================================
// AGENT 6: Notification Agent (Safe Non-Leaking Messages & Deduplication)
// ============================================================================

export function buildAgentNotification(params: {
  id: string;
  userId: string;
  type: NotificationType;
  itemName: string;
  relatedMatchId?: string;
  relatedReportId?: string;
  matchScore?: number;
  handoverLocation?: string;
}): NotificationItem {
  const now = new Date().toISOString();
  switch (params.type) {
    case 'potential_match':
      return {
        id: params.id,
        userId: params.userId,
        type: 'potential_match',
        title: 'Potential Match Identified',
        message: `Findly AI identified a ${params.matchScore ?? 0}% match for "${params.itemName}". Review the side-by-side comparison and begin ownership verification.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'verification_pending':
      return {
        id: params.id,
        userId: params.userId,
        type: 'verification_pending',
        title: 'Ownership Verification Pending',
        message: `Ownership verification questions are ready for "${params.itemName}". Answer the protected questions to confirm ownership.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'manual_review':
      return {
        id: params.id,
        userId: params.userId,
        type: 'manual_review',
        title: 'Verification Requires Manual Review',
        message: `Your verification submission for "${params.itemName}" has been escalated to Campus Lost & Found administrators for human review.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'ready_for_handover':
      return {
        id: params.id,
        userId: params.userId,
        type: 'ready_for_handover',
        title: 'Item Ready for Safe Handover',
        message: `"${params.itemName}" is verified and scheduled for handover at ${params.handoverLocation ?? 'Campus Security Desk'}. Both parties must confirm completion.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'recovered':
      return {
        id: params.id,
        userId: params.userId,
        type: 'recovered',
        title: 'Item Successfully Recovered',
        message: `Both parties confirmed handover for "${params.itemName}". The case is now marked as Recovered.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'security_alert':
      return {
        id: params.id,
        userId: params.userId,
        type: 'security_alert',
        title: 'Suspicious Activity Flagged',
        message: `A match or submission involving "${params.itemName}" was flagged for moderator review.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
  }
}

/**
 * Generates privacy-safe verification outcome notifications for the claimant,
 * and notifies the finder whenever ownership is verified so handover can begin.
 */
export function buildVerificationNotifications(params: {
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantId: string;
  finderId: string;
  status: VerificationStatus;
  itemName: string;
  handoverLocation?: string;
}): NotificationItem[] {
  const notifType: NotificationType =
    params.status === 'Verification Successful'
      ? 'ready_for_handover'
      : params.status === 'Manual Review Required'
        ? 'manual_review'
        : 'verification_pending';

  const ts = Date.now();
  const list: NotificationItem[] = [
    buildAgentNotification({
      id: `notif_${ts}_c_${Math.random().toString(36).slice(2, 6)}`,
      userId: params.claimantId,
      type: notifType,
      itemName: params.itemName,
      relatedMatchId: params.matchId,
      relatedReportId: params.lostReportId,
      handoverLocation: params.handoverLocation,
    }),
  ];

  // Notify finder once claimant ownership is verified so both parties can coordinate safe handover
  if (params.status === 'Verification Successful' && params.finderId && params.finderId !== params.claimantId) {
    list.push(
      buildAgentNotification({
        id: `notif_${ts}_f_${Math.random().toString(36).slice(2, 6)}`,
        userId: params.finderId,
        type: 'ready_for_handover',
        itemName: params.itemName,
        relatedMatchId: params.matchId,
        relatedReportId: params.foundReportId,
        handoverLocation: params.handoverLocation,
      })
    );
  }

  return list;
}

/**
 * Generates handover/recovery notifications for both match participants (claimant and finder).
 */
export function buildHandoverNotifications(params: {
  match: MatchRecord;
  itemName: string;
  fullyRecovered: boolean;
}): NotificationItem[] {
  const ts = Date.now();
  const type: NotificationType = params.fullyRecovered ? 'recovered' : 'ready_for_handover';
  const recipients = Array.from(new Set([params.match.lostOwnerId, params.match.foundOwnerId])).filter(
    Boolean
  );

  return recipients.map((uid, idx) =>
    buildAgentNotification({
      id: `notif_${ts}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      userId: uid,
      type,
      itemName: params.itemName,
      relatedMatchId: params.match.id,
      relatedReportId: uid === params.match.lostOwnerId ? params.match.lostReportId : params.match.foundReportId,
      handoverLocation: params.match.handoverLocation,
    })
  );
}

/**
 * Prevents duplicate notifications for the same user, notification type, and match/report.
 */
export function deduplicateNotifications(
  incoming: NotificationItem[],
  existing: NotificationItem[] = []
): NotificationItem[] {
  const seenKeys = new Set<string>(
    existing.map((n) => `${n.userId}:${n.type}:${n.relatedMatchId ?? n.relatedReportId ?? n.title}`)
  );
  const unique: NotificationItem[] = [];
  for (const item of incoming) {
    const key = `${item.userId}:${item.type}:${item.relatedMatchId ?? item.relatedReportId ?? item.title}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      unique.push(item);
    }
  }
  return unique;
}

// ============================================================================
// AGENT 7: Recovery Coordination Agent (Dual-Confirmation State Machine)
// ============================================================================

export function proposeHandoverState(
  match: MatchRecord,
  handoverLocation: string,
  handoverTime: string,
  proposedByUid: string
): MatchRecord {
  if (match.status !== 'Verified' && match.status !== 'Handover Scheduled') {
    throw new Error('Handover can only be coordinated after ownership verification succeeds.');
  }
  if (!handoverLocation.trim() || !handoverTime.trim()) {
    throw new Error('Both a safe campus handover location and time window are required.');
  }
  const now = new Date().toISOString();
  const nextEvent: RecoveryHistoryEvent = {
    timestamp: now,
    stage: 'handover_scheduled',
    actor: proposedByUid,
    note: `Handover proposed at ${handoverLocation.trim()} (${handoverTime.trim()}).`,
  };
  return {
    ...match,
    handoverLocation: handoverLocation.trim(),
    handoverTime: handoverTime.trim(),
    handoverProposedBy: proposedByUid,
    status: 'Handover Scheduled',
    recoveryHistory: [...(match.recoveryHistory ?? []), nextEvent],
    updatedAt: now,
  };
}

export function confirmHandoverByParty(
  match: MatchRecord,
  role: 'claimant' | 'finder'
): { updatedMatch: MatchRecord; fullyRecovered: boolean } {
  if (match.status !== 'Verified' && match.status !== 'Handover Scheduled') {
    throw new Error('Cannot confirm handover for an unverified or closed match.');
  }
  const claimantConfirmed = role === 'claimant' ? true : match.claimantConfirmed;
  const finderConfirmed = role === 'finder' ? true : match.finderConfirmed;
  const fullyRecovered = claimantConfirmed && finderConfirmed;
  const now = new Date().toISOString();

  const history: RecoveryHistoryEvent[] = [
    ...(match.recoveryHistory ?? []),
    {
      timestamp: now,
      stage: role === 'claimant' ? 'claimant_confirmed' : 'finder_confirmed',
      actor: role === 'claimant' ? match.lostOwnerId : match.foundOwnerId,
      note: `${role === 'claimant' ? 'Claimant' : 'Finder'} confirmed item handover.`,
    },
  ];
  if (fullyRecovered) {
    history.push({
      timestamp: now,
      stage: 'recovered',
      actor: 'Findly AI Recovery Agent',
      note: 'Both parties confirmed safe return. Case archived as Recovered.',
    });
  }

  return {
    updatedMatch: {
      ...match,
      claimantConfirmed,
      finderConfirmed,
      status: fullyRecovered ? 'Recovered' : 'Handover Scheduled',
      recoveryHistory: history,
      updatedAt: now,
    },
    fullyRecovered,
  };
}
