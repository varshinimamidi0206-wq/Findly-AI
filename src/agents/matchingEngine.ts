import {
  DEFAULT_MATCHING_WEIGHTS,
  DescriptionAnalysisOutput,
  ImageIntelligenceOutput,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
  LocationTimeComparison,
  MatchRecord,
  MatchScoreBreakdown,
  MatchingWeights,
  NotificationItem,
  NotificationType,
  RecoveryHistoryEvent,
  VerificationQuestion,
  VerificationStatus,
} from '../types/findly';

// ============================================================================
// Campus Spatial Graph (Agent 3: Location & Time Agent)
// ============================================================================

interface CampusZone {
  id: string;
  name: string;
  aliases: string[];
  x: number; // meters relative to campus origin
  y: number;
}

export const CAMPUS_LOCATIONS: CampusZone[] = [
  { id: 'main_library', name: 'Main Library', aliases: ['library', 'reading room', 'study hall', 'stacks', 'quiet floor'], x: 100, y: 120 },
  { id: 'student_union', name: 'Student Union', aliases: ['union', 'student center', 'commons', 'cafe', 'food court', 'lounge'], x: 240, y: 160 },
  { id: 'science_building', name: 'Science Building', aliases: ['science', 'chemistry', 'physics', 'biology', 'lab wing', 'science hall'], x: 140, y: 260 },
  { id: 'engineering_hall', name: 'Engineering Hall', aliases: ['engineering', 'cs building', 'computer science', 'makerspace', 'lecture hall b', 'eng hall'], x: 290, y: 310 },
  { id: 'central_quad', name: 'Central Quad', aliases: ['quad', 'courtyard', 'lawn', 'bench', 'fountain', 'plaza'], x: 180, y: 180 },
  { id: 'campus_security', name: 'Campus Security Desk', aliases: ['security', 'lost and found desk', 'police', 'helpdesk', 'reception', 'welcome center'], x: 220, y: 100 },
  { id: 'auditorium', name: 'Main Auditorium', aliases: ['auditorium', 'theater', 'lecture hall', 'hall a', 'assembly'], x: 350, y: 150 },
  { id: 'dining_commons', name: 'Dining Commons', aliases: ['dining', 'cafeteria', 'canteen', 'mess hall'], x: 80, y: 220 },
  { id: 'sports_complex', name: 'Recreation & Sports Complex', aliases: ['gym', 'sports', 'fitness', 'stadium', 'field', 'rec center'], x: 480, y: 380 },
  { id: 'north_residence', name: 'North Residence Hall', aliases: ['dorm', 'residence', 'hostel', 'north hall', 'housing'], x: 60, y: 420 },
  { id: 'transit_hub', name: 'Campus Transit Hub', aliases: ['bus stop', 'shuttle', 'parking', 'transit', 'station'], x: 420, y: 80 },
];

export const SAFE_HANDOVER_LOCATIONS = [
  'Campus Security Desk (Main Lobby)',
  'Student Union Information Desk',
  'Main Library Circulation Counter',
  'Engineering Hall Front Reception',
  'Science Building Atrium Desk',
] as const;

// ============================================================================
// Semantic Lexicon (Agent 2: Description Analysis Agent)
// ============================================================================

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'was', 'were',
  'near', 'left', 'lost', 'found', 'item', 'very', 'some', 'into', 'onto',
  'about', 'there', 'their', 'inside', 'outside', 'around', 'small', 'large',
  'has', 'had', 'its', 'are', 'but', 'not', 'you', 'all', 'can', 'one', 'two',
]);

const SYNONYM_MAP: Record<string, string> = {
  rucksack: 'backpack',
  knapsack: 'backpack',
  bookbag: 'backpack',
  daypack: 'backpack',
  bagpack: 'backpack',
  ultrabook: 'laptop',
  notebook: 'laptop',
  macbook: 'laptop',
  chromebook: 'laptop',
  thinkpad: 'laptop',
  earphones: 'headphones',
  headset: 'headphones',
  earbuds: 'headphones',
  airpods: 'headphones',
  billfold: 'wallet',
  purse: 'wallet',
  cardholder: 'wallet',
  lanyard: 'idcard',
  badge: 'idcard',
  pass: 'idcard',
  keycard: 'idcard',
  charcoal: 'black',
  obsidian: 'black',
  ebony: 'black',
  matte: 'matte',
  chestnut: 'brown',
  mahogany: 'brown',
  tan: 'brown',
  navy: 'blue',
  cobalt: 'blue',
  indigo: 'blue',
  aluminum: 'silver',
  metallic: 'silver',
  grey: 'gray',
  slate: 'gray',
  decal: 'sticker',
  emblem: 'logo',
  zip: 'zipper',
  clasp: 'buckle',
  strap: 'lanyard',
  scratched: 'scratch',
  scuffed: 'scratch',
};

