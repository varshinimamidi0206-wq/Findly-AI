import {
  DescriptionAnalysisOutput,
  ItemCategory,
  ItemReport,
} from '../types/findly';

// ============================================================================
// AGENT 2: Description Analysis Agent (Pure Canonical Lexicon & Similarity)
// Server-side Gemini NLP adapter lives in src/agents/server/descriptionNlpRunner.ts
// ============================================================================

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'was', 'were',
  'near', 'left', 'lost', 'found', 'item', 'very', 'some', 'into', 'onto',
  'about', 'there', 'their', 'inside', 'outside', 'around', 'small', 'large',
  'has', 'had', 'its', 'are', 'but', 'not', 'you', 'all', 'can', 'one', 'two',
]);

export const SYNONYM_MAP: Record<string, string> = {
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

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, n));
}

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

export function jaccardAndOverlapScore(setA: Set<string>, setB: Set<string>): number {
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

  if (lost.category === found.category) {
    baseScore = Math.min(100, baseScore + 18);
  } else {
    baseScore = Math.max(0, Math.round(baseScore * 0.45));
  }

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
