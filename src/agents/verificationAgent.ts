import { VERIFICATION_THRESHOLDS } from '../constants/findly';
import {
  ItemCategory,
  VerificationQuestion,
  VerificationStatus,
} from '../types/findly';
import { clampScore, tokenizeAndCanonicalize } from './descriptionAgent';

// ============================================================================
// AGENT 5: Ownership Verification Agent (Pure Guardrails & Fallback Core)
// Server-side Gemini LLM adapters live in src/agents/server/verificationLlmRunner.ts
// ============================================================================

export interface VerificationEvaluationResult {
  status: VerificationStatus;
  consistencyScore: number;
  flaggedInconsistency: boolean;
  requiresHumanReview: boolean;
  evaluationSummary: string;
}

const CATEGORY_DEFAULT_QUESTIONS: Record<ItemCategory, VerificationQuestion[]> = {
  Bags: [
    { id: 'qb1', prompt: 'What distinctive object was inside the front or side pocket?', category: 'contents' },
    { id: 'qb2', prompt: 'Was there any keychain, pin, or tag attached to a zipper?', category: 'attachment' },
    { id: 'qb3', prompt: 'What is the color or pattern of the inner lining?', category: 'detail' },
  ],
  Electronics: [
    { id: 'qe1', prompt: 'Describe any sticker, decal, scratch, or unique mark on the casing or back.', category: 'physical_mark' },
    { id: 'qe2', prompt: 'What is the lock-screen wallpaper, case accessory, or last 4 digits of the serial number?', category: 'detail' },
    { id: 'qe3', prompt: 'Was any cable, adapter, or accessory stored alongside the device?', category: 'contents' },
  ],
  'Wallets and Money': [
    { id: 'qw1', prompt: 'Name two specific cards, memberships, or non-sensitive receipts inside the wallet.', category: 'contents' },
    { id: 'qw2', prompt: 'Is there any photo, note, or distinctive wear/stitching inside the billfold?', category: 'physical_mark' },
    { id: 'qw3', prompt: 'Approximately what currency or small item was kept in the coin/inner slot?', category: 'detail' },
  ],
  'ID Cards': [
    { id: 'qi1', prompt: 'What department, graduation year, or club sticker appears on or behind the card sleeve?', category: 'detail' },
    { id: 'qi2', prompt: 'Describe any additional key, charm, or card kept inside the same holder.', category: 'contents' },
    { id: 'qi3', prompt: 'What are the last 3 digits of your campus ID number (for masked verification)?', category: 'detail' },
  ],
  'Books and Stationery': [
    { id: 'qbk1', prompt: 'What name, initials, or bookmark appears inside the front cover or pages?', category: 'detail' },
    { id: 'qbk2', prompt: 'Describe any margin notes, highlighter color, or tucked handouts inside.', category: 'contents' },
    { id: 'qbk3', prompt: 'Is there any specific wear, fold, or sticker on the cover?', category: 'physical_mark' },
  ],
  Accessories: [
    { id: 'qa1', prompt: 'Describe any inscription, adjustment wear, or unique clasp detail.', category: 'physical_mark' },
    { id: 'qa2', prompt: 'What case, pouch, or extra item was stored with the accessory?', category: 'contents' },
    { id: 'qa3', prompt: 'What specific color detail or brand marking appears on the inside?', category: 'detail' },
  ],
  Clothing: [
    { id: 'qc1', prompt: 'What size label or brand tag appears inside the collar or hem?', category: 'detail' },
    { id: 'qc2', prompt: 'Was anything left inside the pockets?', category: 'contents' },
    { id: 'qc3', prompt: 'Describe any small repair, patch, pin, or distinctive wear mark.', category: 'physical_mark' },
  ],
  Other: [
    { id: 'qo1', prompt: 'Describe one hidden mark, scratch, or personal customization on the item.', category: 'physical_mark' },
    { id: 'qo2', prompt: 'What companion item or detail was inside or attached to it?', category: 'contents' },
    { id: 'qo3', prompt: 'Share any specific detail only the owner would know about this item.', category: 'detail' },
  ],
};

const SUSPICIOUS_GUESSING_PHRASES = [
  'i forgot',
  'maybe everything',
  'not sure just give',
  'idk',
  'anything',
  'guess',
];

