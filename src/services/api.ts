import {
  AgentStepTrace,
  ImageIntelligenceOutput,
  ItemCategory,
  ItemReport,
  MatchRecord,
  MatchingWeights,
  NotificationItem,
  SystemIntegrationStatus,
  VerificationQuestion,
  VerificationStatus,
} from '../types/findly';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body;
}

export async function fetchSystemStatus(): Promise<SystemIntegrationStatus> {
  return apiJson<SystemIntegrationStatus>('/api/health');
}

export async function uploadValidatedImage(
  dataUrl: string,
  mimeType: string
): Promise<{ url: string; sizeBytes: number; mimeType: string }> {
  return apiJson('/api/uploads/image', {
    method: 'POST',
    body: JSON.stringify({ dataUrl, mimeType }),
  });
}

export async function analyzeItemImage(params: {
  imageBase64: string;
  mimeType: string;
  categoryHint: ItemCategory;
}): Promise<{ analysis: ImageIntelligenceOutput; warning: string | null }> {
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
