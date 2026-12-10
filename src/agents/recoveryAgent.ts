import { MatchRecord, RecoveryHistoryEvent } from '../types/findly';

// ============================================================================
// AGENT 7: Recovery Coordination Agent
// Safe campus handover scheduling & dual-party confirmation state machine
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
