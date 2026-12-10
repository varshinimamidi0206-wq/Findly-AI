import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  DescriptionAnalysisOutput,
  ImageIntelligenceOutput,
  ITEM_CATEGORIES,
  ItemCategory,
  VerificationQuestion,
  VerificationStatus,
} from '../types/findly';
import {
  analyzeDescriptionDeterministic,
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
  normalizeImageIntelligence,
  VerificationEvaluationResult,
} from './matchingEngine';
import { buildContentHash, ResponseCache } from '../server/cache';
import { logCloudEvent } from '../server/logger';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

const visionCache = new ResponseCache<ImageIntelligenceOutput>({
  maxEntries: 80,
  ttlMs: 30 * 60 * 1000,
});
const descriptionCache = new ResponseCache<DescriptionAnalysisOutput>({
  maxEntries: 150,
  ttlMs: 30 * 60 * 1000,
});
const verificationQuestionCache = new ResponseCache<{
  questions: VerificationQuestion[];
  source: 'gemini' | 'fallback';
}>({
  maxEntries: 100,
  ttlMs: 20 * 60 * 1000,
});

export function getAgentCacheStats() {
  return {
    vision: visionCache.stats(),
    description: descriptionCache.stats(),
    verificationQuestions: verificationQuestionCache.stats(),
  };
}

export function clearAgentCaches(): void {
  visionCache.clear();
  descriptionCache.clear();
  verificationQuestionCache.clear();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

/**
 * Normalizes a model-returned score to an integer 0..100 percentage.
 * Handles cases where an LLM outputs a 0.0-1.0 fraction (e.g., 1 or 0.92 -> 100 or 92).
 */
export function normalizePercentageScore(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || Number.isNaN(raw) || !Number.isFinite(raw)) {
    return Math.max(0, Math.min(100, Math.round(fallback)));
  }
  const scaled = raw > 0 && raw <= 1 ? raw * 100 : raw;
  return Math.max(0, Math.min(100, Math.round(scaled)));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetry<T>(
  fn: () => Promise<T>,
  options: { retries?: number; timeoutMs?: number; label?: string } = {}
): Promise<T> {
  const { retries = 1, timeoutMs = 10_000, label = 'Gemini agent' } = options;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await withTimeout(fn(), timeoutMs, label);
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

/**
 * AGENT 1: Image Intelligence Agent (Server-side Gemini Vision)
 * Strictly observes only visible details; never fabricates brands or traits.
 */
export async function runImageIntelligenceAgent(params: {
  imageBase64: string;
  mimeType: string;
  categoryHint: ItemCategory;
}): Promise<{ result: ImageIntelligenceOutput; aiError?: string; cached?: boolean }> {
  const cacheKey = buildContentHash('vision', params.mimeType, params.categoryHint, params.imageBase64);
  const cachedResult = visionCache.get(cacheKey);
  if (cachedResult) {
    logCloudEvent('INFO', 'agent-1-vision', 'Served image intelligence from cache', {
      categoryHint: params.categoryHint,
    });
    return { result: cachedResult, cached: true };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      result: normalizeImageIntelligence(
        {
          detectedCategory: params.categoryHint,
          imageQuality: 'moderate',
          qualityNote: 'GEMINI_API_KEY is not configured; using metadata-only fallback.',
          summary: `Uploaded photo registered under ${params.categoryHint}.`,
          source: 'heuristic-fallback',
        },
        params.categoryHint
      ),
      aiError: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.imageBase64,
                },
              },
              {
                text: [
                  'Analyze this campus Lost & Found item photograph strictly from visible pixels.',
                  `Allowed categories: ${ITEM_CATEGORIES.join(', ')}.`,
                  `User category hint: ${params.categoryHint}.`,
                  'Rules:',
                  '1. Never invent or guess visual details, brands, serials, or contents that are not clearly visible.',
                  '2. Set visibleBrand to empty string if no brand logo or text is clearly legible.',
                  '3. If the image is blurry, dark, cropped, or unclear, set imageQuality to "unclear" and explain why in qualityNote.',
                  '4. Do not transcribe sensitive personal identifiers (ID numbers, credit card numbers, personal addresses).',
                ].join('\n'),
              },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are Findly AI Agent 1 (Image Intelligence Agent). Output strictly factual, conservative visual JSON for campus lost and found matching.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedCategory: { type: Type.STRING },
                primaryColors: { type: Type.ARRAY, items: { type: Type.STRING } },
                shapeAndForm: { type: Type.STRING },
                visibleBrand: { type: Type.STRING },
                distinguishingTraits: { type: Type.ARRAY, items: { type: Type.STRING } },
                imageQuality: { type: Type.STRING },
                qualityNote: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
              required: [
                'detectedCategory',
                'primaryColors',
                'shapeAndForm',
                'distinguishingTraits',
                'imageQuality',
                'qualityNote',
                'summary',
              ],
            },
          },
        }),
      { retries: 1, timeoutMs: 12_000, label: 'Agent 1 Vision' }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const normalized = normalizeImageIntelligence(
      {
        detectedCategory: parsed.detectedCategory as ItemCategory,
        primaryColors: Array.isArray(parsed.primaryColors)
          ? (parsed.primaryColors as string[])
          : [],
        shapeAndForm: typeof parsed.shapeAndForm === 'string' ? parsed.shapeAndForm : undefined,
        visibleBrand:
          typeof parsed.visibleBrand === 'string' && parsed.visibleBrand.trim().length > 0
            ? parsed.visibleBrand.trim()
            : null,
        distinguishingTraits: Array.isArray(parsed.distinguishingTraits)
          ? (parsed.distinguishingTraits as string[])
          : [],
        imageQuality: parsed.imageQuality as 'clear' | 'moderate' | 'unclear',
        qualityNote: typeof parsed.qualityNote === 'string' ? parsed.qualityNote : undefined,
        summary: typeof parsed.summary === 'string' ? parsed.summary : undefined,
        source: 'gemini-vision',
      },
      params.categoryHint
    );

    visionCache.set(cacheKey, normalized);
    return { result: normalized, cached: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini Vision request failed.';
    logCloudEvent('WARNING', 'agent-1-vision', 'Falling back after vision error', {
      error: message,
    });
    return {
      result: normalizeImageIntelligence(
        {
          detectedCategory: params.categoryHint,
          imageQuality: 'moderate',
          qualityNote: 'Live Gemini vision analysis encountered an upstream error; conservative metadata recorded.',
          summary: `Uploaded item photo (${params.categoryHint}).`,
          source: 'heuristic-fallback',
        },
        params.categoryHint
      ),
      aiError: 'Visual analysis fell back to metadata mode.',
    };
  }
}

