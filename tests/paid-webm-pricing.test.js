import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('free transparent WebM has an exact 30 second shared limit and no Credits cost', () => {
  assert.equal(getExportDurationLimit('webm', '720p'), 30);
  assert.equal(calculateTransparentWebmExportCredits('720p', 30), 0);
  assert.throws(() => calculateTransparentWebmExportCredits('720p', 30.01), /Duration must be greater than 0 seconds/);
  const client = readFileSync(new URL('../src/ClientApp.jsx', import.meta.url), 'utf8');
  assert.match(client, /videoDuration > 30\)/);
  assert.match(client, /500MB/);
  assert.match(client, /does not require Google sign-in/);
  assert.match(client, /source video is uploaded to the server for cloud encoding/);
  assert.match(client, /no watermark/i);
  assert.match(client, /Price not verified/);
  assert.match(client, /billing cycle not verified/);
  assert.match(client, /1080p and AI availability not verified/);
});

test('MP4 keeps the 30 second paid limit', () => {
  assert.equal(getExportDurationLimit('mp4', '720p'), 30);
  assert.equal(getExportDurationLimit('mp4', '1080p'), 30);
  assert.equal(calculateMp4ExportCredits('720p', 30), 0);
  assert.equal(calculateMp4ExportCredits('1080p', 30), 12);
});
