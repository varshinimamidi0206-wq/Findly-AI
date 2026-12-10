import {
  AgentStepTrace,
  ImageIntelligenceOutput,
  ItemCategory,
  ItemReport,
  MatchRecord,
  MatchStatus,
  MatchingWeights,
  NotificationItem,
  RecoveryHistoryEvent,
  SystemIntegrationStatus,
  UserProfile,
  VerificationQuestion,
  VerificationStatus,
} from '../types/findly';
import { auth } from './firebase';

let activeDemoUid: string | null = null;

/**
 * Synchronizes active user context so every protected API call carries either a
 * live Firebase ID Bearer token or a scoped Demo Workspace persona identifier.
 */
export function setApiAuthUser(user: UserProfile | null): void {
  activeDemoUid = user?.isDemoUser ? user.uid : null;
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (auth?.currentUser && !activeDemoUid) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Token retrieval failure falls back cleanly to server 401
    }
  } else if (activeDemoUid) {
    headers['X-Demo-User-Uid'] = activeDemoUid;
  }
  return headers;
}

async function apiJson<T>(url: string, init?: RequestInit, timeoutMs = 25_000): Promise<T> {
  const authHeaders = await buildAuthHeaders();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...(init?.headers ?? {}),
      },
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    return body;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSystemStatus(): Promise<SystemIntegrationStatus> {
  return apiJson<SystemIntegrationStatus>('/api/health', undefined, 10_000);
}

export async function uploadValidatedImage(
  dataUrl: string,
  mimeType: string,
  fileName?: string
): Promise<{ url: string; sizeBytes: number; mimeType: string }> {
  return apiJson('/api/uploads/image', {
    method: 'POST',
    body: JSON.stringify({ dataUrl, mimeType, fileName }),
  });
}

export async function analyzeItemImage(params: {
  imageBase64: string;
  mimeType: string;
  categoryHint: ItemCategory;
}): Promise<{ analysis: ImageIntelligenceOutput; warning: string | null; cached?: boolean }> {
  return apiJson('/api/agents/analyze-image', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function processReportWithAgents(params: {
  report: ItemReport;
  hiddenCharacteristics?: string;
  imageBase64?: string;
  imageMimeType?: string;
  existingReports: ItemReport[];
  existingMatches?: MatchRecord[];
  weights?: MatchingWeights;
}): Promise<{
  enrichedReport: ItemReport;
  matches: MatchRecord[];
  notifications: NotificationItem[];
  agentTrace: AgentStepTrace[];
  warnings: string[];
}> {
  return apiJson('/api/agents/process-report', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function startOwnershipVerification(params: {
  foundReportId: string;
  itemName: string;
  category: ItemCategory;
  publicDescription: string;
}): Promise<{
  questions: VerificationQuestion[];
  source: 'gemini' | 'fallback';
  hasProtectedSecretOnFile: boolean;
}> {
  return apiJson('/api/agents/verification/start', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function evaluateOwnershipVerification(params: {
  matchId?: string;
  lostReportId?: string;
  foundReportId: string;
  itemName: string;
  category: ItemCategory;
  questions: VerificationQuestion[];
  claimantAnswers: string[];
}): Promise<{
  status: VerificationStatus;
  consistencyScore: number;
  flaggedInconsistency: boolean;
  requiresHumanReview: boolean;
  evaluationSummary: string;
  source: 'gemini' | 'deterministic';
  recoveryHistory?: RecoveryHistoryEvent[];
}> {
  return apiJson('/api/agents/verification/evaluate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function proposeHandoverApi(params: {
  match: MatchRecord;
  handoverLocation: string;
  handoverTime: string;
  proposedByUid: string;
}): Promise<{ match: MatchRecord }> {
  return apiJson('/api/agents/handover/propose', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function confirmHandoverApi(params: {
  match: MatchRecord;
  role: 'claimant' | 'finder';
}): Promise<{ updatedMatch: MatchRecord; fullyRecovered: boolean }> {
  return apiJson('/api/agents/handover/confirm', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function submitAdminVerificationDecisionApi(params: {
  verificationId: string;
  matchId: string;
  decision: 'approve' | 'reject';
  note: string;
}): Promise<{
  verificationId: string;
  matchId: string;
  decision: 'approve' | 'reject';
  matchStatus: MatchStatus;
  note: string;
  reviewedBy: string;
  recoveryHistory: RecoveryHistoryEvent[];
}> {
  return apiJson('/api/admin/verifications/decision', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}
