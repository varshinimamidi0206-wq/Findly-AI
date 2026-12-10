import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODEL } from '../../constants/findly';
import { ResponseCache } from '../../server/cache';
import { SERVER_CONFIG } from '../../server/config';
import {
  DescriptionAnalysisOutput,
  ImageIntelligenceOutput,
  VerificationQuestion,
} from '../../types/findly';

export { GEMINI_MODEL };

export const visionCache = new ResponseCache<ImageIntelligenceOutput>(
  SERVER_CONFIG.cacheConfig.vision
);
export const descriptionCache = new ResponseCache<DescriptionAnalysisOutput>(
  SERVER_CONFIG.cacheConfig.description
);
export const verificationQuestionCache = new ResponseCache<{
  questions: VerificationQuestion[];
  source: 'gemini' | 'fallback';
}>(SERVER_CONFIG.cacheConfig.verificationQuestions);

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

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI | null {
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

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms.`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function withRetry<T>(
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