/**
 * AGENT 2: Description Analysis Agent (Gemini semantic extraction + deterministic canonicalization)
 */
export async function runDescriptionAnalysisAgent(params: {
  itemName: string;
  category: ItemCategory;
  description: string;
  distinguishingFeatures: string;
}): Promise<{ result: DescriptionAnalysisOutput; aiError?: string; cached?: boolean }> {
  const cacheKey = buildContentHash(
    'desc',
    params.category,
    params.itemName.trim().toLowerCase(),
    params.description.trim().toLowerCase(),
    params.distinguishingFeatures.trim().toLowerCase()
  );
  const cachedResult = descriptionCache.get(cacheKey);
  if (cachedResult) {
    return { result: cachedResult, cached: true };
  }

  const deterministic = analyzeDescriptionDeterministic(
    params.itemName,
    params.category,
    params.description,
    params.distinguishingFeatures
  );

  const ai = getGeminiClient();
  if (!ai) {
    descriptionCache.set(cacheKey, deterministic);
    return { result: deterministic, cached: false };
  }

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            `Item Name: ${params.itemName}`,
            `Category: ${params.category}`,
            `Description: ${params.description}`,
            `Distinguishing Features: ${params.distinguishingFeatures || 'None specified'}`,
            'Extract canonical keywords, synonyms (so different user phrasings of the same item match), distinguishing physical features, colors, materials, and brands explicitly stated.',
          ].join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are Findly AI Agent 2 (Description Analysis Agent). Extract structured semantic metadata without inventing details absent from the text.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                normalizedTitle: { type: Type.STRING },
                keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
                semanticConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
                distinguishingFeatures: { type: Type.ARRAY, items: { type: Type.STRING } },
                colors: { type: Type.ARRAY, items: { type: Type.STRING } },
                materials: { type: Type.ARRAY, items: { type: Type.STRING } },
                brands: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['normalizedTitle', 'keywords', 'semanticConcepts', 'distinguishingFeatures'],
            },
          },
        }),
      { retries: 0, timeoutMs: 9_000, label: 'Agent 2 Description' }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const mergeUnique = (a: unknown, b: string[], limit: number) =>
      Array.from(
        new Set([
          ...(Array.isArray(a) ? a.map((v) => String(v).trim().toLowerCase()).filter(Boolean) : []),
          ...b,
        ])
      ).slice(0, limit);

    const merged: DescriptionAnalysisOutput = {
      normalizedTitle:
        typeof parsed.normalizedTitle === 'string' && parsed.normalizedTitle.trim()
          ? parsed.normalizedTitle.trim()
          : deterministic.normalizedTitle,
      keywords: mergeUnique(parsed.keywords, deterministic.keywords, 15),
      semanticConcepts: mergeUnique(parsed.semanticConcepts, deterministic.semanticConcepts, 15),
      distinguishingFeatures:
        Array.isArray(parsed.distinguishingFeatures) && parsed.distinguishingFeatures.length > 0
          ? parsed.distinguishingFeatures.map((v) => String(v).trim()).filter(Boolean).slice(0, 6)
          : deterministic.distinguishingFeatures,
      inferredAttributes: {
        colors: mergeUnique(parsed.colors, deterministic.inferredAttributes.colors, 6),
        materials: mergeUnique(parsed.materials, deterministic.inferredAttributes.materials, 6),
        brands: mergeUnique(parsed.brands, deterministic.inferredAttributes.brands, 4),
      },
      source: 'gemini-text',
    };
    descriptionCache.set(cacheKey, merged);
    return { result: merged, cached: false };
  } catch (err) {
    logCloudEvent('WARNING', 'agent-2-description', 'Description agent fallback used', {
      error: err instanceof Error ? err.message : 'unknown',
    });
    return {
      result: deterministic,
      aiError: 'Description analysis fell back to deterministic mode.',
    };
  }
}

