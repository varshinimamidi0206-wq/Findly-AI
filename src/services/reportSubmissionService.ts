import {
  AgentStepTrace,
  ContactPreference,
  ImageIntelligenceOutput,
  ItemCategory,
  ItemReport,
  MatchRecord,
  NotificationItem,
  ReportType,
  UserProfile,
} from '../types/findly';
import { processReportWithAgents, uploadValidatedImage } from './api';
import {
  persistMatchToFirestore,
  persistNotificationToFirestore,
  persistReportToFirestore,
  uploadItemImageToCloudStorage,
} from './firebase';

export interface SubmitReportParams {
  mode: ReportType;
  user: UserProfile;
  itemName: string;
  category: ItemCategory;
  description: string;
  dateOccurred: string;
  timeOccurred: string;
  location: string;
  distinguishingFeatures: string;
  hiddenCharacteristics: string;
  contactPreference: ContactPreference;
  handoverLocation: string;
  imagePreviewUrl: string;
  imageFile: File | null;
  imageBase64?: string;
  imageMimeType?: string;
  visionPreview: ImageIntelligenceOutput | null;
  existingReports: ItemReport[];
  existingMatches: MatchRecord[];
}

export interface SubmitReportResult {
  report: ItemReport;
  matches: MatchRecord[];
  notifications: NotificationItem[];
  trace: AgentStepTrace[];
}

/**
 * Coordinates validated image upload, multi-agent backend orchestration,
 * and optional Firestore persistence outside the React form component.
 */
export async function submitReportWorkflow(
  params: SubmitReportParams
): Promise<SubmitReportResult> {
  const isLost = params.mode === 'lost';
  let resolvedImageUrl = params.imagePreviewUrl;

  if (params.imageFile && params.imagePreviewUrl.startsWith('data:image/')) {
    let uploadedUrl: string | null = null;
    if (!params.user.isDemoUser) {
      uploadedUrl = await uploadItemImageToCloudStorage(params.imageFile, params.user.uid);
    }
    if (!uploadedUrl && params.imageMimeType) {
      const uploaded = await uploadValidatedImage(
        params.imagePreviewUrl,
        params.imageMimeType,
        params.imageFile.name
      );
      uploadedUrl = uploaded.url;
    }
    if (uploadedUrl) {
      resolvedImageUrl = uploadedUrl;
    }
  }

  const now = new Date().toISOString();
  const reportId = `rep_${params.mode}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const draftReport: ItemReport = {
    id: reportId,
    ownerId: params.user.uid,
    ownerName: params.user.displayName,
    type: params.mode,
    visibility: 'campus',
    itemName: params.itemName.trim(),
    category: params.category,
    description: params.description.trim(),
    imageUrl: resolvedImageUrl,
    dateOccurred: params.dateOccurred,
    timeOccurred: params.timeOccurred,
    location: params.location.trim(),
    distinguishingFeatures: params.distinguishingFeatures.trim(),
    contactPreference: params.contactPreference,
    handoverLocation: !isLost ? params.handoverLocation : undefined,
    status: 'Submitted',
    flaggedSuspicious: false,
    aiVision: params.visionPreview ?? undefined,
    isDemoData: params.user.isDemoUser,
    createdAt: now,
    updatedAt: now,
  };

  const trimmedSecrets = !isLost ? params.hiddenCharacteristics.trim() : undefined;

  const pipelineResult = await processReportWithAgents({
    report: draftReport,
    hiddenCharacteristics: trimmedSecrets,
    imageBase64: !params.visionPreview ? params.imageBase64 : undefined,
    imageMimeType: !params.visionPreview ? params.imageMimeType : undefined,
    existingReports: params.existingReports,
    existingMatches: params.existingMatches,
  });

  if (!params.user.isDemoUser) {
    await persistReportToFirestore(pipelineResult.enrichedReport, trimmedSecrets);
    for (const m of pipelineResult.matches) {
      await persistMatchToFirestore(m);
    }
    for (const n of pipelineResult.notifications) {
      await persistNotificationToFirestore(n);
    }
  }

  return {
    report: pipelineResult.enrichedReport,
    matches: pipelineResult.matches,
    notifications: pipelineResult.notifications,
    trace: pipelineResult.agentTrace,
  };
}
