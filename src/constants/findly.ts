import { ItemCategory } from '../types/findly';

/**
 * Shared domain constants used consistently across frontend, agents, and backend.
 * Eliminates scattered magic numbers and duplicated configuration literals.
 */
export const ADMIN_EMAIL = 'varshinimamidi0206@gmail.com';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict cap

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const HIGH_VALUE_CATEGORIES: readonly ItemCategory[] = [
  'Electronics',
  'Wallets and Money',
  'ID Cards',
];

export const MATCH_THRESHOLDS = {
  MIN_VIABLE_SCORE: 52,
  IMAGE_ONLY_HIGH_SCORE: 70,
  IMAGE_ONLY_LOW_NON_IMAGE_AVG: 35,
  IMAGE_ONLY_CAP: 48,
  INVALID_CHRONOLOGY_CAP: 44,
  CATEGORY_MISMATCH_CAP: 45,
  MISSING_SIGNALS_CAP: 58,
  DUPLICATE_REPORT_SIMILARITY: 75,
  MAX_CANDIDATES_PER_REPORT: 5,
} as const;

export const VERIFICATION_THRESHOLDS = {
  STANDARD_AUTO_APPROVE: 65,
  HIGH_VALUE_AUTO_APPROVE: 80,
  HIGH_VALUE_REVIEW_FLOOR: 55,
  PARTIAL_REVIEW_FLOOR: 32,
  SERVER_MIN_AUTO_APPROVE: 70,
  SUSPICIOUS_GUESSING_CAP: 40,
} as const;