/**
 * AGENT 5A: Ownership Verification Question Generator (Server-Side Secret Vault Only)
 * Generates 3 tailored questions based on protected finder facts WITHOUT revealing any secret values.
 */
export async function runOwnershipQuestionAgent(params: {
  itemName: string;
  category: ItemCategory;
  publicDescription: string;
  hiddenCharacteristics: string;
}): Promise<{ questions: VerificationQuestion[]; source: 'gemini' | 'fallback'; cached?: boolean }> {
  const cacheKey = buildContentHash(
    'verify-q',
    params.category,
    params.itemName.trim().toLowerCase(),
    params.hiddenCharacteristics.trim()
  );
  const cached = verificationQuestionCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const fallback = generateSafeVerificationQuestionsFallback(
    params.category,
    params.hiddenCharacteristics
  );

  const ai = getGeminiClient();
  if (!ai) {
    const out = { questions: fallback, source: 'fallback' as const };
    verificationQuestionCache.set(cacheKey, out);
    return { ...out, cached: false };
  }

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            `Item: ${params.itemName} (${params.category})`,
            `Public Description: ${params.publicDescription}`,
            `PROTECTED FINDER SECRETS (NEVER REVEAL OR HINT AT THESE VALUES): ${params.hiddenCharacteristics}`,
            'Generate exactly 3 clear, concise ownership verification questions that only the true owner can answer based on the protected finder secrets.',
            'CRITICAL SECURITY RULE: Do NOT include any color names, item names, brands, numbers, or clues from the protected secrets inside the question text!',
          ].join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are Findly AI Agent 5 (Ownership Verification Agent). Write neutral, non-leading verification questions that never leak the finder’s protected answers.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      prompt: { type: Type.STRING },
                      category: { type: Type.STRING },
                    },
                    required: ['prompt', 'category'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        }),
      { retries: 0, timeoutMs: 9_000, label: 'Agent 5 Questions' }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      questions?: Array<{ prompt?: string; category?: string }>;
    };

    const validCategories = new Set(['contents', 'physical_mark', 'attachment', 'detail']);
    const cleaned: VerificationQuestion[] = (parsed.questions ?? [])
      .filter((q) => typeof q.prompt === 'string' && q.prompt.trim().length >= 10)
      .slice(0, 3)
      .map((q, idx) => ({
        id: `q${idx + 1}`,
        prompt: q.prompt!.trim(),
        category: validCategories.has(String(q.category))
          ? (q.category as VerificationQuestion['category'])
          : 'detail',
      }));

    if (cleaned.length < 2) {
      return { questions: fallback, source: 'fallback' };
    }
    const out = { questions: cleaned, source: 'gemini' as const };
    verificationQuestionCache.set(cacheKey, out);
    return { ...out, cached: false };
  } catch {
    return { questions: fallback, source: 'fallback' };
  }
}

