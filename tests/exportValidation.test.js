import test from 'node:test';
import assert from 'node:assert/strict';
import { ExportError, formatExportStatusError, getExportFailureLabel, normalizeContentType, validateExportArtifact } from '../src/exportValidation.js';

test('export artifact validation accepts WebM MIME parameters and non-empty output', () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm; codecs=vp9' });
  assert.equal(normalizeContentType(blob.type), 'video/webm');
  assert.equal(validateExportArtifact(blob, 'video/webm', 'download'), blob);
});

test('export artifact validation rejects empty or wrong MIME output', () => {
  assert.throws(() => validateExportArtifact(new Blob([], { type: 'video/webm' }), 'video/webm', 'download'), (error) => error instanceof ExportError && error.code === 'EMPTY_OUTPUT' && error.stage === 'download');
  assert.throws(() => validateExportArtifact(new Blob([new Uint8Array([1])], { type: 'text/html' }), 'video/webm', 'download'), (error) => error instanceof ExportError && error.code === 'INVALID_MIME');
});

test('server status failures remain distinguishable from download failures', () => {
  const error = formatExportStatusError('WebM server generation', 'failed', 'encoder rejected input');
  assert.equal(error.code, 'SERVER_GENERATION_FAILED');
  assert.match(error.message, /WebM server generation failed/);
  assert.equal(getExportFailureLabel(error), 'Transparent WebM generation failed');
  assert.equal(getExportFailureLabel(new ExportError('Transparent WebM download', 'HTTP 502')), 'Transparent WebM download failed');
  assert.equal(getExportFailureLabel(new ExportError('AI preview', 'invalid MIME')), 'Transparent WebM preview failed');
});
