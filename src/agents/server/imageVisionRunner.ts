import { ThinkingLevel, Type } from '@google/genai';
import { buildContentHash } from '../../server/cache';
import { SERVER_CONFIG } from '../../server/config';
import { logCloudEvent } from '../../server/logger';
import {
  ImageIntelligenceOutput,
  ITEM_CATEGORIES,
  ItemCategory,
} from '../../types/findly';
import { normalizeImageIntelligence } from '../imageAgent';
import {
  GEMINI_MODEL,
  getGeminiClient,
  visionCache,
  withRetry,
} from './geminiClient';

/**
 * AGENT 1 (Server Adapter): Gemini Vision runner for Image Intelligence.
 * Kept strictly server-side so @google/genai and API keys never enter the browser bundle.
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
      { retries: 1, timeoutMs: SERVER_CONFIG.agentTimeoutsMs.vision, label: 'Agent 1 Vision' }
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