/**
 * AGENT 5B: Ownership Verification Evaluator (Server-Side Only)
 * Compares claimant answers against protected finder facts; never leaks finder facts in output.
 */
export async function runOwnershipEvaluationAgent(params: {
  itemName: string;
  category: ItemCategory;
  questions: VerificationQuestion[];
  claimantAnswers: string[];
  hiddenCharacteristics: string;
}): Promise<VerificationEvaluationResult & { source: 'gemini' | 'deterministic' }> {
  const highValueCategories: ItemCategory[] = ['Electronics', 'Wallets and Money', 'ID Cards'];
  const isHighValue = highValueCategories.includes(params.category);

  const deterministic = evaluateVerificationDeterministic(
    params.claimantAnswers,
    params.hiddenCharacteristics,
    isHighValue
  );

  const ai = getGeminiClient();
  if (!ai) {
    return { ...deterministic, source: 'deterministic' };
  }

  try {
    const qaLines = params.questions
      .map((q, idx) => `Q${idx + 1}: ${q.prompt}\nClaimant Answer: ${params.claimantAnswers[idx] ?? '(blank)'}`)
      .join('\n\n');

    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            `Item: ${params.itemName} (${params.category})`,
            `PROTECTED FINDER GROUND TRUTH: ${params.hiddenCharacteristics}`,
            'CLAIMANT RESPONSES:',
            qaLines,
            'Evaluate whether the claimant answers truthfully match the protected finder ground truth.',
            'CRITICAL POLICY:',
            '1. NEVER quote or reveal the protected finder ground truth in your evaluationSummary.',
            '2. If answers appear guessed, contradictory, vague, or partially right, set requiresHumanReview=true and status="Manual Review Required".',
            '3. Never automatically approve ownership on weak or single-clue matches.',
            '4. Return consistencyScore as an integer percentage from 0 to 100 (for example, 95 for 95% alignment, NEVER a 0.0-1.0 decimal).',
            '5. Allowed status values: "Verification Successful", "Manual Review Required", "Verification Failed".',
          ].join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are Findly AI Agent 5 (Ownership Verification Agent). Protect item owners from fraudulent claims while preserving finder confidentiality.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                status: { type: Type.STRING },
                consistencyScore: {
                  type: Type.INTEGER,
                  description: 'Integer percentage alignment score from 0 to 100 (e.g. 95 for 95%).',
                },
                flaggedInconsistency: { type: Type.BOOLEAN },
                requiresHumanReview: { type: Type.BOOLEAN },
                evaluationSummary: { type: Type.STRING },
              },
              required: [
                'status',
                'consistencyScore',
                'flaggedInconsistency',
                'requiresHumanReview',
                'evaluationSummary',
              ],
            },
          },
        }),
      { retries: 0, timeoutMs: 9_000, label: 'Agent 5 Evaluation' }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const allowedStatuses: VerificationStatus[] = [
      'Verification Successful',
      'Manual Review Required',
      'Verification Failed',
    ];
    let status: VerificationStatus = allowedStatuses.includes(parsed.status as VerificationStatus)
      ? (parsed.status as VerificationStatus)
      : deterministic.status;

    const score = normalizePercentageScore(parsed.consistencyScore, deterministic.consistencyScore);

    let flaggedInconsistency = Boolean(parsed.flaggedInconsistency);
    let requiresHumanReview = Boolean(parsed.requiresHumanReview);

    // Hard server policy: Never auto-declare ownership if consistency is below 70 or flagged
    if (status === 'Verification Successful' && (score < 70 || flaggedInconsistency || (isHighValue && score < 80))) {
      status = 'Manual Review Required';
      requiresHumanReview = true;
    }

    return {
      status,
      consistencyScore: score,
      flaggedInconsistency,
      requiresHumanReview,
      evaluationSummary:
        typeof parsed.evaluationSummary === 'string' && parsed.evaluationSummary.trim().length > 0
          ? parsed.evaluationSummary.trim().slice(0, 800)
          : deterministic.evaluationSummary,
      source: 'gemini',
    };
  } catch {
    return { ...deterministic, source: 'deterministic' };
  }
}