const COLOR_WORDS = new Set([
  'black', 'white', 'silver', 'gray', 'blue', 'navy', 'red', 'green',
  'brown', 'tan', 'gold', 'yellow', 'purple', 'pink', 'orange', 'beige',
]);

const MATERIAL_WORDS = new Set([
  'nylon', 'canvas', 'leather', 'aluminum', 'metal', 'plastic', 'fabric',
  'silicone', 'wood', 'glass', 'suede', 'polyester', 'hard-shell', 'steel',
]);

const KNOWN_BRANDS = new Set([
  'apple', 'sony', 'bose', 'dell', 'lenovo', 'hp', 'asus', 'samsung',
  'northface', 'herschel', 'jansport', 'patagonia', 'nike', 'adidas',
  'hydroflask', 'yeti', 'anker', 'logitech', 'sennheiser', 'fossil', 'bellroy',
]);

export function tokenizeAndCanonicalize(text: string): string[] {
  const rawTokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));

  const canonical = new Set<string>();
  for (const token of rawTokens) {
    canonical.add(SYNONYM_MAP[token] ?? token);
  }
  return Array.from(canonical);
}

// ============================================================================
// AGENT 2: Description Analysis Agent (Deterministic Pure Core)
// ============================================================================

export function analyzeDescriptionDeterministic(
  itemName: string,
  category: ItemCategory,
  description: string,
  distinguishingFeatures: string
): DescriptionAnalysisOutput {
  const combined = `${itemName} ${description} ${distinguishingFeatures}`;
  const tokens = tokenizeAndCanonicalize(combined);
  const featureTokens = tokenizeAndCanonicalize(distinguishingFeatures);

  const colors = tokens.filter((t) => COLOR_WORDS.has(t));
  const materials = tokens.filter((t) => MATERIAL_WORDS.has(t));
  const brands = tokens.filter((t) => KNOWN_BRANDS.has(t));

  const distinguishingList = distinguishingFeatures
    .split(/[.;,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .slice(0, 6);

  const semanticConcepts = Array.from(
    new Set([category.toLowerCase(), ...tokens.slice(0, 12), ...featureTokens.slice(0, 6)])
  );

  return {
    normalizedTitle: itemName.trim(),
    keywords: tokens.slice(0, 15),
    semanticConcepts,
    distinguishingFeatures: distinguishingList,
    inferredAttributes: {
      colors: Array.from(new Set(colors)),
      materials: Array.from(new Set(materials)),
      brands: Array.from(new Set(brands)),
    },
    source: 'deterministic-nlp',
  };
}

function jaccardAndOverlapScore(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union > 0 ? intersection / union : 0;
  const dice = (2 * intersection) / (setA.size + setB.size);
  return Math.round((jaccard * 0.4 + dice * 0.6) * 100);
}

export function computeDescriptionSimilarity(
  lost: ItemReport,
  found: ItemReport
): { score: number; sharedTerms: string[] } {
  const lostDesc =
    lost.aiDescription ??
    analyzeDescriptionDeterministic(
      lost.itemName,
      lost.category,
      lost.description,
      lost.distinguishingFeatures
    );
  const foundDesc =
    found.aiDescription ??
    analyzeDescriptionDeterministic(
      found.itemName,
      found.category,
      found.description,
      found.distinguishingFeatures
    );

  const lostSet = new Set([
    ...tokenizeAndCanonicalize(lost.itemName),
    ...lostDesc.keywords.map((k) => SYNONYM_MAP[k.toLowerCase()] ?? k.toLowerCase()),
    ...lostDesc.semanticConcepts.flatMap((c) => tokenizeAndCanonicalize(c)),
  ]);
  const foundSet = new Set([
    ...tokenizeAndCanonicalize(found.itemName),
    ...foundDesc.keywords.map((k) => SYNONYM_MAP[k.toLowerCase()] ?? k.toLowerCase()),
    ...foundDesc.semanticConcepts.flatMap((c) => tokenizeAndCanonicalize(c)),
  ]);

  const sharedTerms = Array.from(lostSet).filter((t) => foundSet.has(t));
  let baseScore = jaccardAndOverlapScore(lostSet, foundSet);

  // Category alignment bonus/penalty
  if (lost.category === found.category) {
    baseScore = Math.min(100, baseScore + 18);
  } else {
    baseScore = Math.max(0, Math.round(baseScore * 0.45));
  }

  // Distinguishing features alignment
  const lostFeat = new Set(tokenizeAndCanonicalize(lost.distinguishingFeatures));
  const foundFeat = new Set(tokenizeAndCanonicalize(found.distinguishingFeatures));
  if (lostFeat.size > 0 && foundFeat.size > 0) {
    const featScore = jaccardAndOverlapScore(lostFeat, foundFeat);
    baseScore = Math.round(baseScore * 0.72 + featScore * 0.28);
  }

  return {
    score: clampScore(baseScore),
    sharedTerms: sharedTerms.slice(0, 8),
  };
}

// ============================================================================
// AGENT 1: Image Intelligence Comparison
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
    // Fallback when one side has no uploaded image or vision profile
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
    reasons.push(`matching color profile (${Array.from(lostColors).filter((c) => foundColors.has(c)).join(', ')})`);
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
    score += 5; // neutral when brand is not visibly identifiable
  }

  // 5. Image quality dampening (never overstate clarity on blurry/unclear photos)
  if (vLost.imageQuality === 'unclear' || vFound.imageQuality === 'unclear') {
    score = Math.round(score * 0.78);
    reasons.push('confidence dampened due to unclear photo quality');
  }

  return {
    score: clampScore(score),
    reason: reasons.length > 0 ? `Visual analysis: ${reasons.join('; ')}.` : 'Visual comparison completed.',
  };
}

