export class ExportError extends Error {
  constructor(stage, message, code = 'EXPORT_FAILED') {
    super(`${stage} failed: ${message}`);
    this.name = 'ExportError';
    this.stage = stage;
    this.code = code;
  }
}

export function normalizeContentType(value = '') {
  return String(value).split(';', 1)[0].trim().toLowerCase();
}

export function validateExportArtifact(blob, expectedMime, stage = 'download') {
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0) {
    throw new ExportError(stage, 'the output file is empty', 'EMPTY_OUTPUT');
  }
  const actualMime = normalizeContentType(blob.type);
  if (actualMime !== normalizeContentType(expectedMime)) {
    throw new ExportError(stage, `the server returned ${actualMime || 'no MIME type'} instead of ${expectedMime}`, 'INVALID_MIME');
  }
  return blob;
}

export function formatExportStatusError(stage, status, message) {
  const detail = message || `the server reported status “${status || 'unknown'}”`;
  return new ExportError(stage, detail, status === 'failed' ? 'SERVER_GENERATION_FAILED' : 'INVALID_EXPORT_STATUS');
}

export function getExportFailureLabel(error, fallback = 'Export') {
  const stage = String(error?.stage || '').toLowerCase();
  if (stage.includes('preview')) return 'Transparent WebM preview failed';
  if (stage.includes('download') || stage.includes('result download')) return 'Transparent WebM download failed';
  if (stage.includes('generation') || stage.includes('encoding') || error?.code === 'SERVER_GENERATION_FAILED') return 'Transparent WebM generation failed';
  return fallback;
}
