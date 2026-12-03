export const CREDITS_PER_5_SECONDS = {
  hdExport: 2,
  expressExport: 5,
  aiEnhance: 13,
} as const;

export function calculatePer5SecondCredits(durationSeconds: number, creditsPer5Seconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('Duration must be greater than 0 seconds');
  if (!Number.isFinite(creditsPer5Seconds) || creditsPer5Seconds < 0) throw new Error('Credits rate must be a non-negative number');
  return Math.ceil(durationSeconds / 5) * creditsPer5Seconds;
}

export function calculateMp4ExportCredits(resolution: '720p' | '1080p', durationSeconds: number): number {
  if (resolution === '720p') return 0;
  return calculatePer5SecondCredits(durationSeconds, CREDITS_PER_5_SECONDS.hdExport);
}

export function calculateTransparentWebmExportCredits(resolution: '720p' | '1080p', durationSeconds: number): number {
  if (resolution === '720p') return 0;
  return calculatePer5SecondCredits(durationSeconds, CREDITS_PER_5_SECONDS.hdExport);
}

export function calculateExpressWebmExportCredits(durationSeconds: number): number {
  return calculatePer5SecondCredits(durationSeconds, CREDITS_PER_5_SECONDS.expressExport);
}

export function calculateAiEnhanceCredits(durationSeconds: number): number {
  return calculatePer5SecondCredits(durationSeconds, CREDITS_PER_5_SECONDS.aiEnhance);
}

export function getExportDurationLimit(format: 'webm' | 'mp4', resolution: '720p' | '1080p'): number {
  if (format === 'webm' && resolution === '1080p') return 60;
  return 30;
}
