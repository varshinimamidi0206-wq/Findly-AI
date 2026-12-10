export const ITEM_CATEGORIES = [
  'Electronics',
  'ID Cards',
  'Wallets and Money',
  'Books and Stationery',
  'Bags',
  'Accessories',
  'Clothing',
  'Other',
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export type ReportType = 'lost' | 'found';

export const REPORT_STATUSES = [
  'Submitted',
  'Searching',
  'Potential Match Found',
  'Verification Pending',
  'Ready for Handover',
  'Recovered',
  'Closed',
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

export type MatchStatus =
  | 'Potential Match'
  | 'Verification Pending'
  | 'Verified'
  | 'Manual Review Required'
  | 'Rejected'
  | 'Handover Scheduled'
  | 'Recovered';

export type VerificationStatus =
  | 'Pending Verification'
  | 'Verification Successful'
  | 'Verification Failed'
  | 'Manual Review Required';

export type NotificationType =
  | 'potential_match'
  | 'verification_pending'
  | 'manual_review'
  | 'ready_for_handover'
  | 'recovered'
  | 'security_alert';

export type ContactPreference = 'in_app' | 'email' | 'campus_desk';

export type CampusRole = 'student' | 'faculty' | 'staff' | 'admin';

export interface MatchingWeights {
  image: number; // default 0.35
  description: number; // default 0.30
  location: number; // default 0.20
  time: number; // default 0.15
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  image: 0.35,
  description: 0.3,
  location: 0.2,
  time: 0.15,
};

export interface ImageIntelligenceOutput {
  detectedCategory: ItemCategory;
  primaryColors: string[];
  shapeAndForm: string;
  visibleBrand: string | null;
  distinguishingTraits: string[];
  imageQuality: 'clear' | 'moderate' | 'unclear';
  qualityNote: string;
  summary: string;
  source: 'gemini-vision' | 'heuristic-fallback';
}

export interface DescriptionAnalysisOutput {
  normalizedTitle: string;
  keywords: string[];
  semanticConcepts: string[];
  distinguishingFeatures: string[];
  inferredAttributes: {
    colors: string[];
    materials: string[];
    brands: string[];
  };
  source: 'gemini-text' | 'deterministic-nlp';
}

export interface LocationTimeComparison {
  locationScore: number; // 0-100
  timeScore: number; // 0-100
  distanceLabel: string;
  timeDeltaHours: number;
  chronologyValid: boolean;
  locationReason: string;
  timeReason: string;
}

export interface MatchScoreBreakdown {
  overallScore: number; // 0-100 weighted score
  imageScore: number; // 0-100
  descriptionScore: number; // 0-100
  locationScore: number; // 0-100
  timeScore: number; // 0-100
  weightsUsed: MatchingWeights;
  explanation: string;
  contributingFactors: string[];
  cautionFlags: string[];
  missingSignals?: string[];
  isViableMatch: boolean;
}

export interface RecoveryHistoryEvent {
  timestamp: string;
  stage:
    | 'matched'
    | 'verification_submitted'
    | 'verified'
    | 'admin_approved'
    | 'admin_rejected'
    | 'handover_scheduled'
    | 'claimant_confirmed'
    | 'finder_confirmed'
    | 'recovered';
  actor: string;
  note: string;
}

export interface ItemReport {
  id: string;
  ownerId: string;
  ownerName: string;
  type: ReportType;
  visibility: 'campus' | 'private';
  itemName: string;
  category: ItemCategory;
  description: string;
  imageUrl: string;
  dateOccurred: string; // YYYY-MM-DD
  timeOccurred: string; // HH:mm
  location: string;
  distinguishingFeatures: string;
  contactPreference: ContactPreference;
  handoverLocation?: string;
  status: ReportStatus;
  flaggedSuspicious: boolean;
  suspiciousReason?: string;
  aiVision?: ImageIntelligenceOutput;
  aiDescription?: DescriptionAnalysisOutput;
  isDemoData?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Stored exclusively in isolated server memory or `/reports/{id}/secrets/verification`.
 * Never sent to claimants in public payloads.
 */
export interface ProtectedFinderSecret {
  reportId: string;
  finderId: string;
  hiddenCharacteristics: string;
}

export interface MatchRecord {
  id: string;
  lostReportId: string;
  foundReportId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  overallScore: number;
  imageScore: number;
  descriptionScore: number;
  locationScore: number;
  timeScore: number;
  weightsUsed: MatchingWeights;
  explanation: string;
  contributingFactors: string[];
  cautionFlags: string[];
  missingSignals?: string[];
  status: MatchStatus;
  verificationId?: string;
  flaggedSuspicious: boolean;
  suspiciousReason?: string;
  handoverLocation?: string;
  handoverTime?: string;
  handoverProposedBy?: string;
  claimantConfirmed: boolean;
  finderConfirmed: boolean;
  recoveryHistory?: RecoveryHistoryEvent[];
  isDemoData?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  category: 'contents' | 'physical_mark' | 'attachment' | 'detail';
}

export interface VerificationSession {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantId: string;
  finderId: string;
  status: VerificationStatus;
  questions: VerificationQuestion[];
  answers: string[];
  evaluationSummary?: string;
  consistencyScore?: number;
  flaggedInconsistency: boolean;
  requiresHumanReview: boolean;
  adminDecisionNote?: string;
  reviewedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  relatedMatchId?: string;
  relatedReportId?: string;
  read: boolean;
  createdAt: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  department: string;
  phone?: string;
  campusRole: CampusRole;
  contactPreference: ContactPreference;
  isAdmin: boolean;
  isDemoUser: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface AgentStepTrace {
  agentNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  agentName: string;
  status: 'completed' | 'skipped' | 'flagged';
  summary: string;
  durationMs: number;
}

export interface SystemIntegrationStatus {
  geminiConfigured: boolean;
  geminiModel: string;
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  storageBucket: string | null;
  gcsConfigured: boolean;
}

export type NavTab =
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'matches'
  | 'my-reports'
  | 'notifications'
  | 'profile'
  | 'admin';
