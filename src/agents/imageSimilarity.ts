import {
  ImageIntelligenceOutput,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
} from '../types/findly';
import { clampScore, jaccardAndOverlapScore, tokenizeAndCanonicalize } from './textAnalysis';

// ============================================================================
// AGENT 1: Image Intelligence Normalization & Visual Similarity Core
// ============================================================================

export function normalizeImageIntelligence(
  raw: Partial<ImageIntelligenceOutput> | null | undefined,
  fallbackCategory: ItemCategory
): ImageIntelligenceOutput {
  const validCategory =
    raw?.detectedCategory && ITEM_CATEGORIES.includes(raw.detectedCategory)
      ? raw.detectedCategory
      : fallbackCategory;

  const quality =
    raw?.imageQuality === 'clear' || raw?.imageQuality === 'moderate' || raw?.imageQuality === 'unclear'
      ? raw.imageQuality
      : 'moderate';

  const trimmedBrand = raw?.visibleBrand ? String(raw.visibleBrand).trim().slice(0, 80) : '';

  return {
    detectedCategory: validCategory,
    primaryColors: Array.isArray(raw?.primaryColors)
      ? raw.primaryColors.map((c) => String(c).trim().toLowerCase()).filter(Boolean).slice(0, 5)
      : [],
    shapeAndForm: raw?.shapeAndForm ? String(raw.shapeAndForm).trim().slice(0, 160) : 'Unspecified form',
    visibleBrand: trimmedBrand.length > 0 ? trimmedBrand : null,
    distinguishingTraits: Array.isArray(raw?.distinguishingTraits)
      ? raw.distinguishingTraits.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
      : [],
    imageQuality: quality,
    qualityNote: raw?.qualityNote
      ? String(raw.qualityNote).trim().slice(0, 240)
      : quality === 'unclear'
        ? 'Image clarity is low; visual certainty is reduced.'
        : 'Visual features extracted from visibly observable cues only.',
    summary: raw?.summary ? String(raw.summary).trim().slice(0, 500) : 'Visual inspection completed.',
    source: raw?.source === 'gemini-vision' ? 'gemini-vision' : 'heuristic-fallback',
  };
}

export function computeImageSimilarity(
  lost: ItemReport,
  found: ItemReport
): { score: number; reason: string } {
  const vLost = lost.aiVision;
  const vFound = found.aiVision;

  if (!vLost || !vFound) {
    if (lost.category === found.category) {
      return {
        score: 42,
        reason: 'One report lacks structured image metadata; conservative visual baseline used.',
      };
    }
    return {
      score: 12,
      reason: 'Missing visual metadata and differing categories.',
    };
  }

  let score = 0;
  const reasons: string[] = [];

  // 1. Category visual match (35 pts)
  if (vLost.detectedCategory === vFound.detectedCategory) {
    score += 35;
    reasons.push(`same visual category (${vLost.detectedCategory})`);
  } else {
    reasons.push(`different visual categories (${vLost.detectedCategory} vs ${vFound.detectedCategory})`);
  }

  // 2. Color overlap (25 pts)
  const lostColors = new Set(vLost.primaryColors.flatMap((c) => tokenizeAndCanonicalize(c)));
  const foundColors = new Set(vFound.primaryColors.flatMap((c) => tokenizeAndCanonicalize(c)));
  const colorOverlap = jaccardAndOverlapScore(lostColors, foundColors);
  score += Math.round((colorOverlap / 100) * 25);
  if (colorOverlap >= 50) {
    const shared = Array.from(lostColors).filter((c) => foundColors.has(c));
    reasons.push(`matching color profile (${shared.join(', ')})`);
  }

  // 3. Shape & distinguishing visual traits (30 pts)
  const lostVisualTokens = new Set([
    ...tokenizeAndCanonicalize(vLost.shapeAndForm),
    ...vLost.distinguishingTraits.flatMap((t) => tokenizeAndCanonicalize(t)),
  ]);
  const foundVisualTokens = new Set([
    ...tokenizeAndCanonicalize(vFound.shapeAndForm),
    ...vFound.distinguishingTraits.flatMap((t) => tokenizeAndCanonicalize(t)),
  ]);
  const traitOverlap = jaccardAndOverlapScore(lostVisualTokens, foundVisualTokens);
  score += Math.round((traitOverlap / 100) * 30);
  if (traitOverlap >= 30) {
    reasons.push('overlapping shape and visible hardware/traits');
  }

  // 4. Visible brand consistency (10 pts)
  if (vLost.visibleBrand && vFound.visibleBrand) {
    if (vLost.visibleBrand.toLowerCase() === vFound.visibleBrand.toLowerCase()) {
      score += 10;
      reasons.push(`matching visible brand (${vLost.visibleBrand})`);
    } else {
      score = Math.max(0, score - 20);
      reasons.push(`conflicting visible brands (${vLost.visibleBrand} vs ${vFound.visibleBrand})`);
    }
  } else {
    score += 5;
  }

  // 5. Image quality dampening
  if (vLost.imageQuality === 'unclear' || vFound.imageQuality === 'unclear') {
    score = Math.round(score * 0.78);
    reasons.push('confidence dampened due to unclear photo quality');
  }

  return {
    score: clampScore(score),
    reason: reasons.length > 0 ? `Visual analysis: ${reasons.join('; ')}.` : 'Visual comparison completed.',
  };
}
