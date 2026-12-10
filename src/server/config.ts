import { GEMINI_MODEL, MAX_UPLOAD_BYTES } from '../constants/findly';

/**
 * Centralized backend runtime configuration.
 * Secrets remain strictly in process.env and are never hardcoded.
 */
export const SERVER_CONFIG = {
  port: Number(process.env.PORT) || 3000,
  jsonBodyLimit: '8mb',
  maxUploadBytes: MAX_UPLOAD_BYTES,
  geminiModel: GEMINI_MODEL,
  rateLimits: {
    upload: { limit: 15, windowMs: 60_000 },
    analyzeImage: { limit: 20, windowMs: 60_000 },
    processReport: { limit: 15, windowMs: 60_000 },
    verificationStart: { limit: 20, windowMs: 60_000 },
    verificationEvaluate: { limit: 15, windowMs: 60_000 },
    handover: { limit: 30, windowMs: 60_000 },
    admin: { limit: 40, windowMs: 60_000 },
  },
  agentTimeoutsMs: {
    vision: 12_000,
    description: 9_000,
    verificationQuestions: 9_000,
    verificationEvaluate: 9_000,
  },
  cacheConfig: {
    vision: { maxEntries: 80, ttlMs: 30 * 60 * 1000 },
    description: { maxEntries: 150, ttlMs: 30 * 60 * 1000 },
    verificationQuestions: { maxEntries: 100, ttlMs: 20 * 60 * 1000 },
  },
} as const;
