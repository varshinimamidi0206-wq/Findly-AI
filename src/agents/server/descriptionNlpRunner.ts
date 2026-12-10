import { ThinkingLevel, Type } from '@google/genai';
import { buildContentHash } from '../../server/cache';
import { SERVER_CONFIG } from '../../server/config';
import { logCloudEvent } from '../../server/logger';
import { DescriptionAnalysisOutput, ItemCategory } from '../../types/findly';
import { analyzeDescriptionDeterministic } from '../descriptionAgent';
import {
  descriptionCache,
  GEMINI_MODEL,
  getGeminiClient,
  withRetry,
} from './geminiClient';

/**
 * AGENT 2 (Server Adapter): Gemini semantic extraction runner merged with deterministic NLP.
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
      { retries: 0, timeoutMs: SERVER_CONFIG.agentTimeoutsMs.description, label: 'Agent 2 Description' }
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