// ============================================================================
// AGENT 3: Location & Time Agent
// ============================================================================

export function resolveCampusZone(locationText: string): CampusZone | null {
  const normalized = locationText.toLowerCase().trim();
  for (const zone of CAMPUS_LOCATIONS) {
    if (normalized.includes(zone.name.toLowerCase())) return zone;
    for (const alias of zone.aliases) {
      if (normalized.includes(alias)) return zone;
    }
  }
  return null;
}

export function compareLocationAndTime(
  lostLocation: string,
  foundLocation: string,
  lostDate: string,
  lostTime: string,
  foundDate: string,
  foundTime: string
): LocationTimeComparison {
  // Location Proximity
  const zoneLost = resolveCampusZone(lostLocation);
  const zoneFound = resolveCampusZone(foundLocation);

  let locationScore = 45;
  let distanceLabel = 'Unmapped campus area';
  let locationReason = 'Comparing textual location similarity.';

  const normLost = lostLocation.toLowerCase().trim();
  const normFound = foundLocation.toLowerCase().trim();

  if (normLost === normFound) {
    locationScore = 100;
    distanceLabel = 'Exact same location';
    locationReason = `Both reports cite "${lostLocation}".`;
  } else if (zoneLost && zoneFound) {
    if (zoneLost.id === zoneFound.id) {
      locationScore = 94;
      distanceLabel = `Same building/zone (${zoneLost.name})`;
      locationReason = `Both locations fall within ${zoneLost.name}.`;
    } else {
      const distMeters = Math.round(
        Math.hypot(zoneLost.x - zoneFound.x, zoneLost.y - zoneFound.y)
      );
      // Items are often turned in to Campus Security Desk from nearby buildings
      const turnedInToDesk = zoneFound.id === 'campus_security';
      if (turnedInToDesk) {
        locationScore = Math.max(72, Math.round(92 - distMeters * 0.05));
        distanceLabel = `Turned in to ${zoneFound.name} (~${distMeters}m from ${zoneLost.name})`;
        locationReason = `Found item logged at Campus Security Desk, consistent with campus drop-off from ${zoneLost.name}.`;
      } else if (distMeters <= 120) {
        locationScore = 84;
        distanceLabel = `Adjacent zone (~${distMeters}m apart)`;
        locationReason = `${zoneLost.name} and ${zoneFound.name} are immediately adjacent (~${distMeters}m).`;
      } else if (distMeters <= 250) {
        locationScore = 66;
        distanceLabel = `Nearby campus walk (~${distMeters}m apart)`;
        locationReason = `${zoneLost.name} is within a short walk (~${distMeters}m) of ${zoneFound.name}.`;
      } else {
        locationScore = Math.max(20, Math.round(60 - (distMeters - 250) * 0.12));
        distanceLabel = `Distant campus zones (~${distMeters}m apart)`;
        locationReason = `${zoneLost.name} and ${zoneFound.name} are separated by ~${distMeters}m.`;
      }
    }
  } else {
    const locTokensA = new Set(tokenizeAndCanonicalize(lostLocation));
    const locTokensB = new Set(tokenizeAndCanonicalize(foundLocation));
    const tokenSim = jaccardAndOverlapScore(locTokensA, locTokensB);
    locationScore = Math.max(25, tokenSim);
    distanceLabel = tokenSim >= 50 ? 'Partial location name overlap' : 'Different location descriptions';
    locationReason = `Textual location similarity between "${lostLocation}" and "${foundLocation}".`;
  }

  // Time Proximity
  const hasLostDate = Boolean(lostDate && lostDate.trim().length >= 8);
  const hasFoundDate = Boolean(foundDate && foundDate.trim().length >= 8);
  const lostTs = hasLostDate ? parseDateTimeToMs(lostDate, lostTime) : Number.NaN;
  const foundTs = hasFoundDate ? parseDateTimeToMs(foundDate, foundTime) : Number.NaN;
  const diffHours = (foundTs - lostTs) / (1000 * 60 * 60);

  let timeScore = 50;
  let chronologyValid = true;
  let timeReason = '';

  if (Number.isNaN(diffHours)) {
    timeScore = 40;
    timeReason = 'Date or time metadata is incomplete; conservative timing baseline applied.';
  } else if (diffHours < -3) {
    // Found significantly BEFORE reported lost time -> suspicious / unlikely match
    chronologyValid = false;
    timeScore = diffHours < -24 ? 5 : 22;
    timeReason = `Item was reported found ${Math.abs(Math.round(diffHours))}h before the reported loss time.`;
  } else if (diffHours >= -3 && diffHours <= 4) {
    timeScore = 96;
    timeReason =
      diffHours < 0
        ? `Reported within ${Math.abs(Math.round(diffHours * 60))} mins (within approximate clock margin).`
        : `Found within ${Math.max(1, Math.round(diffHours))}h of being lost.`;
  } else if (diffHours <= 24) {
    timeScore = 85;
    timeReason = `Found ${Math.round(diffHours)} hours after the reported loss.`;
  } else if (diffHours <= 72) {
    timeScore = 68;
    timeReason = `Found ${(diffHours / 24).toFixed(1)} days after reported loss (reasonable campus recovery delay).`;
  } else if (diffHours <= 168) {
    timeScore = 46;
    timeReason = `Found ${Math.round(diffHours / 24)} days after reported loss.`;
  } else {
    timeScore = 20;
    timeReason = `More than a week (${Math.round(diffHours / 24)} days) elapsed between reports.`;
  }

  return {
    locationScore: clampScore(locationScore),
    timeScore: clampScore(timeScore),
    distanceLabel,
    timeDeltaHours: Number.isNaN(diffHours) ? 0 : Math.round(diffHours * 10) / 10,
    chronologyValid,
    locationReason,
    timeReason,
  };
}

