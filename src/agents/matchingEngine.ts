import {
  DEFAULT_MATCHING_WEIGHTS,
  ItemReport,
  MatchScoreBreakdown,
  MatchingWeights,
} from '../types/findly';
import { computeImageSimilarity, normalizeImageIntelligence } from './imageSimilarity';
import {
  CAMPUS_LOCATIONS,
  compareLocationAndTime,
  resolveCampusZone,
  SAFE_HANDOVER_LOCATIONS,
} from './locationTimeAgent';
import {
  buildAgentNotification,
  buildHandoverNotifications,
  buildVerificationNotifications,
  confirmHandoverByParty,
  deduplicateNotifications,
  proposeHandoverState,
} from './recoveryCoordination';
import {
  analyzeDescriptionDeterministic,
  clampScore,
  computeDescriptionSimilarity,
  jaccardAndOverlapScore,
  tokenizeAndCanonicalize,
} from './textAnalysis';
import {
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
  VerificationEvaluationResult,
} from './verificationAgent';

// Re-export modular per-agent primitives for backwards compatibility across callers
export {
  analyzeDescriptionDeterministic,
  buildAgentNotification,
  buildHandoverNotifications,
  buildVerificationNotifications,
  CAMPUS_LOCATIONS,
  compareLocationAndTime,
  computeDescriptionSimilarity,
  computeImageSimilarity,
  confirmHandoverByParty,
  deduplicateNotifications,
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
  normalizeImageIntelligence,
  proposeHandoverState,
  resolveCampusZone,
  SAFE_HANDOVER_LOCATIONS,
  tokenizeAndCanonicalize,
};
export type { VerificationEvaluationResult };

// ============================================================================
// AGENT 4: Matching Agent (Weighted Transparent Scoring & Duplicate Guard)
// ============================================================================

export function validateWeights(weights: MatchingWeights): MatchingWeights {
  const sum = weights.image + weights.description + weights.location + weights.time;
  if (Math.abs(sum - 1) > 0.001) {
    return {
      image: weights.image / sum,
      description: weights.description / sum,
      location: weights.location / sum,
      time: weights.time / sum,
    };
  }
  return weights;
}

