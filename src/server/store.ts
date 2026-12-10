import { MatchRecord, MatchStatus, RecoveryHistoryEvent } from '../types/findly';

export interface ProtectedSecretRecord {
  finderId: string;
  hiddenCharacteristics: string;
}

export interface AuthoritativeMatchState {
  id: string;
  lostReportId: string;
  foundReportId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  status: MatchStatus;
  claimantConfirmed: boolean;
  finderConfirmed: boolean;
  handoverLocation?: string;
  handoverTime?: string;
  handoverProposedBy?: string;
  recoveryHistory: RecoveryHistoryEvent[];
}

/**
 * Isolated server-side authoritative store for:
 * 1. Protected finder verification secrets (never exposed in GET responses).
 * 2. Authoritative match verification & handover statuses so the server never trusts
 *    client-forged `match.status = 'Verified'` or forged party confirmations.
 */
export class ServerStateStore {
  private readonly secretVault = new Map<string, ProtectedSecretRecord>();
  private readonly matches = new Map<string, AuthoritativeMatchState>();

  constructor() {
    this.seedDemoDefaults();
  }

  private seedDemoDefaults(): void {
    this.secretVault.set('demo_found_backpack', {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'TI-84 graphing calculator and a spiral green physics notebook inside the front pocket; orange aluminum climbing carabiner keychain clipped to the side loop; teal patterned nylon inner lining.',
    });
    this.secretVault.set('demo_found_laptop', {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Blue mountain peak lock screen wallpaper with profile name MayaC; small curved scratch next to left USB-C port; hardware serial ending in 7K92.',
    });
    this.secretVault.set('demo_found_headphones', {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Braided USB-C charging cable and silver 3.5mm audio adapter inside case; small silver monogram sticker M.C. inside right headband fold; light slate gray microsuede interior lining.',
    });
    this.secretVault.set('demo_found_id', {
      finderId: 'demo_finder_liam',
      hiddenCharacteristics:
        'Robotics Club metallic foil sticker tucked behind the ID card inside the clear sleeve; small brass locker key on the metal ring; last 3 ID digits 482.',
    });

    this.matches.set('demo_match_backpack', {
      id: 'demo_match_backpack',
      lostReportId: 'demo_lost_backpack',
      foundReportId: 'demo_found_backpack',
      lostOwnerId: 'demo_student_maya',
      foundOwnerId: 'demo_finder_liam',
      status: 'Potential Match',
      claimantConfirmed: false,
      finderConfirmed: false,
      recoveryHistory: [
        {
          timestamp: '2026-12-09T12:15:00.000Z',
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: 'Candidate match identified across image, description, location, and timing.',
        },
      ],
    });

    this.matches.set('demo_match_laptop', {
      id: 'demo_match_laptop',
      lostReportId: 'demo_lost_laptop',
      foundReportId: 'demo_found_laptop',
      lostOwnerId: 'demo_student_maya',
      foundOwnerId: 'demo_finder_liam',
      status: 'Manual Review Required',
      claimantConfirmed: false,
      finderConfirmed: false,
      recoveryHistory: [
        {
          timestamp: '2026-12-08T15:40:00.000Z',
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: 'High-value electronics match detected.',
        },
        {
          timestamp: '2026-12-08T17:45:00.000Z',
          stage: 'verification_submitted',
          actor: 'Maya Chen',
          note: 'Escalated for brief Campus Security administrator review.',
        },
      ],
    });

    this.matches.set('demo_match_headphones', {
      id: 'demo_match_headphones',
      lostReportId: 'demo_lost_headphones',
      foundReportId: 'demo_found_headphones',
      lostOwnerId: 'demo_student_maya',
      foundOwnerId: 'demo_finder_liam',
      status: 'Handover Scheduled',
      handoverLocation: 'Student Union Information Desk',
      handoverTime: '2026-12-10 · 2:30 PM',
      handoverProposedBy: 'demo_student_maya',
      claimantConfirmed: false,
      finderConfirmed: true,
      recoveryHistory: [
        {
          timestamp: '2026-12-07T17:25:00.000Z',
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: 'Candidate match identified.',
        },
        {
          timestamp: '2026-12-07T18:18:00.000Z',
          stage: 'verified',
          actor: 'Findly AI Verification Agent',
          note: 'Ownership confirmed against protected finder traits.',
        },
        {
          timestamp: '2026-12-08T10:00:00.000Z',
          stage: 'finder_confirmed',
          actor: 'Liam Patel',
          note: 'Finder confirmed handover drop-off at Student Union Information Desk.',
        },
      ],
    });

    this.matches.set('demo_match_wallet', {
      id: 'demo_match_wallet',
      lostReportId: 'demo_lost_wallet',
      foundReportId: 'demo_found_wallet',
      lostOwnerId: 'demo_finder_liam',
      foundOwnerId: 'demo_student_maya',
      status: 'Recovered',
      handoverLocation: 'Campus Security Desk (Main Lobby)',
      handoverTime: '2026-12-06 · 11:00 AM',
      handoverProposedBy: 'demo_student_maya',
      claimantConfirmed: true,
      finderConfirmed: true,
      recoveryHistory: [
        {
          timestamp: '2026-12-05T13:50:00.000Z',
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: 'Candidate match identified.',
        },
        {
          timestamp: '2026-12-06T11:30:00.000Z',
          stage: 'recovered',
          actor: 'Dual-Party Confirmation',
          note: 'Both claimant and finder confirmed safe return at Campus Security Desk.',
        },
      ],
    });
  }

