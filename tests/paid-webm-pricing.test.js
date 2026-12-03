import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMp4ExportCredits,
  calculateTransparentWebmExportCredits,
  getExportDurationLimit,
} from '../shared/pricing.ts';

test('transparent WebM uses free 720p and paid 1080p profiles', () => {
  assert.equal(getExportDurationLimit('webm', '720p'), 30);
  assert.equal(getExportDurationLimit('webm', '1080p'), 60);
  assert.equal(calculateTransparentWebmExportCredits('720p', 30), 0);
  assert.equal(calculateTransparentWebmExportCredits('1080p', 10), 4);
  assert.equal(calculateTransparentWebmExportCredits('1080p', 30), 12);
  assert.equal(calculateTransparentWebmExportCredits('1080p', 60), 24);
});

test('MP4 keeps the 30 second paid limit', () => {
  assert.equal(getExportDurationLimit('mp4', '720p'), 30);
  assert.equal(getExportDurationLimit('mp4', '1080p'), 30);
  assert.equal(calculateMp4ExportCredits('720p', 30), 0);
  assert.equal(calculateMp4ExportCredits('1080p', 30), 12);
});