export function computeWeightedMatch(
  lost: ItemReport,
  found: ItemReport,
  customWeights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS
): MatchScoreBreakdown {
  const weights = validateWeights(customWeights);

  const imageEval = computeImageSimilarity(lost, found);
  const descEval = computeDescriptionSimilarity(lost, found);
  const locTimeEval = compareLocationAndTime(
    lost.location,
    found.location,
    lost.dateOccurred,
    lost.timeOccurred,
    found.dateOccurred,
    found.timeOccurred
  );

  let rawOverall =
    imageEval.score * weights.image +
    descEval.score * weights.description +
    locTimeEval.locationScore * weights.location +
    locTimeEval.timeScore * weights.time;

  const cautionFlags: string[] = [];
  const missingSignals: string[] = [];

  if (!lost.aiVision || !found.aiVision) {
    missingSignals.push('image metadata');
  }
  if (!lost.location.trim() || !found.location.trim()) {
    missingSignals.push('location details');
  }
  if (!lost.dateOccurred.trim() || !found.dateOccurred.trim()) {
    missingSignals.push('report date/time');
  }

  // Safeguard: NEVER declare a high match based on image similarity alone
  const nonImageAverage =
    (descEval.score * weights.description +
      locTimeEval.locationScore * weights.location +
      locTimeEval.timeScore * weights.time) /
    (weights.description + weights.location + weights.time);

  if (imageEval.score >= 70 && nonImageAverage < 35) {
    rawOverall = Math.min(rawOverall, 48);
    cautionFlags.push(
      'Visual similarity alone is insufficient: description, location, or timing signals conflict.'
    );
  }

  if (!locTimeEval.chronologyValid) {
    rawOverall = Math.min(rawOverall, 44);
    cautionFlags.push('Found timestamp precedes reported loss time beyond approximate margin.');
  }

  if (lost.category !== found.category) {
    rawOverall = Math.min(rawOverall, 45);
    cautionFlags.push(`Category mismatch (${lost.category} vs ${found.category}).`);
  }

  // Missing multiple core signals caps certainty so incomplete reports never appear artificially high
  if (missingSignals.length >= 2) {
    rawOverall = Math.min(rawOverall, 58);
    cautionFlags.push(
      `Partial data: missing ${missingSignals.join(' and ')}; score capped conservatively.`
    );
  }

  const overallScore = clampScore(Math.round(rawOverall));

  const contributingFactors: string[] = [
    imageEval.reason,
    descEval.sharedTerms.length > 0
      ? `Description overlap (${descEval.score}%): shared terms include ${descEval.sharedTerms.slice(0, 5).join(', ')}.`
      : `Description similarity evaluated at ${descEval.score}%.`,
    `Location (${locTimeEval.locationScore}%): ${locTimeEval.locationReason}`,
    `Timing (${locTimeEval.timeScore}%): ${locTimeEval.timeReason}`,
  ];

  const explanation = [
    `Weighted score ${overallScore}% combines image (${imageEval.score}% × ${Math.round(weights.image * 100)}%),`,
    `description (${descEval.score}% × ${Math.round(weights.description * 100)}%),`,
    `location (${locTimeEval.locationScore}% × ${Math.round(weights.location * 100)}%),`,
    `and time (${locTimeEval.timeScore}% × ${Math.round(weights.time * 100)}%).`,
    `${locTimeEval.distanceLabel}.`,
    cautionFlags.length > 0
      ? `Caution: ${cautionFlags[0]}`
      : 'Requires ownership verification before handover.',
  ].join(' ');

  const isViableMatch =
    overallScore >= 52 &&
    lost.category === found.category &&
    locTimeEval.chronologyValid;

  return {
    overallScore,
    imageScore: imageEval.score,
    descriptionScore: descEval.score,
    locationScore: locTimeEval.locationScore,
    timeScore: locTimeEval.timeScore,
    weightsUsed: weights,
    explanation,
    contributingFactors,
    cautionFlags,
    missingSignals: missingSignals.length > 0 ? missingSignals : undefined,
    isViableMatch,
  };
}

export function rankCandidateMatches(
  target: ItemReport,
  candidates: ItemReport[],
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS
): Array<{ candidate: ItemReport; breakdown: MatchScoreBreakdown }> {
  const oppositeType = target.type === 'lost' ? 'found' : 'lost';
  // Pre-filter closed/recovered items and mismatched categories before deep scoring
  return candidates
    .filter(
      (c) =>
        c.id !== target.id &&
        c.type === oppositeType &&
        c.category === target.category &&
        c.status !== 'Recovered' &&
        c.status !== 'Closed'
    )
    .map((candidate) => {
      const lost = target.type === 'lost' ? target : candidate;
      const found = target.type === 'found' ? target : candidate;
      return {
        candidate,
        breakdown: computeWeightedMatch(lost, found, weights),
      };
    })
    .filter((entry) => entry.breakdown.isViableMatch)
    .sort((a, b) => b.breakdown.overallScore - a.breakdown.overallScore);
}

/**
 * Duplicate Report Detection (prevents users from accidentally submitting identical reports)
 */
export function detectDuplicateReport(
  draft: Pick<ItemReport, 'type' | 'ownerId' | 'itemName' | 'category' | 'location' | 'dateOccurred'>,
  existingReports: ItemReport[]
): ItemReport | null {
  const draftTokens = new Set(tokenizeAndCanonicalize(`${draft.itemName} ${draft.location}`));
  for (const rep of existingReports) {
    if (
      rep.type === draft.type &&
      rep.ownerId === draft.ownerId &&
      rep.category === draft.category &&
      rep.dateOccurred === draft.dateOccurred &&
      rep.status !== 'Closed' &&
      rep.status !== 'Recovered'
    ) {
      const repTokens = new Set(tokenizeAndCanonicalize(`${rep.itemName} ${rep.location}`));
      const sim = jaccardAndOverlapScore(draftTokens, repTokens);
      if (sim >= 75) return rep;
    }
  }
  return null;
}