  getSecret(reportId: string): ProtectedSecretRecord | undefined {
    return this.secretVault.get(reportId);
  }

  registerSecret(
    reportId: string,
    callerUid: string,
    isAdmin: boolean,
    hiddenCharacteristics: string
  ): { ok: true } | { ok: false; status: number; error: string } {
    const existing = this.secretVault.get(reportId);
    if (existing && existing.finderId !== callerUid && !isAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'You are not authorized to modify protected characteristics for another user’s report.',
      };
    }

    this.secretVault.set(reportId, {
      finderId: existing?.finderId ?? callerUid,
      hiddenCharacteristics,
    });
    return { ok: true };
  }

  registerMatch(match: MatchRecord): void {
    if (this.matches.has(match.id)) return;
    this.matches.set(match.id, {
      id: match.id,
      lostReportId: match.lostReportId,
      foundReportId: match.foundReportId,
      lostOwnerId: match.lostOwnerId,
      foundOwnerId: match.foundOwnerId,
      status: match.status,
      claimantConfirmed: match.claimantConfirmed,
      finderConfirmed: match.finderConfirmed,
      handoverLocation: match.handoverLocation,
      handoverTime: match.handoverTime,
      handoverProposedBy: match.handoverProposedBy,
      recoveryHistory: match.recoveryHistory ? [...match.recoveryHistory] : [
        {
          timestamp: match.createdAt,
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: `Candidate match scored at ${match.overallScore}%.`,
        },
      ],
    });
  }

  getMatch(matchId: string): AuthoritativeMatchState | undefined {
    return this.matches.get(matchId);
  }

  updateMatchStatus(
    matchId: string,
    nextStatus: MatchStatus,
    event: RecoveryHistoryEvent,
    fallbackMeta?: {
      lostReportId: string;
      foundReportId: string;
      lostOwnerId: string;
      foundOwnerId: string;
    }
  ): AuthoritativeMatchState | undefined {
    let record = this.matches.get(matchId);
    if (!record && fallbackMeta) {
      record = {
        id: matchId,
        ...fallbackMeta,
        status: nextStatus,
        claimantConfirmed: false,
        finderConfirmed: false,
        recoveryHistory: [],
      };
      this.matches.set(matchId, record);
    }
    if (!record) return undefined;

    record.status = nextStatus;
    record.recoveryHistory = [...record.recoveryHistory, event];
    return record;
  }

  saveMatchHandover(updated: MatchRecord): AuthoritativeMatchState {
    const existing = this.matches.get(updated.id);
    const next: AuthoritativeMatchState = {
      id: updated.id,
      lostReportId: existing?.lostReportId ?? updated.lostReportId,
      foundReportId: existing?.foundReportId ?? updated.foundReportId,
      lostOwnerId: existing?.lostOwnerId ?? updated.lostOwnerId,
      foundOwnerId: existing?.foundOwnerId ?? updated.foundOwnerId,
      status: updated.status,
      claimantConfirmed: updated.claimantConfirmed,
      finderConfirmed: updated.finderConfirmed,
      handoverLocation: updated.handoverLocation,
      handoverTime: updated.handoverTime,
      handoverProposedBy: updated.handoverProposedBy,
      recoveryHistory: updated.recoveryHistory ?? existing?.recoveryHistory ?? [],
    };
    this.matches.set(updated.id, next);
    return next;
  }
}
