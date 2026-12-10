import { ThinkingLevel, Type } from '@google/genai';
import {
  HIGH_VALUE_CATEGORIES,
  VERIFICATION_THRESHOLDS,
} from '../../constants/findly';
import { buildContentHash } from '../../server/cache';
import { SERVER_CONFIG } from '../../server/config';
import {
  ItemCategory,
  VerificationQuestion,
  VerificationStatus,
} from '../../types/findly';
import {
  evaluateVerificationDeterministic,
  generateSafeVerificationQuestionsFallback,
  VerificationEvaluationResult,
} from '../verificationAgent';
import {
  GEMINI_MODEL,
  getGeminiClient,
  normalizePercentageScore,
  verificationQuestionCache,
  withRetry,
} from './geminiClient';

/**
 * AGENT 5A (Server Adapter): Non-leaking ownership verification question generator.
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
      {
        retries: 0,
        timeoutMs: SERVER_CONFIG.agentTimeoutsMs.verificationQuestions,
        label: 'Agent 5 Questions',
      }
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
 * AGENT 5B (Server Adapter): Evaluates claimant answers against protected finder facts.
 */
export async function runOwnershipEvaluationAgent(params: {
  itemName: string;
  category: ItemCategory;
  questions: VerificationQuestion[];
  claimantAnswers: string[];
  hiddenCharacteristics: string;
}): Promise<VerificationEvaluationResult & { source: 'gemini' | 'deterministic' }> {
  const isHighValue = HIGH_VALUE_CATEGORIES.includes(params.category);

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
      {
        retries: 0,
        timeoutMs: SERVER_CONFIG.agentTimeoutsMs.verificationEvaluate,
        label: 'Agent 5 Evaluation',
      }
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
    const flaggedInconsistency = Boolean(parsed.flaggedInconsistency);
    let requiresHumanReview = Boolean(parsed.requiresHumanReview);

    if (
      status === 'Verification Successful' &&
      (score < VERIFICATION_THRESHOLDS.SERVER_MIN_AUTO_APPROVE ||
        flaggedInconsistency ||
        (isHighValue && score < VERIFICATION_THRESHOLDS.HIGH_VALUE_AUTO_APPROVE))
    ) {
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
