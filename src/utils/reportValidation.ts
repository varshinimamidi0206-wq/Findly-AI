import { ALLOWED_IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES } from '../constants/findly';
import { ReportType } from '../types/findly';

export const MAX_REPORT_IMAGE_BYTES = MAX_UPLOAD_BYTES;
export { ALLOWED_IMAGE_MIME_TYPES };

export interface ReportDraftFields {
  mode: ReportType;
  itemName: string;
  description: string;
  dateOccurred: string;
  timeOccurred: string;
  location: string;
  distinguishingFeatures: string;
  hiddenCharacteristics: string;
  imagePreviewUrl: string;
}

export type ReportValidationErrors = Partial<
  Record<
    | 'itemName'
    | 'description'
    | 'dateOccurred'
    | 'timeOccurred'
    | 'location'
    | 'distinguishingFeatures'
    | 'hiddenCharacteristics'
    | 'image',
    string
  >
>;

/**
 * Pure validation for Lost & Found item submissions.
 * Enforces distinguishing features for Lost reports and private hidden details for Found reports.
 */
export function validateReportDraft(draft: ReportDraftFields): ReportValidationErrors {
  const isLost = draft.mode === 'lost';
  const errors: ReportValidationErrors = {};

  if (draft.itemName.trim().length < 2) {
    errors.itemName = 'Enter an item name (at least 2 characters).';
  }
  if (draft.description.trim().length < 10) {
    errors.description = 'Provide a clear description (at least 10 characters).';
  }
  if (!draft.dateOccurred.trim()) {
    errors.dateOccurred = `Select the date ${isLost ? 'lost' : 'found'}.`;
  }
  if (!draft.timeOccurred.trim()) {
    errors.timeOccurred = `Select an approximate time ${isLost ? 'lost' : 'found'}.`;
  }
  if (draft.location.trim().length < 2) {
    errors.location = `Specify where the item was ${isLost ? 'lost' : 'found'}.`;
  }
  if (isLost && draft.distinguishingFeatures.trim().length < 4) {
    errors.distinguishingFeatures = 'List at least one distinguishing feature to improve accuracy.';
  }
  if (!isLost && draft.hiddenCharacteristics.trim().length < 8) {
    errors.hiddenCharacteristics =
      'Provide private identifying details (kept secret) so Agent 5 can verify the rightful owner.';
  }
  if (!draft.imagePreviewUrl.trim()) {
    errors.image = 'Upload an item photograph (or pick a sample campus image below for testing).';
  }

  return errors;
}

/**
 * Validates client-selected image metadata before reading or uploading.
 */
export function validateImageFileMeta(file: { type: string; size: number }): string | null {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    return 'Only JPEG, PNG, or WEBP photographs are accepted.';
  }
  if (file.size > MAX_REPORT_IMAGE_BYTES) {
    return 'Image exceeds the 5 MB upload limit. Choose a smaller photo.';
  }
  return null;
}
