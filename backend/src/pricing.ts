import { calculateAiEnhanceCredits as calculateSharedAiEnhanceCredits } from '../../shared/pricing';

export type AiPricingConfig = {
  aiEnhance: { creditsPer5Seconds: number; maxDurationSeconds: number };
  aiVideo768: { turboCreditsPer5Seconds: number; extendCreditsPer5Seconds: number; extendBaseCredits: number; turboSeconds: number; maxDurationSeconds: number };
  aiVideo1080: { turboCreditsPer5Seconds: number; extendCreditsPer5Seconds: number; extendBaseCredits: number; turboSeconds: number; maxDurationSeconds: number };
  aiVideoPreview: { creditsPer5Seconds: number; durationSeconds: number; maxDurationSeconds: number };
};

export const DEFAULT_AI_PRICING_CONFIG: AiPricingConfig = {
  aiEnhance: { creditsPer5Seconds: 13, maxDurationSeconds: 60 },
  aiVideo768: { turboCreditsPer5Seconds: 30, extendCreditsPer5Seconds: 55, extendBaseCredits: 60, turboSeconds: 15, maxDurationSeconds: 60 },
  aiVideo1080: { turboCreditsPer5Seconds: 60, extendCreditsPer5Seconds: 120, extendBaseCredits: 180, turboSeconds: 15, maxDurationSeconds: 60 },
  aiVideoPreview: { creditsPer5Seconds: 13, durationSeconds: 5, maxDurationSeconds: 5 },
};

export function parseAiPricingConfig(raw?: string): AiPricingConfig {
  if (!raw) return DEFAULT_AI_PRICING_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<AiPricingConfig>;
    return {
      aiEnhance: { ...DEFAULT_AI_PRICING_CONFIG.aiEnhance, ...(parsed.aiEnhance || {}) },
      aiVideo768: { ...DEFAULT_AI_PRICING_CONFIG.aiVideo768, ...(parsed.aiVideo768 || {}) },
      aiVideo1080: { ...DEFAULT_AI_PRICING_CONFIG.aiVideo1080, ...(parsed.aiVideo1080 || {}) },
      aiVideoPreview: { ...DEFAULT_AI_PRICING_CONFIG.aiVideoPreview, ...(parsed.aiVideoPreview || {}) },
    };
  } catch {
    throw new Error('AI_PRICING_CONFIG must be valid JSON');
  }
}

function validateDuration(durationSeconds: number, maxDurationSeconds: number): void {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > maxDurationSeconds) {
    throw new Error(`Duration must be >0 and <=${maxDurationSeconds}s`);
  }
}

export function calculateAiEnhanceCredits(config: AiPricingConfig, durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('Duration must be greater than 0 seconds');
  if (config.aiEnhance.creditsPer5Seconds === 13) return calculateSharedAiEnhanceCredits(durationSeconds);
  return Math.ceil(durationSeconds / 5) * config.aiEnhance.creditsPer5Seconds;
}

export function calculateAiVideoCredits(config: AiPricingConfig, resolution: '768p' | '1080p', durationSeconds: number): number {
  const pricing = resolution === '768p' ? config.aiVideo768 : config.aiVideo1080;
  validateDuration(durationSeconds, pricing.maxDurationSeconds);
  const firstSegment = Math.min(durationSeconds, pricing.turboSeconds);
  const turboBlocks = Math.ceil(firstSegment / 5);
  if (durationSeconds <= pricing.turboSeconds) return turboBlocks * pricing.turboCreditsPer5Seconds;
  const extendBlocks = Math.ceil((durationSeconds - pricing.turboSeconds) / 5);
  return pricing.extendBaseCredits + extendBlocks * pricing.extendCreditsPer5Seconds;
}

export function calculateAiVideoPreviewCredits(config: AiPricingConfig): number {
  return config.aiVideoPreview.creditsPer5Seconds;
}