function parseDateTimeToMs(dateStr: string, timeStr: string): number {
  const safeTime = /^\d{2}:\d{2}/.test(timeStr) ? timeStr.slice(0, 5) : '12:00';
  const parsed = Date.parse(`${dateStr}T${safeTime}:00`);
  return parsed;
}

// ============================================================================
// AGENT 4: Matching Agent (Weighted Transparent Scoring)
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
    cautionFlags.push(`Partial data: missing ${missingSignals.join(' and ')}; score capped conservatively.`);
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
    locTimeEval.distanceLabel + '.',
    cautionFlags.length > 0 ? `Caution: ${cautionFlags[0]}` : 'Requires ownership verification before handover.',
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
  // Efficient pre-filter: skip closed/recovered items and mismatched categories before deep scoring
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

// ============================================================================
// AGENT 5: Ownership Verification Agent (Deterministic Guardrails & Fallback)
// ============================================================================

export function generateSafeVerificationQuestionsFallback(
  category: ItemCategory,
  hiddenCharacteristics: string
): VerificationQuestion[] {
  const lower = hiddenCharacteristics.toLowerCase();
  const questions: VerificationQuestion[] = [];

  if (lower.includes('pocket') || lower.includes('inside') || lower.includes('compartment') || lower.includes('notebook') || lower.includes('charger')) {
    questions.push({
      id: 'q1',
      prompt: 'What distinctive personal item or object was stored inside the bag or case?',
      category: 'contents',
    });
  }
  if (lower.includes('keychain') || lower.includes('tag') || lower.includes('sticker') || lower.includes('charm') || lower.includes('engraving')) {
    questions.push({
      id: 'q2',
      prompt: 'Describe any keychain, sticker, engraving, or external attachment on the item.',
      category: 'attachment',
    });
  }
  if (lower.includes('lining') || lower.includes('interior') || lower.includes('card') || lower.includes('serial') || lower.includes('wallpaper') || lower.includes('scratch')) {
    questions.push({
      id: 'q3',
      prompt: 'Describe an internal detail, color of the lining, hidden mark, or specific card/identifier inside.',
      category: 'detail',
    });
  }

  // Ensure at least 3 distinct category-appropriate questions without leaking secret words
  const categoryDefaults: Record<ItemCategory, VerificationQuestion[]> = {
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

  for (const fallbackQ of categoryDefaults[category] ?? categoryDefaults.Other) {
    if (questions.length >= 3) break;
    if (!questions.some((q) => q.prompt === fallbackQ.prompt)) {
      questions.push({ ...fallbackQ, id: `q${questions.length + 1}` });
    }
  }

  return questions.slice(0, 3);
}

export interface VerificationEvaluationResult {
  status: VerificationStatus;
  consistencyScore: number;
  flaggedInconsistency: boolean;
  requiresHumanReview: boolean;
  evaluationSummary: string;
}

/**
 * Deterministic ownership verification evaluator used when testing or when Gemini API is unavailable.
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

  // Detect evasive / generic guessing patterns
  const combinedAnswers = cleanedAnswers.join(' ').toLowerCase();
  const suspiciousPhrases = ['i forgot', 'maybe everything', 'not sure just give', 'idk', 'anything', 'guess'];
  const hasSuspiciousGuessing = suspiciousPhrases.some((p) => combinedAnswers.includes(p));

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
      consistencyScore: Math.min(consistencyScore, 40),
      flaggedInconsistency: true,
      requiresHumanReview: true,
      evaluationSummary:
        'Claimant responses contained vague or uncertain phrasing. Flagged for Campus Lost & Found staff review before any handover.',
    };
  }

  if (consistencyScore >= 65 && !highValueCategory) {
    return {
      status: 'Verification Successful',
      consistencyScore,
      flaggedInconsistency: false,
      requiresHumanReview: false,
      evaluationSummary:
        'Claimant responses strongly align with protected finder observations across multiple private traits. Ready for supervised campus handover.',
    };
  }

  if (consistencyScore >= 55 && highValueCategory) {
    // High-value items (Electronics, Wallets, ID Cards) require manual confirmation if below 80%
    if (consistencyScore >= 80) {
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

  if (consistencyScore >= 32) {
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

// ============================================================================
// AGENT 6: Notification Agent (Safe Non-Leaking Messages)
// ============================================================================

export function buildAgentNotification(params: {
  id: string;
  userId: string;
  type: NotificationType;
  itemName: string;
  relatedMatchId?: string;
  relatedReportId?: string;
  matchScore?: number;
  handoverLocation?: string;
}): NotificationItem {
  const now = new Date().toISOString();
  switch (params.type) {
    case 'potential_match':
      return {
        id: params.id,
        userId: params.userId,
        type: 'potential_match',
        title: 'Potential Match Identified',
        message: `Findly AI identified a ${params.matchScore ?? 0}% match for "${params.itemName}". Review the side-by-side comparison and begin ownership verification.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'verification_pending':
      return {
        id: params.id,
        userId: params.userId,
        type: 'verification_pending',
        title: 'Ownership Verification Pending',
        message: `Ownership verification questions are ready for "${params.itemName}". Answer the protected questions to confirm ownership.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'manual_review':
      return {
        id: params.id,
        userId: params.userId,
        type: 'manual_review',
        title: 'Verification Requires Manual Review',
        message: `Your verification submission for "${params.itemName}" has been escalated to Campus Lost & Found administrators for human review.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'ready_for_handover':
      return {
        id: params.id,
        userId: params.userId,
        type: 'ready_for_handover',
        title: 'Item Ready for Safe Handover',
        message: `"${params.itemName}" is verified and scheduled for handover at ${params.handoverLocation ?? 'Campus Security Desk'}. Both parties must confirm completion.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'recovered':
      return {
        id: params.id,
        userId: params.userId,
        type: 'recovered',
        title: 'Item Successfully Recovered',
        message: `Both parties confirmed handover for "${params.itemName}". The case is now marked as Recovered.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
    case 'security_alert':
      return {
        id: params.id,
        userId: params.userId,
        type: 'security_alert',
        title: 'Suspicious Activity Flagged',
        message: `A match or submission involving "${params.itemName}" was flagged for moderator review.`,
        relatedMatchId: params.relatedMatchId,
        relatedReportId: params.relatedReportId,
        read: false,
        createdAt: now,
      };
  }
}

/**
 * Prevents duplicate notifications for the same user, notification type, and match/report.
 */
export function deduplicateNotifications(
  incoming: NotificationItem[],
  existing: NotificationItem[] = []
): NotificationItem[] {
  const seenKeys = new Set<string>(
    existing.map((n) => `${n.userId}:${n.type}:${n.relatedMatchId ?? n.relatedReportId ?? n.title}`)
  );
  const unique: NotificationItem[] = [];
  for (const item of incoming) {
    const key = `${item.userId}:${item.type}:${item.relatedMatchId ?? item.relatedReportId ?? item.title}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      unique.push(item);
    }
  }
  return unique;
}

// ============================================================================
// AGENT 7: Recovery Coordination Agent (Dual-Confirmation State Machine)
// ============================================================================

export function proposeHandoverState(
  match: MatchRecord,
  handoverLocation: string,
  handoverTime: string,
  proposedByUid: string
): MatchRecord {
  if (match.status !== 'Verified' && match.status !== 'Handover Scheduled') {
    throw new Error('Handover can only be coordinated after ownership verification succeeds.');
  }
  if (!handoverLocation.trim() || !handoverTime.trim()) {
    throw new Error('Both a safe campus handover location and time window are required.');
  }
  const now = new Date().toISOString();
  const nextEvent: RecoveryHistoryEvent = {
    timestamp: now,
    stage: 'handover_scheduled',
    actor: proposedByUid,
    note: `Handover proposed at ${handoverLocation.trim()} (${handoverTime.trim()}).`,
  };
  return {
    ...match,
    handoverLocation: handoverLocation.trim(),
    handoverTime: handoverTime.trim(),
    handoverProposedBy: proposedByUid,
    status: 'Handover Scheduled',
    recoveryHistory: [...(match.recoveryHistory ?? []), nextEvent],
    updatedAt: now,
  };
}

export function confirmHandoverByParty(
  match: MatchRecord,
  role: 'claimant' | 'finder'
): { updatedMatch: MatchRecord; fullyRecovered: boolean } {
  if (match.status !== 'Verified' && match.status !== 'Handover Scheduled') {
    throw new Error('Cannot confirm handover for an unverified or closed match.');
  }
  const claimantConfirmed = role === 'claimant' ? true : match.claimantConfirmed;
  const finderConfirmed = role === 'finder' ? true : match.finderConfirmed;
  const fullyRecovered = claimantConfirmed && finderConfirmed;
  const now = new Date().toISOString();

  const history: RecoveryHistoryEvent[] = [
    ...(match.recoveryHistory ?? []),
    {
      timestamp: now,
      stage: role === 'claimant' ? 'claimant_confirmed' : 'finder_confirmed',
      actor: role === 'claimant' ? match.lostOwnerId : match.foundOwnerId,
      note: `${role === 'claimant' ? 'Claimant' : 'Finder'} confirmed item handover.`,
    },
  ];
  if (fullyRecovered) {
    history.push({
      timestamp: now,
      stage: 'recovered',
      actor: 'Findly AI Recovery Agent',
      note: 'Both parties confirmed safe return. Case archived as Recovered.',
    });
  }

  return {
    updatedMatch: {
      ...match,
      claimantConfirmed,
      finderConfirmed,
      status: fullyRecovered ? 'Recovered' : 'Handover Scheduled',
      recoveryHistory: history,
      updatedAt: now,
    },
    fullyRecovered,
  };
}

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, n));
}