export function generateSafeVerificationQuestionsFallback(
  category: ItemCategory,
  hiddenCharacteristics: string
): VerificationQuestion[] {
  const lower = hiddenCharacteristics.toLowerCase();
  const questions: VerificationQuestion[] = [];

  if (
    lower.includes('pocket') ||
    lower.includes('inside') ||
    lower.includes('compartment') ||
    lower.includes('notebook') ||
    lower.includes('charger')
  ) {
    questions.push({
      id: 'q1',
      prompt: 'What distinctive personal item or object was stored inside the bag or case?',
      category: 'contents',
    });
  }
  if (
    lower.includes('keychain') ||
    lower.includes('tag') ||
    lower.includes('sticker') ||
    lower.includes('charm') ||
    lower.includes('engraving')
  ) {
    questions.push({
      id: 'q2',
      prompt: 'Describe any keychain, sticker, engraving, or external attachment on the item.',
      category: 'attachment',
    });
  }
  if (
    lower.includes('lining') ||
    lower.includes('interior') ||
    lower.includes('card') ||
    lower.includes('serial') ||
    lower.includes('wallpaper') ||
    lower.includes('scratch')
  ) {
    questions.push({
      id: 'q3',
      prompt: 'Describe an internal detail, color of the lining, hidden mark, or specific card/identifier inside.',
      category: 'detail',
    });
  }

  for (const fallbackQ of CATEGORY_DEFAULT_QUESTIONS[category] ?? CATEGORY_DEFAULT_QUESTIONS.Other) {
    if (questions.length >= 3) break;
    if (!questions.some((q) => q.prompt === fallbackQ.prompt)) {
      questions.push({ ...fallbackQ, id: `q${questions.length + 1}` });
    }
  }

  return questions.slice(0, 3);
}

/**
 * Deterministic ownership verification evaluator used in tests or when Gemini API is unavailable.
 * Enforces anti-auto-approval guardrails: ambiguous or suspicious responses route to Manual Review.
 */
export function evaluateVerificationDeterministic(
  claimantAnswers: string[],
  hiddenCharacteristics: string,
  highValueCategory: boolean
): VerificationEvaluationResult {
  const cleanedAnswers = claimantAnswers.map((a) => a.trim()).filter((a) => a.length > 0);
  if (cleanedAnswers.length === 0) {
    return {
      status: 'Verification Failed',
      consistencyScore: 0,
      flaggedInconsistency: true,
      requiresHumanReview: false,
      evaluationSummary: 'No verification answers were provided by the claimant.',
    };
  }

  const combinedAnswers = cleanedAnswers.join(' ').toLowerCase();
  const hasSuspiciousGuessing = SUSPICIOUS_GUESSING_PHRASES.some((p) =>
    combinedAnswers.includes(p)
  );

  const secretTokens = new Set(tokenizeAndCanonicalize(hiddenCharacteristics));
  const answerTokens = new Set(tokenizeAndCanonicalize(combinedAnswers));

  let matchedCount = 0;
  for (const token of secretTokens) {
    if (answerTokens.has(token)) matchedCount++;
  }

  const recallRatio = secretTokens.size > 0 ? matchedCount / Math.min(secretTokens.size, 8) : 0;
  const consistencyScore = clampScore(Math.round(Math.min(1, recallRatio) * 100));

  if (hasSuspiciousGuessing) {
    return {
      status: 'Manual Review Required',
      consistencyScore: Math.min(consistencyScore, VERIFICATION_THRESHOLDS.SUSPICIOUS_GUESSING_CAP),
      flaggedInconsistency: true,
      requiresHumanReview: true,
      evaluationSummary:
        'Claimant responses contained vague or uncertain phrasing. Flagged for Campus Lost & Found staff review before any handover.',
    };
  }

  if (consistencyScore >= VERIFICATION_THRESHOLDS.STANDARD_AUTO_APPROVE && !highValueCategory) {
    return {
      status: 'Verification Successful',
      consistencyScore,
      flaggedInconsistency: false,
      requiresHumanReview: false,
      evaluationSummary:
        'Claimant responses strongly align with protected finder observations across multiple private traits. Ready for supervised campus handover.',
    };
  }

  if (consistencyScore >= VERIFICATION_THRESHOLDS.HIGH_VALUE_REVIEW_FLOOR && highValueCategory) {
    if (consistencyScore >= VERIFICATION_THRESHOLDS.HIGH_VALUE_AUTO_APPROVE) {
      return {
        status: 'Verification Successful',
        consistencyScore,
        flaggedInconsistency: false,
        requiresHumanReview: false,
        evaluationSummary:
          'High-confidence alignment on private identifying details for this sensitive item. Supervised campus desk handover recommended.',
      };
    }
    return {
      status: 'Manual Review Required',
      consistencyScore,
      flaggedInconsistency: false,
      requiresHumanReview: true,
      evaluationSummary:
        'Partial alignment on a high-value or sensitive category item. Escalated for brief administrator verification before handover.',
    };
  }

  if (consistencyScore >= VERIFICATION_THRESHOLDS.PARTIAL_REVIEW_FLOOR) {
    return {
      status: 'Manual Review Required',
      consistencyScore,
      flaggedInconsistency: true,
      requiresHumanReview: true,
      evaluationSummary:
        'Claimant answers partially match protected details but contain gaps or ambiguities. Routed to human review.',
    };
  }

  return {
    status: 'Verification Failed',
    consistencyScore,
    flaggedInconsistency: true,
    requiresHumanReview: false,
    evaluationSummary:
      'Claimant responses did not match the protected finder details. Private item details remain concealed.',
  };
}
