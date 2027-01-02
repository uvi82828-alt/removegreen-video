"use client";

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { detectGreen, keyFrame, stabilizeAlpha } from './chroma';
import PairedBeforeAfterSlider from './components/PairedBeforeAfterSlider';
import Scene03Explainer from './components/Scene03Explainer';
import BeforeAfterSlider from './components/BeforeAfterSlider';
import { clearVideoDraft, loadVideoDraft, saveVideoDraft } from './videoDraft';
import { BlogHome, BlogArticle } from './blog/BlogComponents';
import { initAnalytics, setAnalyticsConsent, trackEvent } from './analytics';
import { ExportError, formatExportStatusError, getExportFailureLabel, validateExportArtifact } from './exportValidation';

const FeedbackWidget = lazy(() => import('./components/FeedbackSystem').then((module) => ({ default: module.FeedbackWidget })));
const ResultFeedback = lazy(() => import('./components/FeedbackSystem').then((module) => ({ default: module.ResultFeedback })));
const FeedbackPage = lazy(() => import('./components/FeedbackSystem').then((module) => ({ default: module.FeedbackPage })));
const AdminFeedbackPage = lazy(() => import('./components/FeedbackSystem').then((module) => ({ default: module.AdminFeedbackPage })));

const MAX_BYTES = 500 * 1024 * 1024;
const videoTypes = ['video/mp4', 'video/quicktime', 'video/webm'];
const initialSettings = { strength: 62, edge: 28, spill: 35 };
const AI_ENHANCE_CREDITS_PER_5_SECONDS = 13;
const HD_EXPORT_CREDITS_PER_5_SECONDS = 2;
const EXPRESS_EXPORT_CREDITS_PER_5_SECONDS = 5;
// Keep all user-facing video exports on the single-concurrency cloud encoder.
// This prevents ffmpeg.wasm/Canvas encoding from consuming server/browser CPU.
const CLOUD_EXPORT_RESOLUTION = '720p';
const MAX_SOURCE_WIDTH = 1280;
const MAX_SOURCE_HEIGHT = 720;
const MAX_SOURCE_FPS = 30;
const MAX_SOURCE_FPS_TOLERANCE = 30.5;
const EXTREME_KEY_THRESHOLD = 95;
const HIGH_KEY_THRESHOLD = 80;
const STRENGTH_ENGINE_SCALE = 1.25;

function getEngineSettings(settings) {
  return { ...settings, strength: Math.min(125, Number(settings?.strength ?? 60) * STRENGTH_ENGINE_SCALE) };
}

function get1080pExportCredits(videoDuration) {
  return Math.max(2, Math.ceil(videoDuration / 5) * HD_EXPORT_CREDITS_PER_5_SECONDS);
}

function getExpressExportCredits(videoDuration) {
  return Math.max(5, Math.ceil(videoDuration / 5) * EXPRESS_EXPORT_CREDITS_PER_5_SECONDS);
}

function getMp4ExportCredits(resolution, videoDuration) {
  return resolution === '720p' ? 0 : Math.ceil(videoDuration / 5) * HD_EXPORT_CREDITS_PER_5_SECONDS;
}

const SUBSCRIPTION_PLANS = [
  { name: 'Starter', price: '$9.99 / month', credits: '200 Credits / month', href: '/account?plan=starter&signin=1#signin' },
  { name: 'Creator', price: '$24.99 / month', credits: '1,000 Credits / month', href: '/account?plan=creator&signin=1#signin', recommended: true },
  { name: 'Pro', price: '$49.99 / month', credits: '2,000 Credits / month', href: '/account?plan=pro&signin=1#signin' },
];

function readEditorDraft() {
  if (typeof window === 'undefined') return {};
  try { return JSON.parse(sessionStorage.getItem('removegreen-background-draft') || '{}'); } catch { return {}; }
}

function saveEditorDraft(draft) {
  try { sessionStorage.setItem('removegreen-background-draft', JSON.stringify(draft)); } catch { /* best effort */ }
}

function navigateTo(path) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function cloneImageData(imageData) {
  return new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height);
}

function drawBackground(ctx, mode, solidColor, bgMedia, fit, width, height) {
  if (mode === 'transparent') return;
  if (mode === 'solid') {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = solidColor || '#17201a';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }
  if (!bgMedia) return;
  const mediaWidth = bgMedia.videoWidth || bgMedia.naturalWidth;
  const mediaHeight = bgMedia.videoHeight || bgMedia.naturalHeight;
  if (!mediaWidth || !mediaHeight || (bgMedia.tagName === 'VIDEO' && bgMedia.readyState < 2)) return;
  const scale = fit === 'contain' ? Math.min(width / mediaWidth, height / mediaHeight) : Math.max(width / mediaWidth, height / mediaHeight);
  const drawWidth = mediaWidth * scale;
  const drawHeight = mediaHeight * scale;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(bgMedia, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
  ctx.restore();
}

function drawImageDataLayer(ctx, imageData) {
  const layer = document.createElement('canvas');
  layer.width = imageData.width;
  layer.height = imageData.height;
  layer.getContext('2d', { alpha: true }).putImageData(imageData, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

function renderChromaFrame(video, canvas, target, settings, view, comparePosition = 50, previousAlphaRef = null, background = {}, outputSize = null) {
  if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return null;
  const width = outputSize?.width || video.videoWidth;
  const height = outputSize?.height || video.videoHeight;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const processed = keyFrame(cloneImageData(original), target, settings);
  if (previousAlphaRef) {
    if (!previousAlphaRef.current || previousAlphaRef.current.length !== processed.data.length / 4) previousAlphaRef.current = null;
    previousAlphaRef.current = stabilizeAlpha(processed, previousAlphaRef.current);
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (view === 'original') {
    ctx.putImageData(original, 0, 0);
  } else if (view === 'compare') {
    drawBackground(ctx, background.mode, background.solidColor, background.media, background.fit, canvas.width, canvas.height);
    drawImageDataLayer(ctx, processed);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, Math.round(canvas.width * comparePosition / 100), canvas.height);
    ctx.clip();
    drawImageDataLayer(ctx, original);
    ctx.restore();
  } else if (view === 'mask') {
    const mask = cloneImageData(processed);
    for (let i = 0; i < mask.data.length; i += 4) {
      const alpha = mask.data[i + 3];
      mask.data[i] = alpha; mask.data[i + 1] = alpha; mask.data[i + 2] = alpha; mask.data[i + 3] = 255;
    }
    ctx.putImageData(mask, 0, 0);
  } else {
    if (background.mode === 'transparent') {
      // Transparent export must write the RGBA mask directly. Do not composite
      // a checkerboard or any other opaque layer into the capture canvas.
      ctx.putImageData(processed, 0, 0);
    } else {
      drawBackground(ctx, background.mode, background.solidColor, background.media, background.fit, canvas.width, canvas.height);
      drawImageDataLayer(ctx, processed);
    }
  }
  return { original, processed };
}

function Icon({ children }) { return <span className="icon" aria-hidden="true">{children}</span>; }

function Upload({ onFile, error, buttonLabel = 'Upload Video', showIcon = true, large = false }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const accept = (file) => {
    if (!file) return;
    if (!videoTypes.includes(file.type) && !/\.(mp4|mov|webm)$/i.test(file.name)) return onFile(null, 'Use an MP4, MOV, or WebM video.');
    if (file.size > MAX_BYTES) return onFile(null, 'This file is over the 500MB limit.');
    onFile(file, '');
  };
  return <div className={`upload ${large ? 'upload-primary' : ''} ${dragging ? 'dragging' : ''}`} role="button" tabIndex="0" aria-label="Upload video" onClick={(e) => { if (e.target.tagName !== 'BUTTON' && e.target !== inputRef.current) inputRef.current?.click(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); accept(e.dataTransfer.files[0]); }}>
    <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={(e) => accept(e.target.files[0])} />
    <button type="button" className="upload-button" onClick={() => inputRef.current?.click()}>{showIcon && (large ? <svg className="upload-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14.5v3A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg> : <Icon>↑</Icon>)} {buttonLabel}</button>
    <span className="upload-or">or drag and drop</span>
    <strong>MP4, MOV, or WebM <span>·</span> Up to 500MB</strong>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

function Checkerboard() { return <div className="checkerboard" aria-label="Transparent background preview" style={{ position: 'absolute', inset: 0, display: 'block', width: 'auto', height: 'auto', backgroundColor: '#1b211d', backgroundImage: 'linear-gradient(45deg, #26312b 25%, transparent 25%), linear-gradient(-45deg, #26312b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #26312b 75%), linear-gradient(-45deg, transparent 75%, #26312b 75%)', backgroundSize: '24px 24px', backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0' }} />; }

function MarketingPreview({ onUpload }) {
  const [compare, setCompare] = useState(54);
  const beforeRef = useRef(null);
  const afterRef = useRef(null);
  const compareRef = useRef(54);

  useEffect(() => {
    const before = beforeRef.current;
    const after = afterRef.current;
    if (!before || !after) return undefined;
    let stopped = false;
    let started = false;
    let lastCorrectionAt = 0;
    let syncTimer = null;
    const startWhenReady = () => {
      if (stopped || started || before.readyState < 3 || after.readyState < 3) return;
      started = true;
      before.currentTime = 0;
      after.currentTime = 0;
      Promise.all([before.play(), after.play()]).catch(() => {
        started = false;
      });
    };
    const correctDrift = () => {
      if (stopped || before.paused || after.paused || !before.duration || !after.duration) return;
      const now = performance.now();
      const drift = Math.abs(after.currentTime - before.currentTime);
      if (drift > 0.35 && now - lastCorrectionAt > 1000) {
        lastCorrectionAt = now;
        after.currentTime = before.currentTime;
      }
    };
    const restartBoth = () => {
      if (stopped || before.seeking || after.seeking) return;
      before.pause();
      after.pause();
      before.currentTime = 0;
      after.currentTime = 0;
      started = false;
      window.setTimeout(startWhenReady, 0);
    };
    const maintainPlayback = () => {
      if (stopped) return;
      const beforeNearEnd = Number.isFinite(before.duration) && before.duration > 0 && before.currentTime >= before.duration - 0.12;
      const afterNearEnd = Number.isFinite(after.duration) && after.duration > 0 && after.currentTime >= after.duration - 0.12;
      if (beforeNearEnd || afterNearEnd) {
        restartBoth();
        return;
      }
      correctDrift();
    };
    before.loop = false;
    after.loop = false;
    before.muted = true;
    after.muted = true;
    before.playsInline = true;
    after.playsInline = true;
    before.addEventListener('canplay', startWhenReady);
    after.addEventListener('canplay', startWhenReady);
    startWhenReady();
    syncTimer = window.setInterval(maintainPlayback, 100);
    return () => {
      stopped = true;
      before.pause();
      after.pause();
      before.removeEventListener('canplay', startWhenReady);
      after.removeEventListener('canplay', startWhenReady);
      if (syncTimer) window.clearInterval(syncTimer);
    };
  }, []);

  return <section className="marketing-preview">
    <div className="preview-frame real-person-preview composite-preview">
      <video ref={beforeRef} className="hero-before-video" src="/hero-upload-before.mp4" muted playsInline preload="auto" aria-label="Before video with green screen" />
      <div className="hero-after-layer" style={{ clipPath: `inset(0 0 0 ${compare}%)` }}>
        <div className="hero-after-checkerboard" aria-hidden="true" />
        <video ref={afterRef} className="hero-after-video" src="/hero-upload-after.webm" muted playsInline preload="auto" aria-label="After transparent WebM video" />
      </div>
      <input className="compare-range" aria-label="Compare original and processed video" type="range" min="5" max="95" value={compare} onChange={(e) => setCompare(Number(e.target.value))} />
      <div className="compare-divider" style={{ left: `${compare}%` }}><span>↔</span></div>
      <div className="preview-label before-label">Before — Green Screen</div><div className="preview-label after-label">After — Your WebM Result</div>
    </div>
  </section>;
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '00:00';
  const totalSeconds = Math.floor(value);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function formatExportName(fileName, suffix) {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'removegreen';
  return `${base}-${suffix}`;
}

function frameBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not encode PNG frame')), 'image/png'));
}

function triggerDownload(blob, fileName) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 3000);
}

async function downloadExportArtifact(url, fileName, expectedMime, stage) {
  let response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch (error) {
    throw new ExportError(stage, error instanceof Error ? error.message : 'the download request failed', 'DOWNLOAD_NETWORK_FAILED');
  }
  if (!response.ok) throw new ExportError(stage, `the download endpoint returned HTTP ${response.status}`, 'DOWNLOAD_HTTP_FAILED');
  const blob = validateExportArtifact(await response.blob(), expectedMime, stage);
  triggerDownload(blob, fileName);
}

async function exportPngSequence(video, target, settings, background, onProgress, fileName) {
  const duration = video.duration || 0;
  if (!duration || duration > 30.01) throw new Error('PNG Sequence export is limited to videos up to 30 seconds.');
  const fps = 30;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const canvas = document.createElement('canvas');
  const zip = new JSZip();
  const previousTime = video.currentTime;
  const wasPlaying = !video.paused;
  video.pause();
  try {
    for (let index = 0; index < totalFrames; index += 1) {
      const time = Math.min(index / fps, Math.max(0, duration - 0.001));
      await new Promise((resolve) => {
        if (Math.abs(video.currentTime - time) < 0.001) return resolve();
        video.addEventListener('seeked', resolve, { once: true });
        video.currentTime = time;
      });
      renderChromaFrame(video, canvas, target, settings, 'removed', 50, null, background);
      const frame = await frameBlob(canvas);
      zip.file(`frame-${String(index + 1).padStart(5, '0')}.png`, frame);
      onProgress(Math.round(((index + 1) / totalFrames) * 100));
    }
    const archive = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, (metadata) => onProgress(Math.max(0, Math.round(metadata.percent))));
    triggerDownload(archive, `${formatExportName(fileName, 'png-sequence')}.zip`);
  } finally {
    video.currentTime = previousTime;
    if (wasPlaying) video.play().catch(() => {});
  }
}

async function encodeTransparentWebm(video, target, settings, onProgress, download = true) {
  const duration = video.duration || 0;
  if (!duration || duration > 30.01) throw new Error('Transparent WebM export is limited to videos up to 30 seconds.');
  const fps = 30;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  // The ffmpeg.wasm 0.12.10 build fails while decoding larger 720p PNG batches.
  // Keep each VP9 invocation below that threshold; segments are concatenated later.
  const segmentFrames = fps / 2;
  // Free transparent export is intentionally capped at 1280x720 to bound browser WASM memory.
  // Preserve the source aspect ratio, never upscale, and use even dimensions for VP9.
  const exportScale = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
  const exportSize = {
    width: Math.max(2, Math.floor(video.videoWidth * exportScale / 2) * 2),
    height: Math.max(2, Math.floor(video.videoHeight * exportScale / 2) * 2),
  };
  const diagnostics = {
    stage: 'initializing', frame: 0, totalFrames, videoWidth: video.videoWidth, videoHeight: video.videoHeight,
    exportWidth: exportSize.width, exportHeight: exportSize.height, pngBytes: 0, logs: [],
  };
  const canvas = document.createElement('canvas');
  let ffmpeg = new FFmpeg();
  const segmentPaths = [];
  const segmentData = [];
  const framePaths = new Set();
  let started = false;
  let lastReportedProgress = 0;
  const reportProgress = (message) => {
    const text = String(message);
    const match = text.match(/(\d+)%/);
    if (!match) { onProgress(text); return; }
    const next = Math.max(lastReportedProgress, Math.min(100, Number(match[1])));
    lastReportedProgress = next;
    onProgress(text.replace(/\d+%/, `${next}%`));
  };
  const handleFfmpegLog = ({ message }) => { if (message) diagnostics.logs.push(message); };
  const handleFfmpegProgress = ({ progress }) => {
    const segmentIndex = Math.floor(diagnostics.frame / segmentFrames);
    const segmentCount = Math.ceil(totalFrames / segmentFrames);
    const segmentProgress = Math.max(0, Math.min(1, progress));
    const percent = Math.min(96, 70 + Math.round(((segmentIndex + segmentProgress) / segmentCount) * 26));
    reportProgress(`Encoding transparent WebM… ${percent}%`);
  };
  const fail = (stage, error) => {
    diagnostics.stage = stage;
    const message = error instanceof Error ? error.message : String(error || 'Unknown FFmpeg error');
    const wrapped = new Error(`Transparent WebM ${stage} failed: ${message}`);
    wrapped.cause = error;
    wrapped.exportDiagnostics = { ...diagnostics, ffmpegLogs: diagnostics.logs.join('\\n') };
    console.error('[Transparent WebM export diagnostics]', wrapped.exportDiagnostics);
    return wrapped;
  };
  const safeDelete = async (path) => {
    if (!started) return;
    try { await ffmpeg.deleteFile(path); } catch (error) { console.warn('[Transparent WebM cleanup failed]', path, error); }
  };
  const loadEncoder = async () => {
    const coreBase = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd';
    ffmpeg.on('log', handleFfmpegLog);
    ffmpeg.on('progress', handleFfmpegProgress);
    await ffmpeg.load({
      coreURL: await toBlobURL(`${coreBase}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${coreBase}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    started = true;
  };
  const disposeEncoder = () => {
    if (!started) return;
    ffmpeg.off('log', handleFfmpegLog);
    ffmpeg.off('progress', handleFfmpegProgress);
    ffmpeg.terminate();
    started = false;
  };
  const previousTime = video.currentTime;
  const wasPlaying = !video.paused;
  video.pause();
  try {
    onProgress('Loading transparent WebM encoder…');
    await loadEncoder();
    const segmentCount = Math.ceil(totalFrames / segmentFrames);
    for (let segment = 0; segment < segmentCount; segment += 1) {
      const segmentStart = segment * segmentFrames;
      const segmentEnd = Math.min(totalFrames, segmentStart + segmentFrames);
      const segmentPrefix = `segment-${String(segment + 1).padStart(3, '0')}`;
      const segmentOutput = `${segmentPrefix}.webm`;
      diagnostics.stage = 'frame-writing';
      for (let index = segmentStart; index < segmentEnd; index += 1) {
        diagnostics.frame = index + 1;
        const time = Math.min(index / fps, Math.max(0, duration - 0.001));
        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => reject(new Error('Timed out while decoding a video frame.')), 10000);
          if (Math.abs(video.currentTime - time) < 0.001) { window.clearTimeout(timeout); resolve(); return; }
          video.addEventListener('seeked', () => { window.clearTimeout(timeout); resolve(); }, { once: true });
          video.currentTime = time;
        });
        renderChromaFrame(video, canvas, target, settings, 'removed', 0, null, { mode: 'transparent' }, exportSize);
        let blob = await new Promise((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not encode transparent frame')), 'image/png'));
        let bytes = new Uint8Array(await blob.arrayBuffer());
        const byteLength = bytes.byteLength;
        const framePath = `${segmentPrefix}-frame-${String(index - segmentStart + 1).padStart(5, '0')}.png`;
        framePaths.add(framePath);
        try {
          await ffmpeg.writeFile(framePath, bytes);
          diagnostics.pngBytes += byteLength;
        } catch (error) {
          throw fail(`frame write at frame ${diagnostics.frame}`, error);
        } finally {
          bytes = null;
          blob = null;
        }
        reportProgress(`Preparing transparent WebM… ${Math.round((diagnostics.frame / totalFrames) * 70)}%`);
      }
      diagnostics.stage = 'vp9-encoding';
      let exitCode;
      try {
        exitCode = await ffmpeg.exec([
          '-framerate', String(fps), '-start_number', '1', '-i', `${segmentPrefix}-frame-%05d.png`,
          '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0',
          '-crf', '30', '-b:v', '0', '-an', segmentOutput,
        ]);
      } catch (error) {
        throw fail(`VP9 encoding for segment ${segment + 1}/${segmentCount}`, error);
      }
      if (exitCode !== 0) throw fail(`VP9 encoding for segment ${segment + 1}/${segmentCount} (exit ${exitCode})`, new Error('FFmpeg returned a non-zero exit code.'));
      segmentPaths.push(segmentOutput);
      const encodedSegment = await ffmpeg.readFile(segmentOutput);
      segmentData.push(new Uint8Array(encodedSegment));
      await safeDelete(segmentOutput);
      for (const path of framePaths) { await safeDelete(path); framePaths.delete(path); }
      if (segment + 1 < segmentCount) {
        disposeEncoder();
        ffmpeg = new FFmpeg();
        await loadEncoder();
      }
    }
    diagnostics.stage = 'concat';
    for (let index = 0; index < segmentPaths.length; index += 1) {
      try { await ffmpeg.writeFile(segmentPaths[index], segmentData[index]); }
      catch (error) { throw fail(`segment ${index + 1} restore`, error); }
    }
    const concatText = segmentPaths.map((path) => `file '${path}'`).join('\n') + '\n';
    await ffmpeg.writeFile('segments.txt', new TextEncoder().encode(concatText));
    const concatExit = await ffmpeg.exec(['-f', 'concat', '-safe', '0', '-i', 'segments.txt', '-c', 'copy', '-map', '0:v:0', '-an', 'output.webm']);
    if (concatExit !== 0) throw fail(`WebM segment concat (exit ${concatExit})`, new Error('FFmpeg returned a non-zero exit code.'));
    diagnostics.stage = 'alpha-validation';
    const alphaExit = await ffmpeg.exec(['-v', 'error', '-c:v', 'libvpx-vp9', '-i', 'output.webm', '-vf', 'alphaextract', '-f', 'rawvideo', '-pix_fmt', 'gray', 'alpha.raw']);
    if (alphaExit !== 0) throw fail(`VP9 Alpha decode validation (exit ${alphaExit})`, new Error('libvpx-vp9 alphaextract failed.'));
    const alpha = await ffmpeg.readFile('alpha.raw');
    let alphaMin = 255; let alphaMax = 0; let transparentPixels = 0;
    for (let index = 0; index < alpha.length; index += 1) {
      alphaMin = Math.min(alphaMin, alpha[index]); alphaMax = Math.max(alphaMax, alpha[index]);
      if (alpha[index] < 255) transparentPixels += 1;
    }
    if (transparentPixels < 16) throw fail('VP9 Alpha validation', new Error('Decoded Alpha has fewer than 16 non-opaque pixels.'));
    const output = await ffmpeg.readFile('output.webm');
    if (!output?.byteLength) throw fail('output read', new Error('WebM encoder returned an empty file.'));
    const blob = new Blob([output], { type: 'video/webm' });
    if (download) triggerDownload(blob, 'removegreen-transparent.webm');
    onProgress('Transparent WebM export complete');
    return blob;
  } catch (error) {
    if (!error?.exportDiagnostics) throw fail(diagnostics.stage, error);
    throw error;
  } finally {
    for (const path of framePaths) await safeDelete(path);
    for (const path of segmentPaths) await safeDelete(path);
    for (const path of ['segments.txt', 'probe.txt', 'alpha.raw', 'output.webm']) await safeDelete(path);
    canvas.width = 0;
    canvas.height = 0;
    disposeEncoder();
    video.currentTime = previousTime;
    if (wasPlaying) video.play().catch(() => {});
  }
}

async function runTransparentWebmDiagnostics(video) {
  if (!video?.videoWidth || !video?.videoHeight || video.readyState < 2) {
    throw new Error('Load and decode a video before running WebM diagnostics.');
  }
  const diagnosticScale = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
  const width = Math.max(2, Math.floor(video.videoWidth * diagnosticScale / 2) * 2);
  const height = Math.max(2, Math.floor(video.videoHeight * diagnosticScale / 2) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, width);
  canvas.height = Math.max(2, height);
  const ctx = canvas.getContext('2d', { alpha: true });
  const frames = [];
  const alphaFrames = [];
  const previousTime = video.currentTime;
  video.pause();
  try {
    const frameCount = Math.max(3, Math.ceil(Math.min(video.duration || 3, 3) * 30));
    for (let index = 0; index < frameCount; index += 1) {
      const time = Math.min(index / 30, Math.max(0, (video.duration || 1) - 0.001));
      await new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Diagnostic frame seek timed out.')), 10000);
        if (Math.abs(video.currentTime - time) < 0.001) { window.clearTimeout(timeout); resolve(); return; }
        video.addEventListener('seeked', () => { window.clearTimeout(timeout); resolve(); }, { once: true });
        video.currentTime = time;
      });
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Diagnostic PNG creation failed.')), 'image/png')));
      ctx.clearRect(Math.floor(canvas.width / 2), 0, canvas.width, canvas.height);
      alphaFrames.push(await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Diagnostic Alpha PNG creation failed.')), 'image/png')));
    }

    const run = async (name, args, framePrefix = null, frameBlobs = frames) => {
      const ffmpeg = new FFmpeg();
      const logs = [];
      const result = {
        name, success: false, exitCode: null, writtenFrames: 0, pngBytes: 0,
        videoWidth: video.videoWidth, videoHeight: video.videoHeight,
        exportWidth: canvas.width, exportHeight: canvas.height,
        userAgent: navigator.userAgent, logs, stack: null, error: null,
      };
      const onLog = ({ message }) => { if (message) logs.push(message); };
      const framePaths = framePrefix ? frameBlobs.map((_, index) => `diagnostic-${framePrefix}-png-${index + 1}.png`) : [];
      ffmpeg.on('log', onLog);
      try {
        const coreBase = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd';
        await ffmpeg.load({
          coreURL: await toBlobURL(`${coreBase}/ffmpeg-core.js`, 'text/javascript'),
          wasmURL: await toBlobURL(`${coreBase}/ffmpeg-core.wasm`, 'application/wasm'),
        });
        for (let index = 0; index < frameBlobs.length && framePrefix; index += 1) {
          let bytes = new Uint8Array(await frameBlobs[index].arrayBuffer());
          const byteLength = bytes.byteLength;
          try {
            await ffmpeg.writeFile(framePaths[index], bytes);
            result.writtenFrames += 1;
            result.pngBytes += byteLength;
          } catch (error) {
            throw new Error(`writeFile failed at frame ${index + 1}: ${error?.message || String(error)}`);
          } finally {
            bytes = null;
          }
        }
        let exitCode;
        try {
          exitCode = await ffmpeg.exec(args);
        } catch (error) {
          const wrapped = new Error(`exec failed: ${error?.message || String(error)}`);
          wrapped.cause = error;
          throw wrapped;
        }
        result.exitCode = exitCode;
        if (exitCode !== 0) throw new Error(`FFmpeg returned exit code ${exitCode}.`);
        result.success = true;
      } catch (error) {
        result.error = error?.message || String(error);
        result.stack = error?.stack || String(error);
      } finally {
        for (const path of framePaths) { try { await ffmpeg.deleteFile(path); } catch {} }
        for (const path of ['diagnostic-basic.webm', 'diagnostic-png.webm', 'diagnostic-alpha.webm']) { try { await ffmpeg.deleteFile(path); } catch {} }
        ffmpeg.off('log', onLog);
        ffmpeg.terminate();
      }
      console.group(`[Transparent WebM diagnostic ${name}]`);
      console.log({ ...result, fullFfmpegLog: logs.join('\\n') });
      console.groupEnd();
      return result;
    };

    const results = [
      await run('A-basic-vp9-no-alpha', ['-f', 'lavfi', '-i', `color=c=red:s=${canvas.width}x${canvas.height}:r=30:d=0.1`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-an', 'diagnostic-basic.webm']),
      await run('B-png-sequence-vp9', ['-framerate', '30', '-start_number', '1', '-i', 'diagnostic-B-png-%d.png', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-an', 'diagnostic-png.webm'], 'B'),
      await run('C-png-sequence-vp9-alpha', ['-framerate', '30', '-start_number', '1', '-i', 'diagnostic-C-png-%d.png', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-an', 'diagnostic-alpha.webm'], 'C', alphaFrames),
    ];
    return results;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    video.currentTime = previousTime;
  }
}

function getUploadContentType(source) {
  const extension = source?.name?.toLowerCase().split('.').pop();
  const byExtension = {
    webm: 'video/webm',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    mkv: 'video/x-matroska',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  const inferred = byExtension[extension] || '';
  // Some browsers report an empty MIME or application/octet-stream for valid
  // WebM files. Prefer the extension for formats accepted by the upload API.
  return inferred || (source?.type && source.type !== 'application/octet-stream' ? source.type : 'application/octet-stream');
}

async function readVideoExportMetadata(video) {
  if (!video || video.readyState < 1) throw new Error('Video metadata is still loading. Wait a moment and try again.');
  const width = Number(video.videoWidth);
  const height = Number(video.videoHeight);
  const duration = Number(video.duration);
  if (!width || !height || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not read the video dimensions or duration. Reload the video and try again.');
  }

  let fps = null;
  let stream = null;
  try {
    if (typeof video.captureStream === 'function') {
      stream = video.captureStream();
      const track = stream.getVideoTracks?.()[0];
      const measured = Number(track?.getSettings?.().frameRate);
      if (Number.isFinite(measured) && measured > 0) fps = measured;
    }
  } catch {
    // Some mobile browsers expose captureStream but not frameRate settings.
  } finally {
    stream?.getTracks?.().forEach((track) => track.stop());
  }

  return { width, height, duration, fps };
}

async function validateVideoExportPreflight(video, settings, { enforceLimits = true } = {}) {
  const metadata = await readVideoExportMetadata(video);
  if (!enforceLimits) return { ok: true, metadata, warning: '' };
  if (metadata.width > MAX_SOURCE_WIDTH || metadata.height > MAX_SOURCE_HEIGHT) {
    return { ok: false, upgradeRequired: true, metadata, message: `This video is ${metadata.width}×${metadata.height}. Free exports support up to 720p. Upgrade to a paid plan to export higher-resolution video.` };
  }
  if (metadata.fps !== null && metadata.fps > MAX_SOURCE_FPS_TOLERANCE) {
    return { ok: false, metadata, message: `This video is ${metadata.fps.toFixed(2)} FPS. Export supports source video up to ${MAX_SOURCE_FPS} FPS.` };
  }
  const extreme = ['edge', 'spill'].filter((key) => Number(settings?.[key]) >= EXTREME_KEY_THRESHOLD);
  if (extreme.length) {
    const labels = extreme.map((key) => key === 'edge' ? 'Edge' : 'Spill Removal').join(' and ');
    return { ok: false, metadata, message: `${labels} is set extremely high. Lower it below ${EXTREME_KEY_THRESHOLD}% to avoid flickering, missing edges, or transparent areas being removed.` };
  }
  const high = ['edge', 'spill'].filter((key) => Number(settings?.[key]) >= HIGH_KEY_THRESHOLD);
  const warnings = [];
  if (high.length) {
    const labels = high.map((key) => key === 'edge' ? 'Edge' : 'Spill Removal').join(' and ');
    warnings.push(`${labels} is high and may over-process subject edges or green spill.`);
  }
  if (metadata.fps === null) warnings.push('FPS could not be read in this browser; the server will validate it before encoding.');
  return { ok: true, metadata, warning: warnings.join(' ') };
}

async function exportMp4ThroughServer(file, video, target, settings, background, resolution, onProgress, foregroundJobId = '', foregroundMode = '', preUploadedForegroundKey = '') {
  const token = localStorage.getItem('removegreen_token');
  if (!token) throw new Error('Sign in with Google before exporting MP4.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const upload = async (source, purpose) => {
    const contentType = getUploadContentType(source);
    const response = await fetch('/api/uploads/create', { method: 'POST', headers, body: JSON.stringify({ purpose, contentType, byteSize: source.size, fileName: source.name }) });
    const body = await response.json();
    if (!response.ok || !body.data?.uploadUrl) throw new Error(body.error?.message || 'Could not prepare the MP4 upload.');
    const put = await fetch(body.data.uploadUrl, { method: 'PUT', headers: body.data.headers, body: source });
    if (!put.ok) throw new Error('MP4 source upload failed.');
    return body.data.key;
  };
  const hasTransparentForeground = foregroundMode === 'transparent-webm' || Boolean(foregroundJobId) || Boolean(preUploadedForegroundKey);
  onProgress(hasTransparentForeground ? 'Preparing AI-enhanced WebM foreground…' : 'Uploading source video…');
  const sourceFile = file;
  // Always upload the original source separately. The compositor needs it as a
  // real fallback when the AI WebM fails alpha validation.
  const inputKey = await upload(sourceFile, 'ai_input');
  const foregroundKey = preUploadedForegroundKey || undefined;
  let backgroundKey = null;
  if (background.mode === 'image' || background.mode === 'video') {
    if (!background.file) throw new Error('Choose a background file before exporting MP4.');
    onProgress('Uploading background…');
    backgroundKey = await upload(background.file, background.mode === 'image' ? 'background_image' : 'background_video');
  }
  onProgress('Starting MP4 encoding…');
  const createResponse = await fetch('/api/exports/mp4', { method: 'POST', headers, body: JSON.stringify({ inputKey, foregroundKey, foregroundJobId: foregroundJobId || undefined, durationSeconds: Number(video.duration || 0), target, settings: { ...getEngineSettings(settings), resolution, foregroundMode: hasTransparentForeground ? 'transparent-webm' : 'chroma-key' }, background: { mode: background.mode, color: background.solidColor, key: backgroundKey, fit: background.fit } }) });
  const created = await createResponse.json();
  if (!createResponse.ok || !created.data?.exportId) throw new Error(created.error?.message || 'Could not start MP4 export.');
  const exportId = created.data.exportId;
  for (let attempt = 0; attempt < 240; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    let statusResponse;
    let statusFetchError;
    for (let retry = 0; retry < 3; retry += 1) {
      try {
        statusResponse = await fetch(`/api/exports/mp4/${exportId}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        statusFetchError = undefined;
        break;
      } catch (error) {
        statusFetchError = error;
        if (retry < 2) await new Promise((resolve) => setTimeout(resolve, 1200 * (retry + 1)));
      }
    }
    if (!statusResponse) throw new Error(`Could not reach the MP4 export status endpoint: ${statusFetchError instanceof Error ? statusFetchError.message : 'network request failed'}`);
    const status = await statusResponse.json();
    if (!statusResponse.ok) throw new Error(status.error?.message || 'Could not read MP4 export status.');
      if (status.data?.status === 'failed') throw formatExportStatusError('MP4 server generation', status.data.status, status.data.error_message || 'the encoder reported a failure');
    if (status.data?.status === 'completed' && status.data.downloadUrl) {
      await downloadExportArtifact(status.data.downloadUrl, `${formatExportName(file.name, 'background')}.mp4`, 'video/mp4', 'MP4 download');
      onProgress('MP4 export complete');
      return;
    }
    const exportStatus = status.data?.status || 'queued';
    onProgress(exportStatus === 'queued'
      ? 'Queued — the server encoder is temporarily reserved. It will start automatically when available.'
      : `Encoding MP4… ${exportStatus}`);
  }
  throw new Error('MP4 export timed out. You can retry from the export menu.');
}

function savePendingExportIntent(intent) {
  try {
    const value = JSON.stringify({ ...intent, path: window.location.pathname + window.location.search, savedAt: Date.now() });
    sessionStorage.setItem('removegreen_pending_export', value);
    localStorage.setItem('removegreen_pending_export', value);
  } catch { /* best effort */ }
}

function clearPendingExportIntent() {
  try { sessionStorage.removeItem('removegreen_pending_export'); } catch { /* best effort */ }
  try { localStorage.removeItem('removegreen_pending_export'); } catch { /* best effort */ }
}

async function getAuthenticatedExportToken() {
  const existing = localStorage.getItem('removegreen_token');
  if (existing) return existing;
  try {
    const response = await fetch('/api/auth/session-token', { credentials: 'include', cache: 'no-store' });
    const body = await response.json();
    if (response.ok && body.data?.token) {
      localStorage.setItem('removegreen_token', body.data.token);
      return body.data.token;
    }
  } catch { /* fall through to the sign-in prompt */ }
  return null;
}

async function getFreeExportToken() {
  const existing = localStorage.getItem('removegreen_token') || localStorage.getItem('removegreen_guest_token');
  if (existing) return existing;
  const response = await fetch('/api/auth/guest', { method: 'POST', credentials: 'include' });
  const body = await response.json();
  if (!response.ok || !body.data?.token) throw new Error(body.error?.message || 'Could not start the free export session.');
  localStorage.setItem('removegreen_guest_token', body.data.token);
  return body.data.token;
}

async function exportWebmThroughServer(file, video, target, settings, resolution, onProgress, onQueued) {
  const token = await getFreeExportToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const response = await fetch('/api/uploads/create', { method: 'POST', headers, body: JSON.stringify({ purpose: 'ai_input', contentType: getUploadContentType(file), byteSize: file.size, fileName: file.name }) });
  const upload = await response.json();
  if (!response.ok || !upload.data?.uploadUrl) throw new Error(upload.error?.message || 'Could not prepare the WebM source upload.');
  onProgress('Uploading source video…');
  const put = await fetch(upload.data.uploadUrl, { method: 'PUT', headers: upload.data.headers, body: file });
  if (!put.ok) throw new Error('WebM source upload failed.');
  const keyColor = `#${[target.r, target.g, target.b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
  onProgress('Starting transparent WebM encoding…');
  const createResponse = await fetch('/api/exports/webm', { method: 'POST', headers, body: JSON.stringify({ inputKey: upload.data.key, durationSeconds: video.duration, idempotencyKey: `webm_export:${crypto.randomUUID()}`, target, settings: { ...getEngineSettings(settings), resolution, keyColor } }) });
  const created = await createResponse.json();
  if (!createResponse.ok || !created.data?.exportId) throw new Error(created.error?.message || 'Could not start transparent WebM export.');
  const exportId = created.data.exportId;
  const upsellTimer = window.setTimeout(() => onQueued?.({ inputKey: upload.data.key, freeExportId: exportId, durationSeconds: Number(video.duration || 0), resolution }), 10_000);
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const statusResponse = await fetch(`/api/exports/webm/${exportId}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const status = await statusResponse.json();
      if (!statusResponse.ok) throw new Error(status.error?.message || 'Could not read transparent WebM export status.');
      if (status.data?.status === 'failed') throw formatExportStatusError('WebM server generation', status.data.status, status.data.error_message || 'the encoder reported a failure');
      if (status.data?.status === 'completed' && status.data.downloadUrl) {
        await downloadExportArtifact(status.data.downloadUrl, `${formatExportName(file.name, 'transparent')}.webm`, 'video/webm', 'Transparent WebM download');
        onProgress('Transparent WebM export complete'); return;
      }
      onProgress(status.data?.status === 'queued' ? 'Queued — the transparent encoder will start automatically.' : `Encoding transparent WebM… ${status.data?.status || 'processing'}`);
    }
    throw new Error('Transparent WebM export timed out. You can retry from the export menu.');
  } finally { window.clearTimeout(upsellTimer); }
}

async function exportExpressWebmThroughServer(context, onProgress) {
  const token = localStorage.getItem('removegreen_token');
  if (!token) throw new Error('Sign in with Google before using Express Export.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  let inputKey = context.inputKey;
  if (!inputKey && context.file) {
    const uploadResponse = await fetch('/api/uploads/create', { method: 'POST', headers, body: JSON.stringify({ purpose: 'ai_input', contentType: getUploadContentType(context.file), byteSize: context.file.size, fileName: context.file.name }) });
    const upload = await uploadResponse.json();
    if (!uploadResponse.ok || !upload.data?.uploadUrl) throw new Error(upload.error?.message || 'Could not prepare the Express source upload.');
    onProgress('Uploading source video for Express Export…');
    const put = await fetch(upload.data.uploadUrl, { method: 'PUT', headers: upload.data.headers, body: context.file });
    if (!put.ok) throw new Error('Express source upload failed.');
    inputKey = upload.data.key;
  }
  const requestContext = { inputKey, durationSeconds: context.durationSeconds, resolution: context.resolution, freeExportId: context.freeExportId };
  const createResponse = await fetch('/api/exports/express-webm', { method: 'POST', headers, body: JSON.stringify({ ...requestContext, idempotencyKey: `express_webm:${inputKey}:${context.durationSeconds}:${context.resolution}` }) });
  const created = await createResponse.json();
  if (!createResponse.ok) throw new Error(created.error?.message || 'Could not start Express Export.');
  if (created.data?.status === 'completed' && created.data.downloadUrl) {
    await downloadExportArtifact(created.data.downloadUrl, 'removegreen-express.webm', 'video/webm', 'Express WebM download'); onProgress('Express Export complete'); return;
  }
  const jobId = created.data?.jobId;
  if (!jobId) throw new Error('Express Export did not return a job ID.');
  for (let attempt = 0; attempt < 1200; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const statusResponse = await fetch(`/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const status = await statusResponse.json();
    if (!statusResponse.ok) throw new Error(status.error?.message || 'Could not read Express Export status.');
    if (status.data?.status === 'failed') throw formatExportStatusError('Express server generation', status.data.status, status.data.error_message || 'the encoder reported a failure');
    if (status.data?.status === 'completed' && status.data.downloadUrl) {
      await downloadExportArtifact(status.data.downloadUrl, 'removegreen-express.webm', 'video/webm', 'Express WebM download'); onProgress('Express Export complete'); return;
    }
    onProgress(status.data?.status === 'queued' ? 'Express Export queued…' : `Express Export processing… ${status.data?.status || 'starting'}`);
  }
  throw new Error('Express Export timed out. Your free export can still finish in the background.');
}

async function fetchAiRequest(url, init, stage) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 45_000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    const detail = error instanceof DOMException && error.name === 'AbortError'
      ? ' timed out after 45 seconds'
      : error instanceof Error && error.message ? `: ${error.message}` : '';
    throw new Error(`${stage} failed due to a network or CORS error${detail}`);
  } finally {
    window.clearTimeout(timer);
  }
}

function uploadToSignedUrl(url, headers, file, onProgress, stage) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const timeoutMs = Math.max(15 * 60 * 1000, Math.ceil(file.size / (64 * 1024)) * 1000);
    let settled = false;
    const finish = (callback, value) => { if (settled) return; settled = true; callback(value); };
    xhr.open('PUT', url, true);
    xhr.timeout = timeoutMs;
    Object.entries(headers || {}).forEach(([name, value]) => xhr.setRequestHeader(name, String(value)));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(`${stage}… ${Math.round((event.loaded / event.total) * 100)}%`);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) finish(resolve);
      else finish(reject, new Error(`${stage} failed with HTTP ${xhr.status}.`));
    };
    xhr.onerror = () => finish(reject, new Error(`${stage} failed due to a network or CORS error.`));
    xhr.ontimeout = () => finish(reject, new Error(`${stage} timed out while uploading. Check your connection and retry.`));
    xhr.onabort = () => finish(reject, new Error(`${stage} was interrupted. Please retry.`));
    xhr.send(file);
  });
}

async function enhanceWithAiThroughServer(file, video, onProgress) {
  const token = localStorage.getItem('removegreen_token');
  if (!token) throw new Error('Sign in with Google before using AI Enhance.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  onProgress('Preparing AI upload…');
  const uploadResponse = await fetchAiRequest('/api/uploads/create', { method: 'POST', headers, body: JSON.stringify({ purpose: 'ai_input', contentType: file.type || 'video/mp4', byteSize: file.size, fileName: file.name }) }, 'Preparing AI upload');
  const upload = await uploadResponse.json();
  if (!uploadResponse.ok || !upload.data?.uploadUrl) throw new Error(upload.error?.message || 'Could not prepare the AI upload.');
  onProgress('Uploading source video…');
  try {
    await uploadToSignedUrl(upload.data.uploadUrl, upload.data.headers, file, onProgress, 'Uploading source video');
  } catch (directUploadError) {
    onProgress('Retrying upload through the secure connection…');
    await uploadToSignedUrl('/api/uploads/direct', {
      Authorization: `Bearer ${token}`,
      'Content-Type': file.type || 'video/mp4',
      'X-Upload-Key': upload.data.key,
    }, file, onProgress, 'Uploading source video');
  }
  onProgress('Starting AI edge cleanup…');
  const createResponse = await fetchAiRequest('/api/ai/enhance', { method: 'POST', headers, body: JSON.stringify({ inputKey: upload.data.key, durationSeconds: video.duration, idempotencyKey: `ai_enhance:${upload.data.key}:${Math.round(video.duration * 100)}` }) }, 'Starting AI edge cleanup');
  const created = await createResponse.json();
  if (!createResponse.ok || !created.data?.jobId) throw new Error(created.error?.message || 'Could not start AI Enhance.');
  const jobId = created.data.jobId;
  for (let attempt = 0; attempt < 1200; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const statusResponse = await fetchAiRequest(`/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${token}` } }, 'Reading AI job status');
    const status = await statusResponse.json();
    if (!statusResponse.ok) throw new Error(status.error?.message || 'Could not read AI job status.');
    const job = status.data || {};
    if (job.status === 'failed') throw new Error(job.error_message || 'AI Enhance failed.');
    if (job.status === 'completed' && job.downloadUrl) return { jobId, downloadUrl: job.downloadUrl };
    onProgress(job.status === 'queued' ? 'AI job queued…' : job.status === 'processing' ? 'AI is refining edges…' : `AI processing… ${job.status || 'starting'}`);
  }
  throw new Error('AI Enhance timed out. The job remains visible in your account history.');
}

function PlanCheckoutButton({ plan, source = 'pricing', className = 'primary-button', children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = async (event) => {
    event.preventDefault();
    if (busy) return;
    const planKey = plan.name.toLowerCase();
    if (!['starter', 'creator', 'pro'].includes(planKey)) { window.location.assign(plan.href); return; }
    const token = localStorage.getItem('removegreen_token');
    if (!token) { window.location.assign(plan.href); return; }
    setBusy(true); setError(''); trackEvent('checkout_started', { plan: planKey, source });
    try {
      const response = await fetch('/api/paypal/subscription/create', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ plan: planKey }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.data?.approvalUrl) throw new Error(body.error?.message || 'Unable to create subscription.');
      trackEvent('checkout_created', { plan: plan.name.toLowerCase(), source });
      window.location.assign(body.data.approvalUrl);
    } catch (checkoutError) {
      trackEvent('checkout_failed', { plan: plan.name.toLowerCase(), source, reason: checkoutError instanceof Error ? checkoutError.message : 'provider_response' });
      setError(checkoutError instanceof Error ? checkoutError.message : 'Unable to create subscription.');
      setBusy(false);
    }
  };
  return <span className="plan-checkout-action"><a className={className} href={plan.href} aria-busy={busy} onClick={start}>{busy ? 'Opening PayPal…' : children}</a>{error && <small className="notice" role="alert">{error}</small>}</span>;
}

function SubscriptionPlanCards({ requiredCredits, onClose, upgradeReason = '' }) {
  return <div className="subscription-plan-dialog" role="dialog" aria-modal="true" aria-labelledby="subscription-plan-title">
    <span className="eyebrow">{upgradeReason ? 'UPGRADE FOR HIGHER QUALITY' : 'CREDITS REQUIRED'}</span>
    <h3 id="subscription-plan-title">{upgradeReason ? 'Continue with a paid export' : 'Choose a plan to continue'}</h3>
    <p>{upgradeReason || <>This operation needs <strong>{requiredCredits} Credits</strong>. Your available balance is not enough to start it.</>}</p>
    <div className="subscription-plan-grid">{SUBSCRIPTION_PLANS.map((plan) => <PlanCheckoutButton key={plan.name} plan={plan} source="credit_gate" className={`subscription-plan-card ${plan.recommended ? 'recommended' : ''}`}><>{plan.recommended && <span className="subscription-plan-badge">Recommended</span>}<strong>{plan.name}</strong><b>{plan.price}</b><span>{plan.credits}</span><em>Choose plan →</em></></PlanCheckoutButton>)}</div>
    <button className="dialog-close cancel-button subscription-dismiss" type="button" onClick={onClose}>Not now</button>
  </div>;
}

function Editor({ file, onReset, onReplaceFile, editorMode = 'remover' }) {
  const [activeEditorMode, setActiveEditorMode] = useState(editorMode);
  const isBackgroundEditor = activeEditorMode === 'background';
  const videoRef = useRef(null); const canvasRef = useRef(null); const bgInput = useRef(null); const replaceInputRef = useRef(null); const bgMediaRef = useRef(null); const aiForegroundVideoRef = useRef(null); const aiBackgroundVideoRef = useRef(null); const compareStageRef = useRef(null); const compareDraggingRef = useRef(false); const comparePositionRef = useRef(50); const previousAlphaRef = useRef(null); const pendingResumeRef = useRef(false); const exportLockRef = useRef(false); const expressExportLockRef = useRef(false); const expressActiveRef = useRef(false); const lastExportRequestRef = useRef({});
  const draft = readEditorDraft();
  const draftIsSameEditor = draft.editorMode === editorMode;
  const defaultMode = isBackgroundEditor ? 'solid' : 'transparent';
  const [settings, setSettings] = useState(() => ({ ...initialSettings, ...(draft.settings || {}) })); const [target, setTarget] = useState(() => draft.target || { r: 34, g: 197, b: 94 });
  const [videoAspect, setVideoAspect] = useState(16 / 9); const [aiPreviewBackground, setAiPreviewBackground] = useState(isBackgroundEditor ? 'white' : 'checker');
  const [aiDownloadUrl, setAiDownloadUrl] = useState(''); const [aiDownloadBusy, setAiDownloadBusy] = useState(false);
  const [mode, setMode] = useState(() => draftIsSameEditor ? (draft.mode || defaultMode) : defaultMode); const [previewBackground, setPreviewBackground] = useState(() => draftIsSameEditor ? (draft.previewBackground || (isBackgroundEditor ? 'white' : 'checker')) : (isBackgroundEditor ? 'white' : 'checker')); const [view, setView] = useState('removed'); const [backgroundPreviewReady, setBackgroundPreviewReady] = useState(!isBackgroundEditor); const [backgroundPreviewProgress, setBackgroundPreviewProgress] = useState(0); const [playing, setPlaying] = useState(false); const [currentTime, setCurrentTime] = useState(0); const [duration, setDuration] = useState(0); const [backgroundForegroundFile, setBackgroundForegroundFile] = useState(null); const [backgroundForegroundUploadKey, setBackgroundForegroundUploadKey] = useState(''); const [backgroundPreviewBusy, setBackgroundPreviewBusy] = useState(false); const [comparePosition, setComparePosition] = useState(50); const [bg, setBg] = useState(null); const [bgFile, setBgFile] = useState(null); const [bgType, setBgType] = useState(null); const [bgVersion, setBgVersion] = useState(0); const [solidColor, setSolidColor] = useState(() => draftIsSameEditor ? (draft.solidColor || (isBackgroundEditor ? '#FFFFFF' : '#17201a')) : (isBackgroundEditor ? '#FFFFFF' : '#17201a')); const [fit, setFit] = useState('cover'); const [notice, setNotice] = useState('Green detected automatically'); const [aiNotice, setAiNotice] = useState(''); const [aiConfirmOpen, setAiConfirmOpen] = useState(false); const [aiBusy, setAiBusy] = useState(false); const [aiProgress, setAiProgress] = useState('Preparing AI Enhance…'); const [aiResultUrl, setAiResultUrl] = useState(''); const [aiResultJobId, setAiResultJobId] = useState(''); const [aiForegroundFile, setAiForegroundFile] = useState(null); const [aiPreviewUrl, setAiPreviewUrl] = useState(''); const [exportOpen, setExportOpen] = useState(false); const [upgradeReason, setUpgradeReason] = useState(''); const [exportConfirmOpen, setExportConfirmOpen] = useState(false); const [subscriptionPlansOpen, setSubscriptionPlansOpen] = useState(false); const [exportCredits, setExportCredits] = useState(0); const [exportBalance, setExportBalance] = useState(0); const [exportCreditsLoading, setExportCreditsLoading] = useState(false); const [signInPromptOpen, setSignInPromptOpen] = useState(false); const [signInBusy, setSignInBusy] = useState(false); const [resumeExportConfirmOpen, setResumeExportConfirmOpen] = useState(false); const [exportFormat, setExportFormat] = useState(isBackgroundEditor ? 'mp4' : 'webm'); const [exportResolution, setExportResolution] = useState(CLOUD_EXPORT_RESOLUTION); const [exportSpeed, setExportSpeed] = useState('standard'); const [refineOpen, setRefineOpen] = useState(false); const [exportBusy, setExportBusy] = useState(false); const [exportProgress, setExportProgress] = useState('Preparing export…'); const [exportError, setExportError] = useState(''); const [exportErrorKind, setExportErrorKind] = useState('Export failed'); const [exportComplete, setExportComplete] = useState(false); const [exportProgressDismissed, setExportProgressDismissed] = useState(false); const [expressUpsell, setExpressUpsell] = useState(null); const [expressConfirmOpen, setExpressConfirmOpen] = useState(false); const [expressCredits, setExpressCredits] = useState(0);
  const resultFeedbackReady = duration > 0 && (!isBackgroundEditor || backgroundPreviewReady);
  const showAiResult = Boolean(aiResultUrl) && (!isBackgroundEditor || Boolean(backgroundForegroundUploadKey));
  const waitingForAiBackgroundUpload = isBackgroundEditor && Boolean(aiResultUrl) && !backgroundForegroundUploadKey;
  const debugMask = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debugMask') === '1';
  const views = debugMask ? ['original', 'removed', 'compare', 'mask'] : ['original', 'removed', 'compare'];
  useEffect(() => { previousAlphaRef.current = null; }, [file, target, settings]);
  useEffect(() => { setAiResultUrl(''); setAiResultJobId(''); setAiForegroundFile(null); setAiPreviewUrl(''); setAiDownloadUrl(''); }, [file]);
  useEffect(() => { saveEditorDraft({ editorMode: activeEditorMode, settings, target, mode, previewBackground, solidColor }); }, [activeEditorMode, settings, target, mode, previewBackground, solidColor]);
  useEffect(() => { setBackgroundForegroundFile(null); setBackgroundForegroundUploadKey(''); }, [target, settings]);
  useEffect(() => {
    if (activeEditorMode !== 'background' || !aiForegroundFile) return;
    setBackgroundForegroundFile(aiForegroundFile);
    setBackgroundPreviewReady(true);
    setBackgroundPreviewBusy(false);
    setNotice('AI-enhanced WebM is ready as the foreground for background replacement');
  }, [activeEditorMode, aiForegroundFile]);
  useEffect(() => {
    if (activeEditorMode !== 'background' || !backgroundForegroundFile || backgroundForegroundUploadKey || backgroundPreviewBusy) return undefined;
    const token = localStorage.getItem('removegreen_token');
    if (!token) return undefined;
    let cancelled = false;
    setBackgroundPreviewBusy(true);
    setNotice('Uploading AI-enhanced WebM foreground…');
    (async () => {
      const response = await fetch('/api/uploads/create', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'ai_input', contentType: 'video/webm', byteSize: backgroundForegroundFile.size, fileName: backgroundForegroundFile.name }) });
      const body = await response.json();
      if (!response.ok || !body.data?.uploadUrl) throw new Error(body.error?.message || 'Could not prepare the AI WebM upload.');
      setBackgroundPreviewProgress(50);
      const uploadController = new AbortController();
      const uploadTimeout = window.setTimeout(() => uploadController.abort(), 120000);
      let put;
      try {
        put = await fetch(body.data.uploadUrl, { method: 'PUT', headers: body.data.headers, body: backgroundForegroundFile, signal: uploadController.signal });
      } finally {
        window.clearTimeout(uploadTimeout);
      }
      if (!put.ok) throw new Error(`AI WebM upload failed with HTTP ${put.status}.`);
      setBackgroundPreviewProgress(100);
      if (cancelled) return;
      setBackgroundForegroundUploadKey(body.data.key);
      setBackgroundPreviewReady(true);
      setNotice('AI-enhanced WebM uploaded as the foreground for background replacement');
    })().catch((error) => { if (!cancelled) setNotice(error instanceof Error ? error.message : 'AI WebM upload failed.'); }).finally(() => { if (!cancelled) setBackgroundPreviewBusy(false); });
    return () => { cancelled = true; };
  }, [activeEditorMode, backgroundForegroundFile, backgroundForegroundUploadKey]);
  useEffect(() => {
    if (!aiResultUrl) { setAiPreviewUrl(''); setAiDownloadUrl(''); return undefined; }
    let cancelled = false;
    let objectUrl = '';
    // Keep native playback on the signed media URL. Some browsers are less reliable
    // when VP9 + Alpha WebM is first converted to a Blob URL for playback.
    setAiPreviewUrl(aiResultUrl);
    setAiDownloadUrl(aiResultUrl);
    fetch(aiResultUrl, { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new ExportError('AI preview', `the result endpoint returned HTTP ${response.status}`, 'PREVIEW_HTTP_FAILED');
      return validateExportArtifact(await response.blob(), 'video/webm', 'AI preview');
    }).then((blob) => {
      if (!blob.size) throw new Error('AI result download was empty.');
      if (cancelled) return;
      const downloadedFile = new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-ai-enhanced.webm`, { type: 'video/webm' });
      // Keep a dedicated foreground File for the Change Background workflow.
      // Do not rely on the signed result URL or the AI job id after switching
      // editor modes: the background exporter must receive the actual WebM
      // bytes that were downloaded in this browser.
      setAiForegroundFile(downloadedFile);
      setBackgroundForegroundFile(downloadedFile);
      objectUrl = URL.createObjectURL(blob);
      // Preview, download, and the Change Background upload all use the same bytes.
      setAiPreviewUrl(objectUrl);
      setAiDownloadUrl(objectUrl);
      setAiNotice('AI Enhance complete. WebM downloaded and ready for Change Background.');
    }).catch((error) => {
      if (!cancelled) {
        setAiForegroundFile(null);
        setAiNotice(error instanceof Error ? error.message : 'AI result download failed. Download the AI result again before changing the background.');
        setAiDownloadUrl(aiResultUrl);
      }
    });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [aiResultUrl]);
  useEffect(() => { setExportFormat(isBackgroundEditor ? 'mp4' : (mode === 'transparent' ? 'webm' : 'mp4')); }, [isBackgroundEditor, mode]);
  useEffect(() => {
    const enabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('diagnoseWebm') === '1';
    if (!enabled) return undefined;
    window.__removegreenWebmDiagnostics = () => runTransparentWebmDiagnostics(videoRef.current);
    return () => { delete window.__removegreenWebmDiagnostics; };
  }, [file]);
  useEffect(() => { const video = videoRef.current; if (!video) return; const url = URL.createObjectURL(file); video.src = url; video.load(); setCurrentTime(0); setDuration(0); setVideoAspect(16 / 9); return () => { video.pause(); URL.revokeObjectURL(url); }; }, [file]);
  const process = () => { const video = videoRef.current, canvas = canvasRef.current; if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return; const displayBackground = (!isBackgroundEditor && mode === 'transparent' && previewBackground !== 'checker') ? { mode: 'solid', solidColor: previewBackground } : { mode, solidColor, media: bgMediaRef.current, fit }; const frame = renderChromaFrame(video, canvas, target, settings, view, comparePositionRef.current, previousAlphaRef, displayBackground); if (frame && target.g === 197 && target.r === 34) setTarget(detectGreen(frame.original)); };
  const processRef = useRef(process);
  processRef.current = process;
  useEffect(() => {
    if (!bg || (bgType !== 'image' && bgType !== 'video')) { bgMediaRef.current = null; process(); return undefined; }
    const media = bgType === 'video' ? document.createElement('video') : new Image();
    media.muted = true;
    media.playsInline = true;
    if (bgType === 'video') {
      media.loop = true;
      media.preload = 'auto';
      media.addEventListener('loadedmetadata', () => {
        if (media !== bgMediaRef.current) return;
        media.currentTime = videoRef.current?.currentTime || 0;
        setBgVersion((v) => v + 1);
      });
      media.addEventListener('loadeddata', () => {
        if (media !== bgMediaRef.current) return;
        setBgVersion((v) => v + 1);
        if (playing) media.play().catch(() => {});
        requestAnimationFrame(() => processRef.current());
      });
      media.addEventListener('canplay', () => {
        if (media !== bgMediaRef.current) return;
        setBgVersion((v) => v + 1);
        requestAnimationFrame(() => processRef.current());
      });
      media.addEventListener('error', () => {
        if (media === bgMediaRef.current) setNotice('The background video could not be decoded. Choose an MP4 or WebM file.');
      });
    } else {
      media.onload = () => {
        if (media !== bgMediaRef.current) return;
        setBgVersion((v) => v + 1);
        requestAnimationFrame(() => processRef.current());
      };
    }
    media.src = bg;
    bgMediaRef.current = media;
    if (bgType === 'video') media.load();
    return () => {
      media.pause?.();
      media.removeAttribute?.('src');
      media.load?.();
      media.onload = null;
      media.onloadeddata = null;
    };
  }, [bg, bgType]);
  const renderDecodedFrame = () => { const video = videoRef.current; if (!video || video.readyState < 2) return; processRef.current(); const draw = () => processRef.current(); if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(draw); else requestAnimationFrame(draw); };
  useEffect(() => { const video = videoRef.current; if (!video) return; const listener = () => { setDuration(Number.isFinite(video.duration) ? video.duration : 0); setCurrentTime(video.currentTime || 0); renderDecodedFrame(); }; const timeListener = () => setCurrentTime(video.currentTime || 0); const endedListener = () => setPlaying(false); video.addEventListener('loadeddata', listener); video.addEventListener('canplay', listener); video.addEventListener('timeupdate', timeListener); video.addEventListener('ended', endedListener); if (video.readyState >= 2) listener(); return () => { video.removeEventListener('loadeddata', listener); video.removeEventListener('canplay', listener); video.removeEventListener('timeupdate', timeListener); video.removeEventListener('ended', endedListener); }; }, [file, target, settings, view]);
  useEffect(() => { const video = videoRef.current; if (!video) return; let frameId = 0; const tick = () => { const bgVideo = bgMediaRef.current?.tagName === 'VIDEO' ? bgMediaRef.current : null; if (bgVideo && Math.abs((bgVideo.currentTime || 0) - (video.currentTime || 0)) > 0.08) bgVideo.currentTime = video.currentTime || 0; processRef.current(); if (!video.paused) frameId = requestAnimationFrame(tick); }; if (playing) { video.play().catch(() => {}); const bgVideo = bgMediaRef.current?.tagName === 'VIDEO' ? bgMediaRef.current : null; if (bgVideo) { bgVideo.currentTime = video.currentTime || 0; bgVideo.play().catch(() => {}); } frameId = requestAnimationFrame(tick); } else { video.pause(); const bgVideo = bgMediaRef.current?.tagName === 'VIDEO' ? bgMediaRef.current : null; bgVideo?.pause(); } return () => cancelAnimationFrame(frameId); }, [playing]);
  useEffect(() => { const foreground = aiForegroundVideoRef.current; const backgroundVideo = aiBackgroundVideoRef.current; if (!foreground || !backgroundVideo || mode !== 'video' || !bg) return undefined; const sync = () => { if (Number.isFinite(backgroundVideo.duration) && backgroundVideo.duration > 0) backgroundVideo.currentTime = (foreground.currentTime || 0) % backgroundVideo.duration; }; const play = () => { sync(); backgroundVideo.play().catch(() => {}); }; const pause = () => backgroundVideo.pause(); foreground.addEventListener('play', play); foreground.addEventListener('pause', pause); foreground.addEventListener('seeking', sync); foreground.addEventListener('timeupdate', sync); if (!foreground.paused) play(); else pause(); return () => { foreground.removeEventListener('play', play); foreground.removeEventListener('pause', pause); foreground.removeEventListener('seeking', sync); foreground.removeEventListener('timeupdate', sync); backgroundVideo.pause(); }; }, [aiResultUrl, bg, mode]);
  useEffect(() => {
    let frameId = 0;
    let attempts = 0;
    const repaintWhenReady = () => {
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth) {
        processRef.current();
        if (isBackgroundEditor) setBackgroundPreviewReady(true);
        return;
      }
      if (attempts++ < 90) frameId = requestAnimationFrame(repaintWhenReady);
    };
    frameId = requestAnimationFrame(repaintWhenReady);
    return () => cancelAnimationFrame(frameId);
  }, [activeEditorMode, backgroundPreviewBusy, comparePosition, view, mode, previewBackground, solidColor, fit, bgVersion]);
  useEffect(() => {
    if (!isBackgroundEditor || aiResultUrl) {
      setBackgroundPreviewReady(true);
      return undefined;
    }
    setBackgroundPreviewReady(false);
    let frameId = 0;
    let attempts = 0;
    const revealWhenPainted = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!backgroundPreviewBusy && video?.readyState >= 2 && video.videoWidth && canvas?.width && canvas?.height) {
        setBackgroundPreviewReady(true);
        return;
      }
      if (attempts++ < 180) frameId = requestAnimationFrame(revealWhenPainted);
    };
    frameId = requestAnimationFrame(revealWhenPainted);
    return () => cancelAnimationFrame(frameId);
  }, [isBackgroundEditor, backgroundPreviewBusy, bgVersion, aiResultUrl]);
  const seek = (value) => { const video = videoRef.current; const nextTime = Number(value); if (!video || !Number.isFinite(nextTime)) return; video.currentTime = nextTime; const bgVideo = bgMediaRef.current?.tagName === 'VIDEO' ? bgMediaRef.current : null; if (bgVideo) bgVideo.currentTime = bgVideo.duration ? nextTime % bgVideo.duration : nextTime; setCurrentTime(nextTime); renderDecodedFrame(); };
  const update = (key, value) => {
    const nextValue = Number(value);
    setSettings((s) => ({ ...s, [key]: nextValue }));
    if ((key === 'edge' || key === 'spill') && nextValue >= EXTREME_KEY_THRESHOLD) {
      setNotice(`${key === 'edge' ? 'Edge' : 'Spill Removal'} is extremely high. Lower it below ${EXTREME_KEY_THRESHOLD}% before exporting.`);
    } else if ((key === 'edge' || key === 'spill') && nextValue >= HIGH_KEY_THRESHOLD) {
      setNotice(`${key === 'edge' ? 'Edge' : 'Spill Removal'} is high and may over-process subject edges or green spill.`);
    }
  };
  const pick = (e) => { const canvas = canvasRef.current, rect = canvas.getBoundingClientRect(); const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((e.clientX - rect.left) * canvas.width / rect.width))); const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((e.clientY - rect.top) * canvas.height / rect.height))); const p = canvas.getContext('2d').getImageData(x, y, 1, 1).data; setTarget({ r: p[0], g: p[1], b: p[2] }); setNotice('Color picked from preview'); };
  const updateComparePosition = (event) => { if (!compareDraggingRef.current) return; const stage = compareStageRef.current; if (!stage) return; const rect = stage.getBoundingClientRect(); const next = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)); comparePositionRef.current = next; setComparePosition(next); };
  const startCompareDrag = (event) => { if (view !== 'compare') return; event.preventDefault(); compareDraggingRef.current = true; event.currentTarget.setPointerCapture?.(event.pointerId); updateComparePosition(event); };
  const stopCompareDrag = (event) => { compareDraggingRef.current = false; event.currentTarget.releasePointerCapture?.(event.pointerId); };
  const uploadBg = (e) => { const f = e.target.files[0]; if (!f) return; const extension = f.name.toLowerCase().split('.').pop(); const selectedMode = ['mp4', 'webm'].includes(extension) || f.type.startsWith('video/') ? 'video' : 'image'; const allowed = selectedMode === 'image' ? ['jpg', 'jpeg', 'png', 'webp'] : ['mp4', 'webm']; const allowedTypes = selectedMode === 'image' ? ['image/jpeg', 'image/png', 'image/webp'] : ['video/mp4', 'video/webm']; const validByExtension = allowed.includes(extension); const validByMime = allowedTypes.includes(f.type); const valid = validByExtension || validByMime; if (!valid) { setNotice(`Choose a supported background (${allowed.join(', ')}).`); e.target.value = ''; return; } setMode(selectedMode); setBgType(selectedMode); setBgFile(f); setBg(URL.createObjectURL(f)); e.target.value = ''; };
  const chooseBackground = (nextMode) => { setMode(nextMode); if (nextMode === 'image' || nextMode === 'video') window.setTimeout(() => bgInput.current?.click(), 0); };
  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().then(() => setPlaying(true)).catch(() => setNotice('This WebM cannot be played by the current browser. Try Chrome or export a compatible WebM.'));
    } else {
      video.pause();
      setPlaying(false);
    }
  };
  const exportVideo = async ({ confirmed = false, resumeSpeed = null, resumeFormat = null, resumeResolution = null, resumeExpressUpsell = null } = {}) => {
    lastExportRequestRef.current = { confirmed, resumeSpeed, resumeFormat, resumeResolution, resumeExpressUpsell };
    const requestedSpeed = resumeSpeed || exportSpeed;
    const requestedFormat = resumeFormat || exportFormat;
    const requestedResolution = resumeResolution || exportResolution;
    const video = videoRef.current || aiForegroundVideoRef.current;
    const videoDuration = video?.duration || duration || 0;
    setExportError('');
    setExportErrorKind('Export failed');
    if (!video) {
      const message = 'Load a video before exporting.';
      setExportError(message);
      setNotice(message);
      return;
    }
    try {
      const paidExport = requestedSpeed === 'express' || requestedResolution === '1080p';
      const preflight = await validateVideoExportPreflight(video, settings, { enforceLimits: !paidExport });
      if (!preflight.ok) {
        setExportOpen(false);
        setNotice(preflight.message);
        if (preflight.upgradeRequired) {
          setUpgradeReason(preflight.message);
          setSubscriptionPlansOpen(true);
        } else {
          setExportError(preflight.message);
        }
        return;
      }
      if (preflight.warning) setNotice(preflight.warning);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not validate the video before export.';
      setExportOpen(false);
      setExportError(message);
      setNotice(message);
      return;
    }
    const acquireExportLock = () => {
      if (exportLockRef.current) { setNotice('Another export is already running. Please wait for it to finish.'); return false; }
      exportLockRef.current = true;
      return true;
    };
    const releaseExportLock = () => { exportLockRef.current = false; };
    const requireSignInForServerExport = async () => {
      const existingToken = localStorage.getItem('removegreen_token');
      if (existingToken) return true;
      try {
        // Redirect-mode Google Sign-In creates the HttpOnly-compatible session
        // cookie, while export helpers historically read the bearer token from
        // localStorage. Bridge the authenticated cookie session once before the
        // upload/export request.
        const sessionResponse = await fetch('/api/auth/session-token', { credentials: 'include', cache: 'no-store' });
        const sessionBody = await sessionResponse.json();
        if (sessionResponse.ok && sessionBody.data?.token) {
          localStorage.setItem('removegreen_token', sessionBody.data.token);
          return true;
        }
        const response = await fetch('/api/auth/me', { credentials: 'include', cache: 'no-store' });
        const body = await response.json();
        if (body.data?.id) return true;
      } catch { /* continue to sign-in prompt */ }
      try { savePendingExportIntent({ editorMode: activeEditorMode, exportSpeed, exportFormat, exportResolution }); } catch { /* best effort */ }
      setExportOpen(false);
      setSignInPromptOpen(true);
      setNotice('Sign in with Google to continue exporting.');
      return false;
    };
    // Legacy PNG selections must never fall back to Canvas/ffmpeg.wasm. Route
    // them through the same cloud transparent-video path instead.
    const effectiveFormat = requestedFormat === 'png' ? 'webm' : requestedFormat;
    if (requestedFormat === 'png') setExportFormat('webm');
    const cloudResolution = requestedResolution;
    if (effectiveFormat === 'mp4') {
      if (!await requireSignInForServerExport()) return;
      if (mode === 'transparent') return setNotice('MP4 export requires a solid, image, or video background.');
      if (backgroundPreviewBusy) { setExportOpen(false); setNotice('Transparent foreground is still preparing. Please wait until the preview is ready, then export again.'); return; }
      if (!video) return setNotice('Load a video before exporting.');
      if (videoDuration > 30.01) return setNotice('MP4 export is limited to 30 seconds.');
      if (cloudResolution === '1080p' && !confirmed) {
        setExportCredits(getMp4ExportCredits('1080p', videoDuration));
        try {
          const creditsResponse = await fetch('/api/credits', { headers: { Authorization: `Bearer ${localStorage.getItem('removegreen_token')}` } });
          const creditsBody = await creditsResponse.json();
          if (!creditsResponse.ok) throw new Error(creditsBody.error?.message || 'Could not read your Credits balance.');
          setExportBalance(Number(creditsBody.data?.available || 0));
          if (Number(creditsBody.data?.available || 0) < getMp4ExportCredits('1080p', videoDuration)) {
            setExportOpen(false); setExportConfirmOpen(false); setSubscriptionPlansOpen(true); return;
          }
          setExportOpen(false); setExportConfirmOpen(true);
        } catch (error) { setExportError(error instanceof Error ? error.message : 'Could not read your Credits balance.'); }
        return;
      }
      if (!acquireExportLock()) return;
      setExportBusy(true); setExportComplete(false); setExportProgressDismissed(false); setExportProgress('Preparing MP4 export…'); setExportOpen(false); setNotice('Preparing MP4 export…');
      try {
        // The AI result is downloaded as a real WebM File before entering
        // Change Background. That same File is uploaded as the transparent
        // foreground, while ordinary replacement still uploads the source
        // video and uses the cloud chroma-key path.
        const foregroundFile = isBackgroundEditor && backgroundForegroundFile
          ? backgroundForegroundFile
          : file;
        const foregroundMode = isBackgroundEditor && backgroundForegroundFile
          ? 'transparent-webm'
          : '';
        if (isBackgroundEditor && foregroundMode === 'transparent-webm' && !foregroundFile?.size) {
          throw new Error('The AI-enhanced WebM foreground is not ready. Wait for the download to finish, then try again.');
        }
        if (isBackgroundEditor && foregroundMode === 'transparent-webm' && !backgroundForegroundUploadKey) {
          throw new Error('The AI-enhanced WebM is still uploading. Wait until the foreground upload is complete, then try again.');
        }
        await exportMp4ThroughServer(file, video, target, settings, { mode, solidColor, file: bgFile, fit }, cloudResolution, (message) => { setExportProgress(message); setNotice(message); }, '', foregroundMode, backgroundForegroundUploadKey);
        setExportBusy(false); setExportComplete(true); setExportProgressDismissed(false);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'MP4 export failed.';
        setExportBusy(false); setExportError(message); setNotice(message);
      } finally { releaseExportLock(); }
      return;
    }
    if (effectiveFormat === 'webm' && requestedSpeed !== 'express' && videoDuration > 60.01) {
      const message = `Standard exports support videos up to 60 seconds. This video is ${formatTime(videoDuration)} long. Choose Express Export for videos up to 60 seconds.`;
      setExportOpen(false);
      setExportError(message);
      setNotice(message);
      return;
    }
    if (effectiveFormat === 'webm' && requestedSpeed !== 'express' && requestedResolution === '720p' && videoDuration > 30.01) {
      const message = `Free Transparent WebM export supports videos up to 30 seconds. This video is ${formatTime(videoDuration)} long. Choose Express Export for videos up to 60 seconds.`;
      setExportOpen(false);
      setExportError(message);
      setNotice(message);
      return;
    }
    if (effectiveFormat !== 'webm') return setNotice('Choose a supported export format.');
    if (requestedSpeed === 'express' && !await requireSignInForServerExport()) return;
    if (requestedSpeed === 'express') {
      if (!video || !Number.isFinite(videoDuration) || videoDuration <= 0) return setNotice('Could not read the video duration for Express Export.');
      const required = getExpressExportCredits(videoDuration);
      if (!confirmed) {
        setExpressCredits(required);
        try {
          const creditsResponse = await fetch('/api/credits', { headers: { Authorization: `Bearer ${localStorage.getItem('removegreen_token')}` } });
          const creditsBody = await creditsResponse.json();
          if (!creditsResponse.ok) throw new Error(creditsBody.error?.message || 'Could not read your Credits balance.');
          setExportBalance(Number(creditsBody.data?.available || 0));
          setExpressConfirmOpen(true);
        } catch (error) { setExportError(error instanceof Error ? error.message : 'Could not read your Credits balance.'); }
        return;
      }
      const acquireExpressLock = () => {
        if (expressExportLockRef.current) { setNotice('Express Export is already starting. Please wait.'); return false; }
        expressExportLockRef.current = true;
        return true;
      };
      if (!acquireExpressLock()) return;
      expressActiveRef.current = true;
      setExpressConfirmOpen(false); setExportBusy(true); setExportComplete(false); setExportError(''); setExportProgressDismissed(false); setExportProgress('Preparing Express Export…'); setExportOpen(false); setNotice('Preparing Express Export…');
      try {
        await exportExpressWebmThroughServer(resumeExpressUpsell || expressUpsell || { file, durationSeconds: videoDuration, resolution: cloudResolution }, (message) => { setExportProgress(message); setNotice(message); });
        setExportBusy(false); setExportComplete(true); setExportProgressDismissed(false); setExpressUpsell(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Express Export failed.';
        if (/INSUFFICIENT_CREDITS|Insufficient Credits/i.test(message)) {
          setExportBusy(false); setExportError(''); setExportProgressDismissed(false); setExportCredits(required); setSubscriptionPlansOpen(true); setNotice(`You need ${required} Credits to start Express Export. Choose a plan to continue.`);
        } else {
          setExportBusy(false); setExportError(message); setNotice('Express Export failed. Your free export will continue.');
        }
      } finally { expressActiveRef.current = false; expressExportLockRef.current = false; }
      return;
    }
    if (cloudResolution === '1080p' && !confirmed) {
      if (!video || !Number.isFinite(videoDuration) || videoDuration <= 0 || videoDuration > 60.01) return setNotice('1080p export is limited to 60 seconds.');
      setExportCreditsLoading(true);
      try {
        const creditsResponse = await fetch('/api/credits', { headers: { Authorization: `Bearer ${localStorage.getItem('removegreen_token')}` } });
        const creditsBody = await creditsResponse.json();
        if (!creditsResponse.ok) throw new Error(creditsBody.error?.message || 'Could not read your Credits balance.');
        const required = Math.max(2, Math.ceil(videoDuration / 5) * 2);
        setExportCredits(required);
        const available = Number(creditsBody.data?.available || 0);
        setExportBalance(available);
        if (available < required) {
          setExportOpen(false); setExportConfirmOpen(false); setSubscriptionPlansOpen(true); return;
        }
        setExportOpen(false);
        setExportConfirmOpen(true);
      } catch (error) {
        setExportError(error instanceof Error ? error.message : 'Could not read your Credits balance.');
      } finally {
        setExportCreditsLoading(false);
      }
      return;
    }
    if (mode !== 'transparent') return setNotice('Transparent WebM requires Transparent background mode.');
    if (videoDuration > 30.01) return setNotice('720p export is limited to 30 seconds.');
    if (!video) return setNotice('Load a video before exporting.');
    if (!acquireExportLock()) return;
    setExportBusy(true); setExportComplete(false); setExportProgressDismissed(false); setExportProgress('Preparing transparent WebM export…'); setExportOpen(false); setNotice('Preparing transparent WebM export…');
    try {
      await exportWebmThroughServer(file, video, target, settings, cloudResolution, (message) => { setExportProgress(message); setNotice(message); }, (context) => {
        if (!expressActiveRef.current) setExpressUpsell({ ...context, file });
      });
      setExportBusy(false); setExportComplete(true); setExportProgressDismissed(false); setExpressUpsell(null);
      } catch (error) {
        const detail = error instanceof Error ? error.message : (error?.message || String(error || 'Unknown export error'));
        const message = `Transparent WebM export failed. ${detail}`;
        setExportBusy(false);
        setExportErrorKind(getExportFailureLabel(error, 'Transparent WebM export failed'));
        setExportError(message);
        setNotice(message);
      } finally {
        releaseExportLock();
      }
  };
  useEffect(() => {
    if (!file || duration <= 0 || pendingResumeRef.current) return;
    let pending = null;
    try { pending = JSON.parse(sessionStorage.getItem('removegreen_pending_export') || localStorage.getItem('removegreen_pending_export') || 'null'); } catch { pending = null; }
    if (!pending || pending.editorMode !== activeEditorMode || pending.path?.split('?')[0] !== window.location.pathname) return;
    if (pending.savedAt && Date.now() - pending.savedAt > 10 * 60 * 1000) { clearPendingExportIntent(); return; }
    let cancelled = false;
    (async () => {
      const token = await getAuthenticatedExportToken();
      if (!token || cancelled || pendingResumeRef.current) return;
      pendingResumeRef.current = true;
      clearPendingExportIntent();
      setExportSpeed(pending.exportSpeed || 'standard');
      setExportFormat(pending.exportFormat || 'webm');
      setExportResolution(pending.exportResolution || CLOUD_EXPORT_RESOLUTION);
      if (pending.expressUpsell) setExpressUpsell({ ...pending.expressUpsell, file });
      if (pending.resumeAfterCredits && pending.exportSpeed === 'express') {
        setNotice('Credits are available. Starting Express Export…');
        window.setTimeout(() => exportVideo({ confirmed: true, resumeSpeed: 'express', resumeFormat: 'webm', resumeResolution: pending.exportResolution || CLOUD_EXPORT_RESOLUTION, resumeExpressUpsell: { ...pending.expressUpsell, file } }), 0);
      } else {
        setNotice('Signed in. Please confirm whether to continue your export.');
        setResumeExportConfirmOpen(true);
      }
    })();
    return () => { cancelled = true; };
  }, [file, duration, activeEditorMode]);
  const confirmAiEnhance = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    setAiConfirmOpen(false);
    setAiProgress('Preparing AI Enhance…');
    setAiNotice('AI Enhance started…');
    try {
      const result = await enhanceWithAiThroughServer(file, videoRef.current, setAiProgress);
      setAiResultJobId(result.jobId);
      setAiResultUrl(result.downloadUrl);
      setAiNotice('AI Enhance complete. Preview and download are ready.');
    } catch (error) {
      setAiNotice(error instanceof Error ? error.message : 'AI Enhance failed.');
    } finally {
      setAiBusy(false);
    }
  };
  const downloadAiPreview = async () => {
    if (!aiResultUrl || aiDownloadBusy) return;
    if (aiPreviewBackground === 'checker') {
      try {
        await downloadExportArtifact(aiDownloadUrl || aiResultUrl, `${formatExportName(file.name, 'ai-enhanced-transparent')}.webm`, 'video/webm', 'AI result download');
      } catch (error) {
        setAiNotice(error instanceof Error ? error.message : 'AI result download failed.');
      }
      return;
    }
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      setAiNotice('The AI result is not ready for download yet.');
      return;
    }
    if (!localStorage.getItem('removegreen_token')) {
      setAiNotice('Sign in with Google to download the composited preview.');
      setSignInPromptOpen(true);
      return;
    }
    setAiDownloadBusy(true);
    setAiNotice('Preparing the composited preview download…');
    try {
      const color = aiPreviewBackground === 'blue' ? '#2563EB' : '#FFFFFF';
      await exportMp4ThroughServer(file, video, target, settings, { mode: 'solid', solidColor: color, file: null, fit: 'cover' }, '720p', setAiNotice, aiResultJobId);
      setAiNotice('Preview-matched MP4 download complete.');
    } catch (error) {
      setAiNotice(error instanceof Error ? error.message : 'Could not download the composited preview.');
    } finally {
      setAiDownloadBusy(false);
    }
  };
  const enterBackgroundMode = () => {
    setBackgroundPreviewReady(false);
    setBackgroundPreviewProgress(0);
    setActiveEditorMode('background');
    setMode('solid');
    setSolidColor('#FFFFFF');
    setPreviewBackground('#FFFFFF');
    setView('removed');
    const video = videoRef.current;
    if (aiResultUrl) {
      if (!aiForegroundFile) {
        setBackgroundPreviewReady(false);
        setNotice('Downloading the AI-enhanced WebM before opening Change Background…');
        return;
      }
      setBackgroundPreviewReady(false);
      setBackgroundForegroundFile(aiForegroundFile);
      if (backgroundForegroundUploadKey) {
        setBackgroundPreviewReady(true);
        setNotice('AI-enhanced WebM uploaded as the foreground for background replacement');
      } else {
        setNotice('Uploading AI-enhanced WebM before showing the background preview…');
      }
      return;
    }
    if (!video || video.readyState < 2 || !video.videoWidth) {
      setNotice('The video preview is not ready yet.');
      return;
    }
    // Do not create a local ffmpeg.wasm transparent intermediate here. The
    // preview stays browser-rendered, while the actual background replacement
    // is sent directly to the single-concurrency cloud 720p MP4 encoder.
    setBackgroundPreviewProgress(100);
    setBackgroundPreviewReady(true);
    setBackgroundPreviewBusy(false);
    setNotice('Cloud 720p encoder ready for background replacement');
  };
  const enterRemovalMode = () => {
    setBackgroundPreviewReady(true);
    setActiveEditorMode('remover');
    setMode('transparent');
    setPreviewBackground('checker');
    setView('removed');
    setNotice(aiResultUrl ? 'AI-enhanced result is ready' : 'Green detected automatically');
  };
  const replaceVideo = (event) => {
    const nextFile = event.target.files?.[0];
    event.target.value = '';
    if (!nextFile) return;
    if ((!videoTypes.includes(nextFile.type) && !/\.(mp4|mov|webm)$/i.test(nextFile.name)) || nextFile.size > MAX_BYTES) {
      setNotice(nextFile.size > MAX_BYTES ? 'This file is over the 500MB limit.' : 'Use an MP4, MOV, or WebM video.');
      return;
    }
    onReplaceFile?.(nextFile);
  };
  return <main className="editor-shell" id="editor">
    <div className="editor-head"><div><span className="eyebrow">{isBackgroundEditor ? 'BACKGROUND REPLACEMENT' : 'LOCAL CHROMA KEY'}</span><h2>{isBackgroundEditor ? 'Video Background Changer' : 'Green Screen Remover'}</h2><p className="muted">{file.name} <span>·</span> {notice}</p></div><div className="editor-head-actions"><input ref={replaceInputRef} type="file" hidden accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" onChange={replaceVideo} />{isBackgroundEditor ? <button className="ghost-button mode-switch-button" type="button" onClick={enterRemovalMode}>Remove Green Screen <span aria-hidden="true">→</span></button> : <button className="ghost-button mode-switch-button" type="button" onClick={enterBackgroundMode}>Change Background <span aria-hidden="true">→</span></button>}<button className="ghost-button" type="button" onClick={() => replaceInputRef.current?.click()}>Replace video</button></div></div>
    <div className="editor-grid">
      <section className="stage-panel">
        <div className="stage-toolbar"><div className="tabs">{views.map((v) => <button className={view === v ? 'active' : ''} key={v} onClick={() => setView(v)}>{isBackgroundEditor && v === 'removed' ? 'New Background' : v[0].toUpperCase() + v.slice(1)}</button>)}</div><span className="local-badge"><i /> Processing in browser</span></div>
        <div className={`video-stage mode-${mode} preview-${previewBackground} view-${view} ${showAiResult ? 'has-ai-result' : ''}`} style={{ aspectRatio: videoAspect }} ref={compareStageRef} onClick={!showAiResult && view === 'removed' ? (isBackgroundEditor ? togglePlayback : pick) : undefined} onPointerDown={!showAiResult && view === 'compare' ? startCompareDrag : undefined} onPointerMove={!showAiResult && view === 'compare' ? updateComparePosition : undefined} onPointerUp={!showAiResult && view === 'compare' ? stopCompareDrag : undefined} onPointerCancel={!showAiResult && view === 'compare' ? stopCompareDrag : undefined}> {isBackgroundEditor && (backgroundPreviewBusy || !backgroundPreviewReady) && <div className="background-preview-loading" role="status" aria-live="polite"><span className="export-spinner" aria-hidden="true" /><strong>{waitingForAiBackgroundUpload ? 'Uploading transparent foreground' : 'Preparing background preview'}</strong><div className="background-preview-progress" role="progressbar" aria-label={waitingForAiBackgroundUpload ? 'Uploading transparent foreground' : 'Background preview loading'} aria-valuemin="0" aria-valuemax="100" aria-valuenow={backgroundPreviewProgress}><span style={{ width: `${backgroundPreviewProgress}%` }} /></div><b className="background-preview-percent">{backgroundPreviewProgress}%</b><small>{waitingForAiBackgroundUpload ? 'Uploading the AI-enhanced WebM to secure storage before showing the new background.' : 'Rendering the transparent foreground before showing the new background. You can continue when this reaches 100%.'}</small></div>}{showAiResult ? <div className={`ai-result-stage ai-preview-${aiPreviewBackground}`} aria-label="AI Enhance result preview">{mode === 'image' && bg ? <img className="ai-preview-background" src={bg} alt="" aria-hidden="true" /> : mode === 'video' && bg ? <video ref={aiBackgroundVideoRef} className="ai-preview-background ai-preview-background-video" src={bg} muted loop playsInline preload="metadata" aria-hidden="true" /> : <div className="ai-preview-background" aria-hidden="true" style={mode === 'solid' ? { background: solidColor } : undefined} />}<video ref={aiForegroundVideoRef} key={aiPreviewUrl || aiResultUrl} src={aiPreviewUrl || aiResultUrl} controls autoPlay muted loop playsInline preload="auto" onError={() => setAiNotice('AI result could not be decoded by this browser. Please retry the AI job.')} onLoadedData={() => setAiNotice('AI Enhance complete. Preview and download are ready.')} /></div> : <><video ref={videoRef} muted playsInline onClick={togglePlayback} onLoadedMetadata={(e) => { const { duration, videoWidth, videoHeight } = e.currentTarget; setDuration(Number.isFinite(duration) ? duration : 0); if (videoWidth && videoHeight) setVideoAspect(videoWidth / videoHeight); }} /><canvas ref={canvasRef} />{view === 'compare' && <><div className="compare-divider" style={{ left: `${comparePosition}%` }}><span>↔</span></div><span className="compare-label compare-before">Before · Original</span><span className="compare-label compare-after">After · {isBackgroundEditor ? 'New Background' : 'Removed'}</span></>}</>}</div>
        {showAiResult && <div className="ai-preview-controls" role="group" aria-label="AI result preview background"><span>Preview background</span>{[['checker','Checkerboard'],['white','White'],['blue','Blue']].map(([value, label]) => <button type="button" key={value} className={aiPreviewBackground === value ? 'selected' : ''} onClick={() => setAiPreviewBackground(value)}>{label}</button>)}</div>}
        {!showAiResult && <div className="transport"><button onClick={togglePlayback} aria-label={playing ? 'Pause' : 'Play'}>{playing ? 'Ⅱ' : '▶'}</button><input className="timeline-input" type="range" min="0" max={Math.max(duration, 0.01)} step="0.01" value={Math.min(currentTime, Math.max(duration, 0.01))} onChange={(e) => seek(e.target.value)} aria-label="Video progress" /><span className="time">{formatTime(currentTime)} / {formatTime(duration)}</span></div>}
      </section>
      <aside className="inspector">
        {!isBackgroundEditor && <div className="control-section"><div className="section-title"><div><span className="eyebrow">KEY COLOR</span><h3>Green Screen Controls</h3></div><button className="auto-button" onClick={() => { setTarget({ r: 34, g: 197, b: 94 }); setNotice('Green detected automatically'); }}>Auto Detect</button></div><p className="helper">Pick the green area that should be removed.</p><button className="color-picker" onClick={() => setNotice('Click the green area in the preview')}><span style={{ background: `rgb(${target.r}, ${target.g}, ${target.b})` }} /> Pick Green <b>↗</b></button></div>}
        {isBackgroundEditor ? <details className="control-section refine-subject" open={refineOpen} onToggle={(event) => setRefineOpen(event.currentTarget.open)}><summary><span><span className="eyebrow">OPTIONAL</span><strong>Refine Subject</strong></span><span>⌄</span></summary><div className="refine-body"><div className="section-title"><div><span className="eyebrow">KEY COLOR</span><h3>Green Screen Controls</h3></div><button className="auto-button" type="button" onClick={() => { setTarget({ r: 34, g: 197, b: 94 }); setNotice('Green detected automatically'); }}>Auto Detect</button></div><p className="helper">Pick the green area that should be removed.</p><button className="color-picker" type="button" onClick={() => setNotice('Click the green area in the preview')}><span style={{ background: `rgb(${target.r}, ${target.g}, ${target.b})` }} /> Pick Green <b>↗</b></button><div className="control-section sliders">{[['strength','Strength','80% is the recommended starting point; the extended range provides extra keying headroom.'],['edge','Edge','Soften or tighten the subject edge.'],['spill','Spill Removal','Removes unwanted green tint around the subject.']].map(([key,label,help]) => <label key={key}><span><b>{label}</b><output>{settings[key]}%</output></span><input type="range" min="0" max="100" value={settings[key]} onChange={(e) => update(key, e.target.value)} /><small>{help}</small></label>)}</div></div></details> : <div className="control-section sliders">{[['strength','Strength','80% is the recommended starting point; the extended range provides extra keying headroom.'],['edge','Edge','Soften or tighten the subject edge.'],['spill','Spill Removal','Removes unwanted green tint around the subject.']].map(([key,label,help]) => <label key={key}><span><b>{label}</b><output>{settings[key]}%</output></span><input type="range" min="0" max="100" value={settings[key]} onChange={(e) => update(key, e.target.value)} /><small>{help}</small></label>)}</div>}
        {isBackgroundEditor ? <div className="control-section background-chooser"><div className="section-title"><div><span className="eyebrow">BACKGROUND</span><h3>Choose Background</h3></div></div><input ref={bgInput} type="file" hidden accept={mode === 'image' ? 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp' : 'video/mp4,video/webm,.mp4,.webm'} onChange={uploadBg} /><div className="mode-grid background-mode-grid"><button className={mode === 'solid' ? 'selected' : ''} type="button" onClick={() => chooseBackground('solid')}><span>●</span>Solid Color</button><button className={mode === 'image' ? 'selected' : ''} type="button" onClick={() => chooseBackground('image')}><span>▧</span>{bgType === 'image' && bgFile ? bgFile.name : 'Upload Image'}</button><button className={mode === 'video' ? 'selected' : ''} type="button" onClick={() => chooseBackground('video')}><span>▣</span>{bgType === 'video' && bgFile ? bgFile.name : 'Upload Video'}</button></div>{(mode === 'solid' || !bgFile) && <div className="background-options"><label>Color <input type="color" value={solidColor} onChange={(e)=>{ setSolidColor(e.target.value); setPreviewBackground(e.target.value); }} /></label><div className="swatches">{['#FFFFFF','#000000','#22C55E','#2563EB'].map(c=><button type="button" key={c} aria-label={`Use ${c}`} style={{background:c}} onClick={()=>{ setMode('solid'); setSolidColor(c); setPreviewBackground(c); }} />)}</div></div>}{bgFile && mode !== 'solid' && <p className="helper">{bgType === 'video' ? 'Muted background video. It loops or trims to match the subject.' : 'Image uses Cover to fill the preview without stretching.'}</p>}</div> : <div className="control-section preview-background-options"><div className="section-title"><div><span className="eyebrow">PREVIEW</span><h3>Transparent Preview</h3></div></div><p className="helper">Preview the removed subject on a simple background. Export remains transparent.</p><div className="preview-choice-grid">{[['checker','Transparent'],['#000000','Black'],['#FFFFFF','White']].map(([value,label]) => <button type="button" key={value} className={previewBackground === value ? 'selected' : ''} onClick={() => setPreviewBackground(value)}><span style={{ background: value === 'checker' ? undefined : value }} />{label}</button>)}</div></div>}
         <div className="ai-callout"><div className="ai-callout-head"><b>AI Green Screen Cleanup</b><span className="ai-mark">AI</span></div><p>Fix hair edges, green spill, and motion blur with AI.</p><button className="ai-action" disabled={aiBusy} onClick={() => {      if (!localStorage.getItem('removegreen_token')) { setAiNotice('You are not signed in. Redirecting to Google Sign-In…'); window.setTimeout(() => window.location.assign('/account?signin=1#signin'), 700); return; } if (!duration || duration <= 0) { setAiNotice('Could not read the video duration for AI Enhance.'); return; } const credits = Math.ceil(duration / 5) * AI_ENHANCE_CREDITS_PER_5_SECONDS; setAiNotice(`AI review ready · ${formatTime(duration)} · ${credits} Credits`); fetch('/api/credits', { headers: { Authorization: `Bearer ${localStorage.getItem('removegreen_token')}` } }).then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.error?.message || 'Could not read your Credits balance.'); const available = Number(body.data?.available || 0); if (available < credits) { setSubscriptionPlansOpen(true); return; } setAiConfirmOpen(true); }).catch((error) => setAiNotice(error instanceof Error ? error.message : 'Could not read your Credits balance.')); }}>Enhance with AI <span>→</span></button>{aiNotice && <p className="ai-feedback" role="status">{aiNotice}</p>}{aiConfirmOpen && <div className="ai-confirm-inline" role="dialog" aria-labelledby="ai-confirm-inline-title"><b id="ai-confirm-inline-title">Start AI Enhance?</b><p>Uses the original uploaded video from R2. Manual Chroma Key settings are not applied. {Math.ceil(duration / 5) * AI_ENHANCE_CREDITS_PER_5_SECONDS} Credits.</p><div><button className="primary-button" type="button" disabled={aiBusy} onClick={confirmAiEnhance}>Confirm and process</button><button className="dialog-close cancel-button" type="button" disabled={aiBusy} onClick={() => setAiConfirmOpen(false)}>Cancel</button></div></div>}{aiResultUrl && <button className="primary-button ai-download-result" type="button" disabled={aiDownloadBusy} onClick={downloadAiPreview}>{aiDownloadBusy ? 'Preparing preview…' : aiPreviewBackground === 'checker' ? 'Download Transparent WebM' : 'Download Preview MP4'} <span>↓</span></button>}<small>13 Credits per 5 seconds · No fixed duration limit · Choose a preview background before downloading.</small></div>
      </aside>
      </div>
      <div className="export-bar"><div><span className="eyebrow">EXPORT</span><strong>{isBackgroundEditor ? 'MP4 with new background' : 'Transparent video'}</strong><span className="muted">{isBackgroundEditor ? `H.264 MP4 · Cloud ${exportResolution} · up to 30 seconds` : `Transparent WebM · Cloud ${exportResolution} · up to 30 seconds · No watermark`}</span>{!isBackgroundEditor && duration > 30.01 && <span className="export-limit-warning" role="status">This video is {formatTime(duration)} long. Free Transparent WebM exports support up to 30 seconds. Use Express Export for up to 60 seconds.</span>}</div><button className="primary-button export" type="button" onClick={() => setExportOpen(true)}>{isBackgroundEditor ? 'Export Video (MP4)' : 'Export Transparent Video'} <span>→</span></button></div>
      {resultFeedbackReady && <Suspense fallback={null}><ResultFeedback toolName={isBackgroundEditor ? 'background-replacement' : 'chroma-key'} jobId={aiResultJobId || null} pageUrl={typeof window !== 'undefined' ? window.location.href : ''} /></Suspense>}
    {exportOpen && <div className="export-dialog-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setExportOpen(false); }}><section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title"><div className="export-dialog-head"><div><span className="eyebrow">EXPORT VIDEO</span><h3 id="export-dialog-title">Cloud export</h3></div><button className="dialog-close" aria-label="Close export dialog" onClick={() => setExportOpen(false)}>×</button></div><p className="export-dialog-copy">{mode === 'transparent' ? (exportSpeed === 'express' ? `Sign in with Google to export a ${exportResolution} Express transparent WebM.` : `Free ${exportResolution} transparent WebM export — no Google sign-in required.`) : `Sign in with Google to export a ${exportResolution} H.264 MP4.`}</p><div className="format-list">{(isBackgroundEditor ? [['mp4','720p · Standard Export','Background video · HD · H.264','720p','standard'],['mp4','1080p · Standard Export','Background video · Full HD · H.264','1080p','standard']] : [['webm','720p · Standard Export','Transparent WebM with alpha · Free tier','720p','standard'],['webm','1080p · Standard Export','Transparent WebM with alpha · Paid quality tier','1080p','standard'],['webm','Express Export','Fast paid route · no upload resolution limit','720p','express']]).map(([id,label,description,resolution,speed]) => <label className={`format-option ${exportFormat === id && exportResolution === resolution && exportSpeed === speed ? 'selected' : ''}`} key={`${id}-${speed}-${resolution}`}><input type="radio" name="export-format" value={`${id}-${speed}-${resolution}`} checked={exportFormat === id && exportResolution === resolution && exportSpeed === speed} onChange={() => { setExportFormat(id); setExportResolution(resolution); setExportSpeed(speed); }} /><span><b>{label}</b><small>{description}</small>{speed === 'express' ? <em className="format-cost" style={{ display: 'block', marginTop: '8px', color: '#22c55e', fontSize: '12px', fontStyle: 'normal', fontWeight: 800 }}>5 Credits / 5 seconds · No input resolution limit</em> : resolution === '1080p' ? <em className="format-cost" style={{ display: 'block', marginTop: '8px', color: '#22c55e', fontSize: '12px', fontStyle: 'normal', fontWeight: 800 }}>{get1080pExportCredits(duration)} Credits · 2 Credits / 5 seconds</em> : <em className="format-cost" style={{ display: 'block', marginTop: '8px', color: '#22c55e', fontSize: '12px', fontStyle: 'normal', fontWeight: 800 }}>No Credits · Cloud 720p</em>}</span></label>)}</div><div className="export-dialog-foot"><span className="export-limit">{exportSpeed === 'express' ? `VEED Fast · ${exportResolution} · 5 Credits / 5 seconds` : `Cloud encoder · ${exportResolution} · ${exportFormat === 'mp4' ? 'H.264 MP4' : 'VP9 transparent WebM'}`}</span><button className="primary-button" type="button" onClick={() => { setNotice(`Preparing ${exportSpeed === 'express' ? 'Express' : 'cloud'} ${exportResolution} export…`); void exportVideo({}); }}>{exportSpeed === 'express' ? 'Continue with Express' : `Export ${exportFormat.toUpperCase()}`} <span>→</span></button></div></section></div>}
    {expressConfirmOpen && <div className="export-progress-backdrop express-confirm-backdrop" role="presentation"><section className="export-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="express-export-title"><span className="eyebrow">EXPRESS EXPORT</span><h3 id="express-export-title">Need it sooner?</h3><p>{formatTime(expressUpsell?.durationSeconds || duration)} video · {expressUpsell?.resolution || exportResolution} · VEED Fast with refined foreground edges and person detection.</p><p><strong>{expressCredits} Credits</strong> will be reserved at 5 Credits per 5-second block. Available balance: <strong>{exportBalance} Credits</strong>.</p>{exportBalance < expressCredits ? <><p>You need more Credits before starting Express Export.</p><div className="credit-shortage-actions"><a className="primary-button" href="/account#credits">Buy Credits</a><button className="dialog-close cancel-button" type="button" onClick={() => setExpressConfirmOpen(false)}>Cancel</button></div></> : <div className="export-signin-action"><button className="primary-button" type="button" onClick={() => exportVideo({ confirmed: true })}>Confirm Express Export</button><button className="dialog-close cancel-button" type="button" onClick={() => setExpressConfirmOpen(false)}>Cancel</button></div>}</section></div>}
    {exportConfirmOpen && <div className="export-progress-backdrop" role="presentation"><section className="export-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="paid-export-title"><span className="eyebrow">{exportFormat === 'mp4' ? '1080P BACKGROUND MP4' : '1080P TRANSPARENT WEBM'}</span><h3 id="paid-export-title">Confirm export cost</h3><p>{formatTime(duration)} video · 1920×1080 · {exportFormat === 'mp4' ? 'H.264 MP4 with your selected background.' : 'VP9 WebM with real alpha.'}</p><p><strong>{exportCredits} Credits</strong> will be reserved. Available balance: <strong>{exportBalance} Credits</strong>.</p>{exportBalance < exportCredits ? <><p>You need more Credits before starting this export.</p><div className="credit-shortage-actions"><a className="primary-button" href="/account#credits">Buy Credits</a><button className="dialog-close cancel-button" type="button" onClick={() => setExportConfirmOpen(false)}>Cancel</button></div></> : <div className="export-signin-action"><button className="primary-button" type="button" disabled={exportCreditsLoading} onClick={() => { setExportConfirmOpen(false); exportVideo({ confirmed: true }); }}>Confirm and export</button><button className="dialog-close cancel-button" type="button" onClick={() => setExportConfirmOpen(false)}>Cancel</button></div>}</section></div>}
    {subscriptionPlansOpen && <div className="export-progress-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setSubscriptionPlansOpen(false); }}><SubscriptionPlanCards requiredCredits={exportCredits || Math.ceil(duration / 5) * AI_ENHANCE_CREDITS_PER_5_SECONDS} upgradeReason={upgradeReason} onClose={() => { setSubscriptionPlansOpen(false); setUpgradeReason(''); }} /></div>}
    {resumeExportConfirmOpen && <div className="export-progress-backdrop" role="presentation"><section className="export-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="resume-export-title"><span className="eyebrow">EXPORT READY</span><h3 id="resume-export-title">Continue your export?</h3><p>Your video and export settings were restored after signing in. Would you like to continue the export now?</p><div className="export-signin-action"><button className="primary-button" type="button" onClick={() => { setResumeExportConfirmOpen(false); setNotice('Checking Credits and resuming your export…'); window.setTimeout(() => exportVideo(), 0); }}>Continue export <span>→</span></button><button className="dialog-close cancel-button" type="button" onClick={() => { setResumeExportConfirmOpen(false); clearPendingExportIntent(); setNotice('Export paused.'); }}>Not now</button></div></section></div>}
    {signInPromptOpen && <div className="export-progress-backdrop" role="presentation"><section className={`export-progress-dialog ${signInBusy ? 'sign-in-waiting' : ''}`} role="dialog" aria-modal="true" aria-labelledby="export-signin-title">{signInBusy && <><span className="export-spinner" aria-hidden="true" /><span className="eyebrow">SIGNING IN</span></>}<h3 id="export-signin-title">Your video is ready to export.</h3><p>{signInBusy ? 'Waiting for Google Sign-In to finish…' : <>Sign in with Google to start the {exportFormat === 'webm' ? 'transparent WebM' : exportFormat === 'png' ? 'PNG Sequence' : 'MP4'} export. Your video and current settings will stay here.</>}</p><div className="export-signin-action"><GoogleLoginButton onLoadingChange={setSignInBusy} onSignedIn={() => { clearPendingExportIntent(); setSignInBusy(false); setSignInPromptOpen(false); setNotice('Signed in. Please confirm whether to continue your export.'); setResumeExportConfirmOpen(true); }} /><button className="dialog-close cancel-button" type="button" onClick={() => { setSignInBusy(false); setSignInPromptOpen(false); setNotice('Export canceled.'); }}>Not now</button></div></section></div>}
    {(exportBusy || exportError || exportComplete) && !exportProgressDismissed && <div className="export-progress-backdrop" role="status" aria-live="polite" aria-label={exportError ? 'Export failed' : exportComplete ? 'Export complete' : 'Export in progress'}><section className={`export-progress-dialog ${expressUpsell && !expressActiveRef.current ? 'has-express-upsell' : ''} ${exportError ? 'export-progress-error' : exportComplete ? 'export-progress-complete' : ''}`}>{exportError ? <><span className="eyebrow">{exportErrorKind}</span><h3>We could not complete this export</h3><p>{exportError}</p><div className="export-error-actions"><button className="primary-button" type="button" onClick={() => { const retry = lastExportRequestRef.current || {}; setExportError(''); void exportVideo(retry); }}>Retry</button><button className="dialog-close cancel-button" type="button" onClick={() => setExportError('')}>Close</button></div></> : exportComplete ? <><span className="export-success-mark" aria-hidden="true">✓</span><span className="eyebrow">EXPORT COMPLETE</span><h3>Your video has been downloaded</h3><p>The download has started. You can return to the editor and export another version.</p><button className="primary-button" type="button" onClick={() => { setExportComplete(false); setNotice('Ready for another export.'); }}>Back to editor</button></> : <><span className="export-spinner" aria-hidden="true" /><span className="eyebrow">EXPORT IN PROGRESS</span><h3>Your video is being prepared</h3><p>{exportProgress}</p><small>This may take a few minutes. Please keep this tab open.</small>{expressUpsell && !expressActiveRef.current && <div className="express-upsell"><div className="express-upsell-head"><span className="express-upsell-mark" aria-hidden="true">↗</span><div><span className="express-upsell-kicker">EXPRESS DELIVERY</span><strong>Need it sooner?</strong></div></div><p>Keep your free export running, or switch to VEED Fast with refined foreground edges and person detection.</p><div className="express-upsell-meta"><span>720p / 1080p</span><span>5 Credits / 5 sec</span></div><button className="secondary-button express-upsell-button" type="button" onClick={async () => { const required = getExpressExportCredits(expressUpsell.durationSeconds); savePendingExportIntent({ editorMode: activeEditorMode, exportSpeed: 'express', exportFormat: 'webm', exportResolution: expressUpsell.resolution || exportResolution, expressUpsell: { inputKey: expressUpsell.inputKey, freeExportId: expressUpsell.freeExportId, durationSeconds: expressUpsell.durationSeconds, resolution: expressUpsell.resolution }, resumeAfterCredits: true }); setExpressCredits(required); setExportSpeed('express'); const token = await getAuthenticatedExportToken(); if (!token) { setExpressConfirmOpen(false); setSignInPromptOpen(true); setNotice('Sign in with Google before checking Credits or starting Express Export.'); return; } try { const response = await fetch('/api/credits', { headers: { Authorization: `Bearer ${token}` }, credentials: 'include', cache: 'no-store' }); const body = await response.json(); if (response.status === 401) { localStorage.removeItem('removegreen_token'); setExpressConfirmOpen(false); setSignInPromptOpen(true); setNotice('Your Google session expired. Sign in again to check Credits.'); return; } if (!response.ok) throw new Error(body.error?.message || 'Could not read your Credits balance.'); setExportBalance(Number(body.data?.available || 0)); window.setTimeout(() => exportVideo({ confirmed: true, resumeSpeed: 'express', resumeFormat: 'webm', resumeResolution: expressUpsell.resolution || exportResolution }), 0); } catch (error) { setExportError(error instanceof Error ? error.message : 'Could not read your Credits balance.'); } }}><span className="express-cta-bolt" aria-hidden="true">⚡</span> Rush <span aria-hidden="true">→</span></button></div>}<button className="dialog-close export-exit-button" type="button" onClick={() => { setExportProgressDismissed(true); setNotice('Export continues in the background.'); }}>Exit</button></>}</section></div>}
    {false && <div className="export-progress-backdrop" role="presentation"><section className="export-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-confirm-title"><span className="eyebrow">AI GREEN SCREEN CLEANUP</span><h3 id="ai-confirm-title">Refine fine edges with AI?</h3><p>AI re-processes the original uploaded video from R2 at its source quality. Browser Chroma Key settings are not applied to this AI pass. {formatTime(duration)} video · {Math.ceil(duration / 5) * AI_ENHANCE_CREDITS_PER_5_SECONDS} Credits.</p><div className="export-signin-action"><button className="primary-button" type="button" disabled={aiBusy} onClick={confirmAiEnhance}>Confirm and process</button><button className="dialog-close cancel-button" type="button" disabled={aiBusy} onClick={() => setAiConfirmOpen(false)}>Cancel</button></div></section></div>}
    {aiBusy && <div className="export-progress-backdrop" role="status" aria-live="polite"><section className="export-progress-dialog"><span className="export-spinner" aria-hidden="true" /><span className="eyebrow">AI ENHANCE IN PROGRESS</span><h3>Refining your video</h3><p>{aiProgress}</p><small>Please keep this tab open. Credits are reserved until the result succeeds or the job fails.</small></section></div>}
  </main>;
}

const PAGE_META = {
  '/': { title: 'Green Screen Remover Online — Remove Green Backgrounds | RemoveGreen', description: 'Remove green backgrounds from videos online. Use browser-first chroma key tools, export a transparent WebM, or replace the background. Free 720p, no watermark.' },
  '/remove-green-screen-from-video': { title: 'Remove Green Screen From Video Online | RemoveGreen', description: 'Remove a green screen from MP4, MOV, or WebM video online. Adjust the key, clean edges, preview the result, and export transparent video.' },
  '/green-screen-video-remover': { title: 'Green Screen Video Remover — Online Tool | RemoveGreen', description: 'Use an online green screen video remover for creator footage. Remove green backgrounds, refine edges, and export a transparent WebM or MP4.' },
  '/chroma-key-online': { title: 'Chroma Key Online — Green Screen Video Tool | RemoveGreen', description: 'Try chroma key online for video. Pick a green color, adjust strength and edges, remove spill, and export your result without a watermark.' },
  '/tools/video-background-changer': { title: 'Video Background Changer Online | RemoveGreen Tool', description: 'Replace green-screen video backgrounds online with solid colors, images, or video, then export clean H.264 MP4 files at 720p or 1080p resolution.' },
  '/pricing': { title: 'Pricing — Green Screen Removal and AI Credits | RemoveGreen', description: 'Compare Free, Starter, Creator, and Pro plans for green screen video removal. See export limits, monthly Credits, AI Green Screen Cleanup, and cancellation rules.' },
  '/docs/credits': { title: 'Credits Guide — Monthly Credits and Expiry | RemoveGreen', description: 'Learn how RemoveGreen monthly Credits work, when unused Credits expire, how same-month upgrades accumulate, and how reserved Credits are protected.' },
  '/privacy': { title: 'Privacy Policy | RemoveGreen', description: 'Learn how RemoveGreen handles local video processing, AI uploads, Google Sign-In, PayPal subscriptions, temporary files, and privacy requests.' },
  '/terms': { title: 'Terms of Service | RemoveGreen', description: 'Read the RemoveGreen terms for video processing, accounts, subscriptions, Credits, AI features, user content, and service limitations.' },
  '/refund': { title: 'Refund Policy | RemoveGreen', description: 'Review RemoveGreen refund information for new subscriptions, Credits usage, duplicate or unauthorized charges, and applicable consumer rights.' },
  '/blog': { title: 'Green Screen Video Guides and Tips | RemoveGreen', description: 'Practical guides for removing green screens, using chroma key, fixing green spill, and exporting transparent video.' },
  '/feedback': { title: 'Send Feedback | RemoveGreen', description: 'Tell us how RemoveGreen worked for your video and help us improve green screen removal.' },
  '/contact': { title: 'Contact RemoveGreen', description: 'Contact RemoveGreen for privacy requests, refunds, account support, legal notices, and service questions.' },
  '/account': { title: 'Account — RemoveGreen', description: 'Manage your RemoveGreen subscription, Credits, AI jobs, and account settings.' },
  '/admin/feedback': { title: 'Feedback Admin | RemoveGreen', description: 'Private RemoveGreen feedback administration.' },
};
const FAQS = [
  ['What video formats can I use?', 'You can upload MP4, MOV, and WebM videos up to 500MB. Remove Green Screen supports a video-first workflow at launch; JPG, PNG, and GIF are not supported as green-screen input.'],
  ['Does RemoveGreen upload my video?', 'Standard Chroma Key and ordinary previews remove green backgrounds in your browser and normally do not upload the video. AI Green Screen Cleanup is different: when you choose it, the video is uploaded for temporary processing.'],
  ['Can I export a transparent video for free?', 'Yes. Free users can export a transparent WebM up to 720p and 30 seconds with no watermark.'],
  ['What does AI Green Screen Cleanup cost?', 'AI Enhance shows the exact video duration and Credits cost before confirmation. It has no fixed duration limit and does not run automatically.'],
];
function Meta({ path }) { const meta = PAGE_META[path] || PAGE_META['/']; useEffect(() => { document.title = meta.title; const set = (name, content, attr='name') => { const matches = [...document.head.querySelectorAll(`meta[${attr}="${name}"]`)]; let el = matches[0]; matches.slice(1).forEach((duplicate) => duplicate.remove()); if (!el) { el = document.createElement('meta'); el.setAttribute(attr, name); document.head.appendChild(el); } el.setAttribute('content', content); }; set('description', meta.description); set('og:title', meta.title, 'property'); set('og:description', meta.description, 'property'); set('og:type', 'website', 'property'); set('og:image', 'https://removegreen.video/og-image.png', 'property'); set('twitter:card', 'summary_large_image'); set('twitter:image', 'https://removegreen.video/og-image.png'); let canonical = document.head.querySelector('link[rel="canonical"]'); if (!canonical) { canonical = document.createElement('link'); canonical.rel = 'canonical'; document.head.appendChild(canonical); } canonical.href = `https://removegreen.video${path === '/' ? '/' : path}`; const noindex = ['/account','/payment/success','/payment/cancel','/admin/feedback'].includes(path); set('robots', noindex ? 'noindex,nofollow' : 'index,follow'); let schema = document.head.querySelector('#removegreen-faq-schema'); if (schema) schema.remove(); if (['/','/remove-green-screen-from-video','/green-screen-video-remover','/chroma-key-online','/tools/video-background-changer'].includes(path)) { const faqItems = path === '/tools/video-background-changer' ? BACKGROUND_TOOL_FAQS : FAQS; schema = document.createElement('script'); schema.id = 'removegreen-faq-schema'; schema.type = 'application/ld+json'; schema.textContent = JSON.stringify({'@context':'https://schema.org','@type':'FAQPage',mainEntity:faqItems.map(([name,text])=>({'@type':'Question',name,acceptedAnswer:{'@type':'Answer',text}}))}); document.head.appendChild(schema); } const observer = new MutationObserver(() => { ['description','robots'].forEach((name) => { const matches = [...document.head.querySelectorAll(`meta[name="${name}"]`)]; matches.slice(1).forEach((duplicate) => duplicate.remove()); }); ['og:title','og:description','og:type','og:image'].forEach((property) => { const matches = [...document.head.querySelectorAll(`meta[property="${property}"]`)]; const el = matches[0]; matches.slice(1).forEach((duplicate) => duplicate.remove()); if (!el) return; const values = { 'og:title': meta.title, 'og:description': meta.description, 'og:type': 'website', 'og:image': 'https://removegreen.video/og-image.png' }; el.setAttribute('content', values[property]); }); }); observer.observe(document.head, { childList: true }); return () => observer.disconnect(); }, [path, meta]); return null; }
function profileInitials(user) {
  return (user?.name || user?.email || 'U').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function planLabel(plan) {
  return plan && plan !== 'free' ? plan.charAt(0).toUpperCase() + plan.slice(1) : 'Free';
}

const googleAuthSubscribers = new Set();
let googleAuthSetupPromise = null;
let googleAuthInitialized = false;
let activeGoogleAuthSubscriber = null;
let googleAuthBusySubscriber = null;

function ensureGoogleIdentity() {
  if (googleAuthSetupPromise) return googleAuthSetupPromise;
  googleAuthSetupPromise = new Promise((resolve, reject) => {
    const start = () => fetch('/api/auth/config').then((response) => response.json()).then((body) => {
      const clientId = body.data?.clientId;
      if (!clientId || !window.google?.accounts?.id) throw new Error('Google Sign-In is not configured.');
      if (!googleAuthInitialized) {
        window.google.accounts.id.initialize({
          client_id: clientId,
          ...(/Edg|Edge|Bing/i.test(navigator.userAgent) ? { ux_mode: 'popup' } : { ux_mode: 'redirect', login_uri: `${window.location.origin}/api/auth/google/redirect` }),
          callback: (response) => activeGoogleAuthSubscriber?.onCredential(response?.credential),
        });
        googleAuthInitialized = true;
      }
      resolve();
    }).catch(reject);
    const existing = document.querySelector('script[data-google-identity]');
    if (existing) {
      if (window.google?.accounts?.id) start();
      else existing.addEventListener('load', start, { once: true });
    } else {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.googleIdentity = 'true';
      script.onload = start;
      script.onerror = () => reject(new Error('Unable to load Google Sign-In.'));
      document.head.appendChild(script);
    }
  }).catch((error) => {
    googleAuthSetupPromise = null;
    throw error;
  });
  return googleAuthSetupPromise;
}

function GoogleLoginButton({ onSignedIn, onLoadingChange }) {
  const buttonRef = useRef(null);
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState('');
  const [profileOpen, setProfileOpen] = useState(false); const [authBusy, setAuthBusy] = useState(false);
  const authTimerRef = useRef(null);
  const authSubscriberRef = useRef(null);

  const loadProfile = (token) => fetch('/api/account', { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .then((response) => response.ok ? response.json() : null)
    .then((body) => {
      if (body?.data?.user) setProfile(body.data);
      else if (token) localStorage.removeItem('removegreen_token');
      return body?.data;
    });

  useEffect(() => {
    try { document.cookie = `removegreen_return_to=${encodeURIComponent(window.location.pathname + window.location.search)}; Path=/; Max-Age=600; Secure; SameSite=None`; } catch { /* best effort */ }
    const token = localStorage.getItem('removegreen_token');
    if (token) {
      loadProfile(token).catch(() => {});
    } else {
      fetch('/api/auth/session-token', { credentials: 'include', cache: 'no-store' })
        .then((response) => response.json())
        .then((body) => {
          if (body.data?.token) {
            localStorage.setItem('removegreen_token', body.data.token);
            return loadProfile(body.data.token);
          }
          return loadProfile(null);
        }).catch(() => {});
    }

    const subscriber = {
      onCredential: async (credential) => {
        if (!credential) return;
        try {
          const response = await fetch('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: credential }) });
          const result = await response.json();
          if (!response.ok || !result.data?.token) throw new Error(result.error?.message || 'Google Sign-In failed.');
          localStorage.setItem('removegreen_token', result.data.token);
          await loadProfile(result.data.token);
          window.clearTimeout(authTimerRef.current); authTimerRef.current = null;
          setAuthBusy(false); onLoadingChange?.(false); activeGoogleAuthSubscriber = null; googleAuthBusySubscriber = null;
          onSignedIn?.();
        } catch (authError) {
          setAuthBusy(false); onLoadingChange?.(false); activeGoogleAuthSubscriber = null; googleAuthBusySubscriber = null;
          setError(authError instanceof Error ? authError.message : 'Google Sign-In failed.');
        }
      },
    };
    googleAuthSubscribers.add(subscriber);
    authSubscriberRef.current = subscriber;
    ensureGoogleIdentity().catch((error) => setError(error instanceof Error ? error.message : 'Unable to load Google Sign-In.'));
    return () => {
      googleAuthSubscribers.delete(subscriber);
      if (authSubscriberRef.current === subscriber) authSubscriberRef.current = null;
      if (googleAuthBusySubscriber === subscriber) { googleAuthBusySubscriber = null; activeGoogleAuthSubscriber = null; }
    };
  }, []);

  const logout = async () => {
    const token = localStorage.getItem('removegreen_token');
    if (token) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    localStorage.removeItem('removegreen_token');
    setProfile(null);
    setProfileOpen(false);
    window.location.assign('/');
  };

  const beginGoogleLogin = () => {
    const subscriber = authSubscriberRef.current;
    if (!subscriber || authBusy || (googleAuthBusySubscriber && googleAuthBusySubscriber !== subscriber)) return;
    if (!window.google?.accounts?.id && !googleAuthSetupPromise) {
      setError('Google Sign-In is still loading. Please try again.');
      return;
    }
    setError(''); setAuthBusy(true); onLoadingChange?.(true); activeGoogleAuthSubscriber = subscriber; googleAuthBusySubscriber = subscriber;
    ensureGoogleIdentity().then(() => {
      if (activeGoogleAuthSubscriber !== subscriber) return;
      window.google.accounts.id.prompt();
      authTimerRef.current = window.setTimeout(() => {
        if (activeGoogleAuthSubscriber !== subscriber) return;
        activeGoogleAuthSubscriber = null; googleAuthBusySubscriber = null;
        setAuthBusy(false); onLoadingChange?.(false);
        setError('Google Sign-In was canceled or timed out. You can try again.');
      }, 10000);
    }).catch((error) => {
      activeGoogleAuthSubscriber = null; googleAuthBusySubscriber = null;
      setAuthBusy(false); onLoadingChange?.(false);
      setError(error instanceof Error ? error.message : 'Unable to start Google Sign-In.');
    });
  };

  if (profile?.user) {
    const user = profile.user;
    const plan = planLabel(user.plan);
    const credits = Number(profile.balance?.available ?? profile.balance?.balance ?? 0);
    return <span className="profile-menu-wrap">
      <button className="profile-trigger" type="button" aria-label="Open user profile" aria-expanded={profileOpen} onClick={() => setProfileOpen((open) => !open)}>
        {user.avatar_url ? <img src={user.avatar_url} alt="" /> : <span className="profile-initials">{profileInitials(user)}</span>}
        <span className={`membership-badge membership-${user.plan || 'free'}`}>{plan}</span>
      </button>
      {profileOpen && <div className="profile-card" role="dialog" aria-label="User profile">
        <div className="profile-card-head">
          {user.avatar_url ? <img src={user.avatar_url} alt="" /> : <span className="profile-avatar-large">{profileInitials(user)}</span>}
          <div><strong>{user.name || 'RemoveGreen member'}</strong><small>{user.email}</small></div>
        </div>
        <div className="profile-membership"><span>Membership</span><strong>{plan}</strong></div>
        <div className="profile-credits"><span>Available Credits</span><strong>{credits.toLocaleString()}</strong></div>
        <a className="profile-account-link" href="/account">Open account <span aria-hidden="true">→</span></a>
        <button className="profile-signout" type="button" onClick={logout}>Sign out</button>
      </div>}
    </span>;
  }
  return <span className="google-login-wrap"><button className={`custom-google-login ${authBusy ? 'is-loading' : ''}`} type="button" aria-label="Sign in with Google" aria-busy={authBusy} disabled={authBusy} onClick={beginGoogleLogin}>{authBusy ? <span className="google-button-spinner" aria-hidden="true" /> : <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><path fill="#4285F4" d="M21.35 12.27c0-.72-.06-1.42-.18-2.09H12v3.96h5.24a4.48 4.48 0 0 1-1.94 2.94v2.45h3.14c1.84-1.7 2.91-4.21 2.91-7.26Z"/><path fill="#34A853" d="M12 21.7c2.63 0 4.84-.87 6.45-2.35l-3.14-2.45c-.87.58-1.98.92-3.31.92-2.54 0-4.7-1.72-5.47-4.03H3.29v2.53A9.74 9.74 0 0 0 12 21.7Z"/><path fill="#FBBC05" d="M6.53 13.79a5.86 5.86 0 0 1 0-3.58V7.68H3.29a9.76 9.76 0 0 0 0 8.64l3.24-2.53Z"/><path fill="#EA4335" d="M12 6.18c1.43 0 2.71.49 3.72 1.45l2.79-2.79C16.84 3.25 14.63 2.3 12 2.3a9.74 9.74 0 0 0-8.71 5.38l3.24 2.53C7.3 7.9 9.46 6.18 12 6.18Z"/></svg>}<span>{authBusy ? 'Signing in…' : 'Sign in'}</span></button>{error && <span className="auth-error" role="status">{error}</span>}</span>;
}

export function Header() { const [menuOpen,setMenuOpen] = useState(false); const closeMenu=()=>setMenuOpen(false); return <header><a className="brand" href="/" aria-label="RemoveGreen home"><img className="brand-mark" src="/favicon-v4.png" alt="" aria-hidden="true" /> RemoveGreen</a><nav className="desktop-nav"><a href="/remove-green-screen-from-video">Tools</a><a href="/pricing">Pricing</a><a href="/docs/credits">Credits Guide</a><a href="/blog">Blog</a></nav><div className="header-actions"><GoogleLoginButton onSignedIn={() => window.location.assign(`/account${window.location.search}`)} /><a className="header-upload" href="/remove-green-screen-from-video">Upload Video</a><button className="menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={menuOpen} onClick={()=>setMenuOpen(v=>!v)}><span/><span/><span/></button></div>{menuOpen&&<nav className="mobile-nav"><a href="/remove-green-screen-from-video" onClick={closeMenu}>Tools</a><a href="/pricing" onClick={closeMenu}>Pricing</a><a href="/docs/credits" onClick={closeMenu}>Credits Guide</a><a href="/blog" onClick={closeMenu}>Blog</a><a href="/account?signin=1#signin" onClick={closeMenu}>Sign in with Google</a></nav>}</header>; }
function FAQ() { return <section className="content-section" id="faq"><span className="eyebrow">FAQ</span><h2>Clear answers before you start.</h2><div className="faq-list">{FAQS.map(([q,a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>; }

const HOMEPAGE_FAQS = [
  ['Is RemoveGreen free to use?', 'Yes. Standard Chroma Key processing is available without a subscription. The current Free plan includes transparent WebM export up to 720p and 30 seconds, with no watermark.'],
  ['Can I export a transparent video?', 'Yes. After removing the green screen, you can export a transparent WebM with an alpha channel. Free export is available up to 720p and 30 seconds; higher-resolution exports are available on paid plans.'],
  ['Does RemoveGreen upload my video?', 'Standard Chroma Key processing and ordinary previews are designed to run in your browser and normally do not upload the video. AI Green Screen Cleanup is different: choosing it uploads the video for temporary processing.'],
  ['Which video formats are supported?', 'You can upload MP4, MOV, or WebM video files up to 500MB.'],
  ['Can I replace the background?', 'Yes. In the background editor you can preview a solid color, image, or video behind the keyed subject, then export the composited result as an MP4.'],
  ['What is AI Enhance?', 'AI Enhance is an optional cleanup pass for difficult edges, hair, motion blur, and green spill. It requires sign-in and shows the duration and Credits cost before confirmation; there is no fixed duration limit.'],
];

function FAQFeatureIcon({ type }) {
  const paths = {
    privacy: <><path d="M12 3 19 6v5c0 4.6-2.8 8.1-7 10-4.2-1.9-7-5.4-7-10V6l7-3Z" /><path d="m8.5 12 2.2 2.2 4.8-5" /></>,
    simple: <><path d="M4 12h16M12 4v16" /><circle cx="12" cy="12" r="8" /></>,
    create: <><path d="M5 19 19 5M7 5h12v12" /><path d="M5 12V5h7" /></>,
  };
  return <span className="faq-feature-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{paths[type]}</svg></span>;
}

function FAQSection07() {
  const [openIndex, setOpenIndex] = useState(0);
  return <>
    <section className="landing-section faq-section07" id="faq" data-section="faq">
      <div className="faq-section07-grid">
        <div className="faq-section07-intro">
          <span className="eyebrow">QUESTIONS &amp; ANSWERS</span>
          <h2>Everything You Need to Know</h2>
          <p>Quick answers to help you get started with RemoveGreen.</p>
          <div className="faq-feature-list">
            <article><FAQFeatureIcon type="privacy" /><div><h3>Your Privacy Matters</h3><p>Standard removal is designed to run in your browser; AI processing is clearly identified before upload.</p></div></article>
            <article><FAQFeatureIcon type="simple" /><div><h3>Simple &amp; Easy</h3><p>Upload a supported video, adjust the key, preview the result, and export when it looks right.</p></div></article>
            <article><FAQFeatureIcon type="create" /><div><h3>Create Without Complicated Editing</h3><p>Use focused controls for green-screen removal and optional background replacement in one workflow.</p></div></article>
          </div>
        </div>
        <div className="faq-accordion" role="list">
          {HOMEPAGE_FAQS.map(([question, answer], index) => {
            const isOpen = openIndex === index;
            const panelId = `faq-panel-${index}`;
            return <article className={`faq-item07 ${isOpen ? 'is-open' : ''}`} key={question} role="listitem">
              <h3><button type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setOpenIndex(isOpen ? -1 : index)}><span>{question}</span><span className="faq-toggle" aria-hidden="true">+</span></button></h3>
              <div id={panelId} className="faq-answer07" role="region" aria-hidden={!isOpen}><p>{answer}</p></div>
            </article>;
          })}
        </div>
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: HOMEPAGE_FAQS.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })) }) }} />
    </section>
    <section className="final-cta07" aria-labelledby="final-cta07-title">
      <div className="final-cta07-glow" aria-hidden="true" />
      <div className="final-cta07-inner"><div><span className="eyebrow">READY TO CREATE?</span><h2 id="final-cta07-title">Your Next Video Starts Here.</h2><p>Remove the green screen and bring your creative ideas to life.</p></div><div className="final-cta07-action"><a className="final-cta07-button" href="/remove-green-screen-from-video">Upload Your Video <span aria-hidden="true">→</span></a><small>Start with browser-first Chroma Key processing. Free export limits apply.</small></div></div>
    </section>
  </>;
}

export function Footer() { return <footer><div><a className="brand" href="/">RemoveGreen</a><p>Browser-first green screen removal for video creators.</p></div><div className="footer-links"><a href="/pricing">Pricing</a><a href="/docs/credits">Credits Guide</a><a href="/blog">Blog</a><a href="/green-screen-video-remover">Green Screen Remover</a><a href="/feedback">Feedback</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/refund">Refunds</a><a href="/cookie-policy">Cookies</a><a href="/acceptable-use">Acceptable Use</a><a href="/disclaimer">Disclaimer</a><a href="/contact">Contact</a></div></footer>; }
function PartnerLinks() { return <section className="partner-links" aria-label="Partner links"><div className="partner-links-inner"><p className="partner-links-label">Partner Links</p><div className="partner-links-track"><a className="partner-link-card" href="https://submitaitools.org/removegreen-video/" target="_blank" rel="noopener noreferrer"><img src="https://submitaitools.org/static_submitaitools/images/submitaitools.png" alt="removegreen.video" style={{ borderRadius: '10px', width: '200px', height: '60px' }} /></a><a className="partner-link-card" href="https://thesaasdir.com/product/remove-green?ref=badge" target="_blank" rel="dofollow noopener noreferrer"><img src="https://thesaasdir.com/badge/remove-green.svg" alt="Featured on TheSaaSDir" width="160" height="44" /></a><a className="partner-link-card" href="https://saaslineup.com/product/remove-green?ref=badge" target="_blank" rel="dofollow noopener noreferrer"><img src="https://saaslineup.com/badge/remove-green.svg" alt="Featured on SaaSLineup" width="160" height="44" /></a><a className="partner-link-card" href="https://twelve.tools" target="_blank" rel="dofollow noopener noreferrer"><img src="https://twelve.tools/badge2-dark.svg" alt="Featured on Twelve Tools" width="148" height="40" /></a><a className="partner-link-card" href="https://altern.ai/ai/removegreen" target="_blank" rel="noopener noreferrer"><img src="https://data.altern.ai/alternbadge.png" alt="Featured on Altern" width="150" height="32" /></a><a className="partner-link-card" href="https://www.startupinspire.com" target="_blank" rel="noopener noreferrer"><img src="https://www.startupinspire.com/images/badge_1.svg" alt="Featured on Startup Inspire" /></a><a className="partner-link-card" href="https://www.toolbit.ai/ai-tool/removegreen-video?ref=embed" target="_blank" rel="dofollow noopener noreferrer" data-tb-secret="72164b2ef88d14dca98727618e44e5624b446d8f964fba70"><img src="https://cdn.toolbit.ai/external-share-img/dark-featured.svg" alt="Featured on Toolbit.ai - RemoveGreen" style={{ display: 'block', width: '250px', height: '76px' }} width="250" height="76" /></a><a className="partner-link-card" href="https://doforai.tools/" target="_blank" rel="dofollow noopener noreferrer"><img src="https://doforai.tools/badge/feature-badge-dark.webp" alt="Featured on doforai.tools" width="172" height="54" /></a><a className="partner-link-card" href="https://shinylaunch.com/product/removegreen" target="_blank" rel="noopener noreferrer"><img src="https://shinylaunch.com/assets/images/badge-dark.png" alt="Listed on ShinyLaunch" height="54" /></a><a className="partner-link-card" href="https://www.aiwizard.ai/" target="_blank" title="RemoveGreen on aiwizard"><img src="https://www.aiwizard.ai/badges/featured-on-aiwizard-light.svg" alt="RemoveGreen featured on aiwizard, the AI tools directory" width="250" height="54" /></a><a className="partner-link-card" href="https://founderkit.com">Founderkit</a><a className="partner-link-card" target="_blank" href="https://huntstartup.com"><img src="https://huntstartup.com/badge-dark.svg" alt="Hunt Startup" height="54" /></a><a className="partner-link-card" href="https://submitmysaas.com" target="_blank" title="Powered by SubmitMySaaS"><img src="https://submitmysaas.com/images/badges/powered-by-dark.png" alt="Powered by SubmitMySaaS" width="150" height="44" /></a><a className="partner-link-card" href="https://nextlaunch.io/projects/removegreen" target="_blank" title="Featured on Next Launch"><img src="https://nextlaunch.io/images/badges/nextlaunch-badge-dark.svg" alt="Featured on Next Launch" width="175" height="54" /></a><a className="partner-link-card" href="https://sharefast.co/?ref=rhs1zv0uejiebfl9" target="_blank" rel="noopener noreferrer"><img src="https://sharefast.co/sharefast-featured-badge.svg" alt="Featured on Share Fast" width="220" height="68" /></a></div></div></section>; }
function PricingPage() {
  const plans = [
    { name: 'Free', price: '$0', credits: '0 monthly Credits', audience: 'For trying the workflow', features: ['Browser-first Chroma Key', 'Transparent WebM up to 720p', 'Up to 30 seconds', 'No watermark'], href: '/remove-green-screen-from-video', label: 'Start Free' },
    { name: 'Starter', price: '$9.99', credits: '200 Credits / month', audience: 'For occasional exports', features: ['1080p WebM and MP4 exports', 'AI Enhance', 'Credits reset at month-end'], href: '/account?plan=starter&signin=1#signin', label: 'Choose Starter' },
    { name: 'Creator', price: '$24.99', credits: '1,000 Credits / month', audience: 'For regular creator workflows', features: ['1080p WebM and MP4 exports', 'AI Enhance', 'Credits reset at month-end'], href: '/account?plan=creator&signin=1#signin', label: 'Choose Creator', recommended: true },
    { name: 'Pro', price: '$49.99', credits: '2,000 Credits / month', audience: 'For frequent production work', features: ['1080p WebM and MP4 exports', 'AI Enhance', 'Credits reset at month-end'], href: '/account?plan=pro&signin=1#signin', label: 'Choose Pro' },
  ];
  const creditCards = [
    { title: 'Standard Chroma Key', detail: 'Remove a green background and preview the result in your browser.', basis: 'No Credits', example: 'Preview and ordinary processing = 0 Credits' },
    { title: 'Background Replacement', detail: 'Replace green with a color, image, or video, then export a finished background clip.', basis: '720p: 0 · 1080p: 2 Credits / 5 sec', example: '30 sec at 1080p = 12 Credits' },
    { title: 'AI Enhance', detail: 'Refine hair edges, green spill, and motion blur with optional AI processing.', basis: '13 Credits / 5 sec · max 60 sec', example: '10 sec AI Enhance = 26 Credits' },
  ];
  const creditRates = [
    ['Standard Chroma Key and previews', 'No Credits'],
    ['Background replacement preview', 'No Credits'],
    ['Transparent WebM, 720p, up to 30 sec', 'No Credits'],
    ['Transparent WebM, 1080p, up to 60 sec', '2 Credits per 5-second block'],
    ['Background MP4, 720p, up to 30 sec', 'No Credits'],
    ['Background MP4, 1080p, up to 30 sec', '2 Credits per 5-second block'],
    ['AI Enhance, no fixed duration limit', '13 Credits per 5-second block'],
  ];
  const comparisonRows = [
    ['Best for', 'Trying the workflow', 'Occasional exports', 'Regular creator work', 'Frequent production'],
    ['Monthly Credits', '0', '200', '1,000', '2,000'],
    ['Included export resolution', '720p', '720p + 1080p', '720p + 1080p', '720p + 1080p'],
    ['AI Enhance', 'Not included', 'Available with Credits', 'Available with Credits', 'Available with Credits'],
    ['Video limits', '30 sec free export', '30 sec MP4 · 60 sec 1080p WebM', '30 sec MP4 · 60 sec 1080p WebM', '30 sec MP4 · 60 sec 1080p WebM'],
  ];
  const pricingFaqs = [
    ['Can I use RemoveGreen for free?', 'Yes. Standard Chroma Key, previews, background replacement, and transparent WebM export up to 720p and 30 seconds are available without a subscription or Credits.'],
    ['How do Credits work?', 'Paid 1080p exports use 2 Credits per 5-second block. AI Enhance uses 13 Credits per 5-second block. The exact cost is shown before a paid operation starts.'],
    ['When do monthly Credits expire?', 'Monthly Credits are valid during the current calendar month and reset at the start of the next month. Unused Credits do not roll over.'],
    ['What happens if I buy or upgrade during the month?', 'Credits purchased or granted during the same month are added to your existing balance. For example, buying Starter and then Creator in one month adds both allowances. At the next month rollover, the previous balance expires and the current active plan allowance is issued.'],
    ['Do unused Credits roll over?', 'No. Unused monthly Credits expire at month-end. Credits reserved for an active processing job are protected until that job completes or fails.'],
    ['Can I cancel my subscription anytime?', 'Yes. You can cancel any time. Your paid access continues through the current paid period and the subscription will not renew.'],
    ['What happens if video processing fails?', 'Reserved Credits are released when a queued or processing export or AI job fails.'],
    ['Can I get a refund?', 'New subscriptions may be eligible for a refund within 24 hours. The current Refund Policy also considers Credits used, duplicate charges, system errors, and applicable consumer rights.'],
  ];
  return <>
    <section className="pricing-hero page-hero"><span className="eyebrow">PRICING</span><h1>Simple Pricing. More Creative Freedom.</h1><p>Start free with green screen removal. Upgrade when you need higher-resolution exports and AI-powered cleanup.</p></section>
    <section className="pricing-plans" aria-labelledby="pricing-plans-title"><div className="pricing-section-heading"><span className="eyebrow">CHOOSE YOUR PLAN</span><h2 id="pricing-plans-title">A clear path from first test to full workflow.</h2></div><div className="pricing-grid">{plans.map((plan) => <article className={`price-card ${plan.recommended ? 'popular' : ''}`} key={plan.name}>{plan.recommended && <b className="popular-label">Recommended</b>}<div className="price-card-top"><h3>{plan.name}</h3><span className="price-audience">{plan.audience}</span></div><strong>{plan.price}<small>{plan.name === 'Free' ? '' : '/ month'}</small></strong><p className="price-credits">{plan.credits}</p><ul>{plan.features.map((feature) => <li key={feature}>{feature}</li>)}</ul><PlanCheckoutButton key={plan.name} plan={plan} source="pricing" className="primary-button">{plan.label} <span aria-hidden="true">→</span></PlanCheckoutButton></article>)}</div></section>
    <section className="credit-section content-section" aria-labelledby="credits-title"><div className="pricing-section-heading"><span className="eyebrow">CREDITS</span><h2 id="credits-title">Know Exactly What Your Credits Can Do.</h2><p>See how Credits are used for different video processing tasks.</p></div><div className="credit-card-grid">{creditCards.map((card) => <article className="credit-info-card" key={card.title}><span className="credit-card-index">0{creditCards.indexOf(card) + 1}</span><h3>{card.title}</h3><p>{card.detail}</p><dl><div><dt>Billing basis</dt><dd>{card.basis}</dd></div><div className="credit-example"><dt>Example calculation</dt><dd><strong>{card.example}</strong></dd></div></dl></article>)}</div><details className="credit-rates-disclosure"><summary>View All Credit Rates <span aria-hidden="true">↓</span></summary><div className="credit-rates-table"><div className="credit-rate-row credit-rate-header"><span>Operation</span><span>Credits</span></div>{creditRates.map(([operation, rate]) => <div className="credit-rate-row" key={operation}><span>{operation}</span><strong>{rate}</strong></div>)}</div></details></section>
    <section className="credit-policy-section content-section" aria-labelledby="credit-policy-title"><div className="pricing-section-heading"><span className="eyebrow">MONTHLY CREDIT POLICY</span><h2 id="credit-policy-title">Credits are for the current calendar month.</h2><p>Unused monthly Credits expire at month-end. Your active plan is checked at the start of the next month and its allowance is issued for that month.</p></div><div className="credit-policy-grid"><article><strong>During the month</strong><p>New purchases and upgrades add Credits to your existing balance. Starter followed by Creator adds 200 + 1,000 Credits in the same month.</p></article><article><strong>At month-end</strong><p>Unused monthly Credits expire. Credits reserved for an active job remain protected until the job finishes or fails.</p></article><article><strong>At the next rollover</strong><p>Your current active plan determines the new monthly allowance: Starter 200, Creator 1,000, or Pro 2,000 Credits.</p></article></div><a className="text-link" href="/docs/credits">Read the full Credits Guide →</a></section>
    <section className="compare-section content-section" aria-labelledby="compare-title"><div className="pricing-section-heading"><span className="eyebrow">COMPARE PLANS</span><h2 id="compare-title">Find the Right Plan for Your Workflow.</h2><p>Choose the plan that fits how often you create.</p></div><div className="plan-compare-wrap"><table className="plan-compare"><thead><tr><th scope="col">Plan detail</th>{plans.map((plan) => <th scope="col" key={plan.name}>{plan.name}</th>)}</tr></thead><tbody>{comparisonRows.map(([label, ...values]) => <tr key={label}><th scope="row">{label}</th>{values.map((value, index) => <td key={`${label}-${index}`}>{value}</td>)}</tr>)}</tbody></table></div></section>
    <section className="pricing-faq content-section" aria-labelledby="pricing-faq-title"><div className="pricing-section-heading"><span className="eyebrow">PRICING FAQ</span><h2 id="pricing-faq-title">Frequently Asked Questions</h2></div><div className="faq-list">{pricingFaqs.map(([question, answer], index) => <details key={question} open={index === 0}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
    <section className="pricing-final-cta final-cta07" aria-labelledby="pricing-final-cta-title"><div className="final-cta07-glow" aria-hidden="true" /><div className="final-cta07-inner"><div><span className="eyebrow">READY TO CREATE?</span><h2 id="pricing-final-cta-title">Start Creating for Free.</h2><p>Remove green backgrounds and create videos with the tools you need.</p></div><div className="final-cta07-action"><a className="final-cta07-button" href="/remove-green-screen-from-video">Upload Your Video <span aria-hidden="true">→</span></a><small>No credit card required to get started.</small></div></div></section>
    <Footer />
  </>;
}
function CreditsGuidePage() {
  return <>
    <section className="page-hero"><span className="eyebrow">USER GUIDE / CREDITS</span><h1>How monthly Credits work.</h1><p>A clear guide to monthly allowances, same-month upgrades, expiry, and reserved Credits.</p></section>
    <article className="legal-card credits-guide-card">
      <h2>Monthly allowance</h2><p>Paid plans include a monthly Credits allowance: Starter includes 200, Creator includes 1,000, and Pro includes 2,000. Standard Chroma Key processing and free 720p exports do not require Credits.</p>
      <h2>Credits expire at month-end</h2><p>Monthly Credits are valid during the current calendar month. At the start of the next month, unused monthly Credits expire and the system issues the allowance for your current active plan.</p>
      <h2>Purchases and upgrades accumulate</h2><p>If you buy or upgrade during the same month, the new allowance is added to your existing balance. For example, Starter followed by Creator gives you 200 + 1,000 Credits during that month.</p>
      <h2>What happens during rollover?</h2><ol><li>Unused available monthly Credits from the previous month expire.</li><li>Credits reserved for an active processing job remain protected.</li><li>Your current active membership is checked.</li><li>The matching monthly allowance is issued for the new month.</li></ol>
      <h2>Processing costs</h2><p>1080p exports use 2 Credits per 5-second block. AI Enhance uses 13 Credits per 5-second block. The exact cost appears before a paid operation starts. If a queued or processing job fails, its reserved Credits are released.</p>
      <p><strong>Important:</strong> Credits do not roll over between months. A same-month purchase or upgrade is the exception: it adds to the current month’s balance.</p>
    </article>
    <section className="content-section"><h2>Review the plans</h2><p>Compare allowances and export limits on the Pricing page.</p><a className="primary-button" href="/pricing">View Pricing and Credits <span aria-hidden="true">→</span></a></section>
    <Footer />
  </>;
}

function renderLegalInline(text) {
  const parts = [];
  const pattern = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^\)]+\))/;
  let rest = text;
  while (rest) {
    const match = rest.match(pattern);
    if (!match) { parts.push(rest); break; }
    if (match.index) parts.push(rest.slice(0, match.index));
    const token = match[0];
    if (token.startsWith('**')) parts.push(<strong key={parts.length}>{token.slice(2, -2)}</strong>);
    else { const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/); parts.push(<a key={parts.length} href={link[2]}>{link[1]}</a>); }
    rest = rest.slice(match.index + token.length);
  }
  return parts;
}

function LegalMarkdown({ source }) {
  const blocks = [];
  let list = [];
  const flush = () => { if (list.length) { blocks.push(<ul key={`legal-list-${blocks.length}`}>{list}</ul>); list = []; } };
  source.split(/\r?\n/).forEach((line) => {
    if (!line.trim()) { flush(); return; }
    if (line.startsWith('# ')) { flush(); blocks.push(<h1 key={blocks.length}>{renderLegalInline(line.slice(2))}</h1>); return; }
    if (line.startsWith('## ')) { flush(); blocks.push(<h2 key={blocks.length}>{renderLegalInline(line.slice(3))}</h2>); return; }
    if (line.startsWith('### ')) { flush(); blocks.push(<h3 key={blocks.length}>{renderLegalInline(line.slice(4))}</h3>); return; }
    if (line.startsWith('- ')) { list.push(<li key={list.length}>{renderLegalInline(line.slice(2))}</li>); return; }
    flush(); blocks.push(<p key={blocks.length}>{renderLegalInline(line.replace(/\s+$/, ''))}</p>);
  });
  flush();
  return <article className="legal-card legal-document">{blocks}</article>;
}

function LegalPage({ type }) {
  const docs = { privacy: ['Privacy Policy', 'privacy-policy-en.md'], terms: ['Terms of Service', 'terms-en.md'], refund: ['Refund Policy', 'refund-policy-en.md'], 'cookie-policy': ['Cookie Policy', 'cookie-policy-en.md'], 'acceptable-use': ['Acceptable Use Policy', 'acceptable-use-policy-en.md'], disclaimer: ['Disclaimer', 'disclaimer-en.md'], contact: ['Contact', 'contact-en.md'] };
  const [title, file] = docs[type] || docs.privacy;
  const [source, setSource] = useState('Loading legal document…');
  useEffect(() => { fetch(`/legal/${file}`).then((response) => response.ok ? response.text() : Promise.reject(new Error('legal document unavailable'))).then(setSource).catch(() => setSource('This legal document is temporarily unavailable. Please contact support@removegreen.video.')); }, [file]);
  return <><section className="page-hero"><span className="eyebrow">LEGAL / REVIEWED DRAFT</span><h1>{title}</h1><p>Read the current RemoveGreen policy and contact information for this service.</p></section><LegalMarkdown source={source} /><Footer /></>;
}
function useRestoredVideo(setFile, setError) {
  useEffect(() => {
    let active = true;
    loadVideoDraft().then((draft) => {
      if (active && draft) setFile((current) => current || draft);
    }).catch(() => {
      if (active) setError?.('Your previous video could not be restored. Please upload it again.');
    });
    return () => { active = false; };
  }, [setFile, setError]);
}

function persistUpload(setFile, setError, file, error) {
  setError(error || '');
  if (!file) return;
  setFile(file);
  saveVideoDraft(file).catch(() => {
    setError('Video loaded, but this browser could not save a local recovery copy.');
  });
}

const BACKGROUND_TOOL_FAQS = [
  ['What backgrounds can I use?', 'You can replace the keyed green screen with a solid color, a JPG, PNG, or WebP image, or an MP4 or WebM background video. The background file is selected after your source video is loaded.'],
  ['Which source videos are supported?', 'The upload tool accepts MP4, MOV, and WebM videos up to 500MB. The source video needs a visible green screen for the Chroma Key replacement workflow.'],
  ['Can I export a video with the new background?', 'Yes. Background replacement exports use the server H.264 MP4 workflow. The current export limit is 30 seconds; 720p is the free export tier, while 1080p uses Credits in five-second blocks.'],
  ['Does background replacement use AI?', 'No. The standard workflow uses browser-first Chroma Key controls and composites the selected background behind the keyed subject. AI Enhance is a separate optional edge-cleanup path and is not required for background replacement.'],
  ['Can I preview the background before exporting?', 'Yes. After you choose a solid color, image, or video background, the editor previews the composite and keeps the Chroma Key controls available for Strength, Edge, Spill Removal, and color picking.'],
  ['Can I export a transparent video here?', 'This page is for replacing the background with a solid color, image, or video. For a transparent WebM export, use the Remove Green Screen tool instead.'],
];

function BackgroundToolFaq() {
  return <section className="content-section background-faq-section" id="background-faq">
    <span className="eyebrow">FAQ</span>
    <h2>Video background replacement questions.</h2>
    <div className="faq-list">{BACKGROUND_TOOL_FAQS.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
  </section>;
}

function BackgroundToolContent() {
  return <>
    <section className="content-section background-intro-section">
      <span className="eyebrow">BACKGROUND REPLACEMENT</span>
      <h2>Change the scene without rebuilding the shot.</h2>
      <p>RemoveGreen separates the subject from a green screen, then places a new background behind it in the editor. Adjust the key before you export so the replacement matches the edges and lighting of your footage.</p>
      <div className="background-type-grid">
        <article><span className="background-type-mark">SOLID</span><h3>Solid color</h3><p>Choose a color with the picker or enter a custom HEX value for clean product, tutorial, and social backgrounds.</p></article>
        <article><span className="background-type-mark">IMAGE</span><h3>Still image</h3><p>Upload a JPG, PNG, or WebP image and choose how it fits behind the keyed subject.</p></article>
        <article><span className="background-type-mark">VIDEO</span><h3>Background video</h3><p>Upload an MP4 or WebM clip for a moving scene. The editor synchronizes the background preview to the foreground.</p></article>
      </div>
    </section>
    <section className="content-section background-how-section" id="how-background-replacement-works">
      <span className="eyebrow">HOW IT WORKS</span>
      <h2>From green screen to a new background in four steps.</h2>
      <ol className="background-how-list">
        <li><b>Upload your source video</b><span>Use an MP4, MOV, or WebM file up to 500MB.</span></li>
        <li><b>Refine the Chroma Key</b><span>Adjust Strength, Edge, Spill Removal, or pick a different key color from the preview.</span></li>
        <li><b>Choose a background</b><span>Select Solid, Image, or Video and preview the composite in the editor.</span></li>
        <li><b>Export an MP4</b><span>Sign in to start the H.264 export. 720p is the free tier; 1080p is charged in Credits.</span></li>
      </ol>
    </section>
    <section className="content-section related-tools-section" aria-labelledby="related-tools-title">
      <span className="eyebrow">CONTINUE YOUR WORKFLOW</span>
      <h2 id="related-tools-title">Choose the next step for your video.</h2>
      <div className="related-tools-grid">
        <a href="/chroma-key-online"><b>Chroma Key Online</b><span>Fine-tune key color, edge, and spill controls before exporting.</span><em>Open tool →</em></a>
        <a href="/pricing"><b>Pricing &amp; Credits</b><span>Review current export limits and the Credits cost for 1080p MP4.</span><em>View pricing →</em></a>
      </div>
    </section>
    <BackgroundToolFaq />
    <section className="final-cta07 background-tool-final-cta" aria-labelledby="background-final-cta-title">
      <div className="final-cta07-glow" aria-hidden="true" />
      <div className="final-cta07-inner"><div><span className="eyebrow">READY TO CREATE?</span><h2 id="background-final-cta-title">Your Next Video Starts Here.</h2><p>Remove the green screen and bring your creative ideas to life.</p></div><div className="final-cta07-action"><a className="final-cta07-button" href="#video-background-upload">Upload Video <span aria-hidden="true">→</span></a><small>MP4, MOV, or WebM · Up to 500MB · 720p MP4 is free up to 30 seconds.</small></div></div>
    </section>
  </>;
}

function SeoToolPage({ path }) {
  const data = {
    '/remove-green-screen-from-video': ['Remove Green Screen From Video Online', 'Remove green screen from video with browser-first Chroma Key controls.', 'Upload a clip, remove green, then export transparent video.'],
    '/green-screen-video-remover': ['Green Screen Video Remover', 'Remove green backgrounds from creator footage and export a transparent WebM or MP4.', 'Keep the workflow focused from upload to export.'],
    '/chroma-key-online': ['Chroma Key Online', 'Pick a green color, adjust strength and edges, remove spill, and preview the result online.', 'Tune the key without sending standard processing to the cloud.'],
    '/tools/video-background-changer': ['Video Background Changer – Replace Video Background Online', 'Replace a green-screen video background with a solid color, image, or video while keeping Chroma Key controls in the same workflow.', 'Upload a source video, choose a background, preview the composite, and export an H.264 MP4.'],
  }[path];
  const isBackgroundTool = path === '/tools/video-background-changer';
  useEffect(() => {
    if (!isBackgroundTool) return undefined;
    document.body.classList.add('background-tool-active');
    return () => document.body.classList.remove('background-tool-active');
  }, [isBackgroundTool]);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  useRestoredVideo(setFile, setError);
  return <>
    <section className={`page-hero ${isBackgroundTool ? 'background-tool-hero' : ''}`} id={isBackgroundTool ? 'video-background-upload' : undefined}>
      <span className="eyebrow">{isBackgroundTool ? 'VIDEO BACKGROUND CHANGER' : 'ONLINE VIDEO TOOL'}</span>
      <h1>{data[0]}</h1>
      <p>{data[1]} {data[2]}</p>
      {!file && <Upload onFile={(f, e) => persistUpload(setFile, setError, f, e)} error={error} large />}
    </section>
    {file ? <Editor file={file} editorMode={isBackgroundTool ? 'background' : 'remover'} onReset={() => { setFile(null); clearVideoDraft(); sessionStorage.removeItem('removegreen-background-draft'); }} onReplaceFile={(nextFile) => persistUpload(setFile, setError, nextFile, '')} /> : isBackgroundTool ? <BackgroundToolContent /> : <><section className="content-section"><h2>How it works</h2><p>Upload an MP4, MOV, or WebM video, let RemoveGreen detect the green, refine Strength, Edge, and Spill Removal, then preview Original or Removed before export.</p></section><FAQ /></>}
    <Footer />
  </>;
}
function HowItWorks() {
  useEffect(() => {
    const video = document.querySelector('#how-it-works video');
    if (!video) return undefined;
    video.muted = true;
    video.play().catch(() => {});
    return undefined;
  }, []);
  const steps = [
    { number: '01', title: 'Upload Your Video', description: 'Upload your green screen footage and start to remove green backgrounds directly in your browser.', visual: <figure className="how-shot how-upload-shot"><img src="/how-it-works/upload-surface.png" alt="Real RemoveGreen upload area with Upload Video, drag-and-drop, and supported video formats" /><figcaption>REAL UPLOAD SURFACE</figcaption></figure> },
    { number: '02', title: 'Remove & Refine', description: 'Adjust keying settings to remove green edges and preview your results. Use AI Enhance when you need extra help with difficult details.', visual: <figure className="how-shot"><img src="/how-it-works/editor-focus.png" alt="Real RemoveGreen editor showing the video preview, Green Screen Controls, Strength, Edge, Spill Removal, and Transparent Preview" /><figcaption>REAL EDITOR CONTROLS</figcaption></figure> },
    { number: '03', title: 'Export Your Result', description: 'Export a transparent WebM after you remove green, or create a video with a new background scene.', visual: <figure className="how-shot how-transparent-shot"><div className="how-checkerboard" aria-hidden="true" /><video src="/hero-upload-after.webm" muted loop playsInline autoPlay preload="metadata" aria-label="Verified transparent WebM preview over a checkerboard" /><figcaption>VERIFIED TRANSPARENT WEBM</figcaption></figure>},
  ];
  return <section className="landing-section how-section" id="how-it-works" data-section="how-it-works"><div className="section-intro how-intro"><span className="eyebrow">HOW IT WORKS</span><h2>From Green Screen to Ready-to-Use Video</h2><p>Remove green backgrounds, refine the edges, and export your video in three simple steps.</p></div><div className="how-step-grid">{steps.map(({ number, title, description, visual }) => <article className="how-step" key={number}><div className="how-step-top"><span className="how-step-number">{number}</span><span className="how-step-line" aria-hidden="true" /></div>{visual}<h3>{title}</h3><p>{description}</p>{number === '01' && <span className="how-note">Browser-first standard processing</span>}{number === '02' && <span className="how-note">AI Enhance is optional</span>}{number === '03' && <span className="how-note">Free 720p · No watermark</span>}</article>)}</div><div className="how-footer"><span>Ready to start with your own footage?</span><a className="feature-cta" href="/remove-green-screen-from-video">Try It Now <span>→</span></a></div></section>;
}
function FeatureKeyedPreview({ src, label }) { const videoRef = useRef(null); const canvasRef = useRef(null); const previousAlphaRef = useRef(null); useEffect(() => { const video = videoRef.current; const canvas = canvasRef.current; if (!video || !canvas) return undefined; const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true }); let frameId; const draw = () => { if (video.readyState >= 2 && video.videoWidth) { if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; } ctx.drawImage(video, 0, 0, canvas.width, canvas.height); const processed = keyFrame(cloneImageData(ctx.getImageData(0, 0, canvas.width, canvas.height)), { r: 34, g: 197, b: 94 }, { strength: 62, edge: 28, spill: 35 }); previousAlphaRef.current = stabilizeAlpha(processed, previousAlphaRef.current); ctx.putImageData(processed, 0, 0); } frameId = requestAnimationFrame(draw); }; video.muted = true; video.play().catch(() => {}); frameId = requestAnimationFrame(draw); return () => cancelAnimationFrame(frameId); }, []); return <div className="feature-keyed-stage"><Checkerboard /><video ref={videoRef} src={src} autoPlay muted loop playsInline preload="metadata" aria-hidden="true" /><canvas ref={canvasRef} aria-label={label} /><span className="feature-keyed-status">REAL-TIME KEY</span></div>; }
function FeatureAIComparison() {
  const standardRef = useRef(null);
  const aiRef = useRef(null);
  useEffect(() => {
    const standard = standardRef.current;
    const ai = aiRef.current;
    if (!standard || !ai) return undefined;
    let stopped = false;
    let started = false;
    let syncTimer = null;
    let correcting = false;
    const playReadyVideos = () => {
      if (stopped) return Promise.resolve();
      const ready = [standard, ai].filter((video) => video.readyState >= 2 && video.error === null);
      if (!ready.length) return Promise.resolve();
      return Promise.all(ready.map((video) => video.play()));
    };
    const start = () => {
      if (stopped || started || standard.readyState < 3 || ai.readyState < 3) return;
      started = true;
      standard.currentTime = 0;
      ai.currentTime = 0;
      playReadyVideos().catch(() => { started = false; });
    };
    const reset = async () => {
      if (stopped || correcting) return;
      correcting = true;
      standard.pause();
      ai.pause();
      if (standard.readyState >= 1) standard.currentTime = 0;
      if (ai.readyState >= 1) ai.currentTime = 0;
      started = false;
      await new Promise((resolve) => window.setTimeout(resolve, 80));
      correcting = false;
      start();
    };
    const syncAtSafeBoundary = () => {
      if (stopped || !started || correcting || standard.paused || ai.paused) return;
      const commonDuration = Math.min(standard.duration || Infinity, ai.duration || Infinity);
      if (standard.ended || ai.ended || standard.currentTime >= commonDuration - 0.08 || ai.currentTime >= commonDuration - 0.08) {
        reset();
        return;
      }
      // Do not seek the VP9 Alpha stream on every animation frame. A small
      // duration difference is harmless; continuous seeking stalls Chromium's
      // transparent WebM decoder after a loop or two.
      if (Math.abs(ai.currentTime - standard.currentTime) > 0.35 && ai.readyState >= 3) {
        ai.currentTime = standard.currentTime;
      }
    };
    const resume = () => { if (document.visibilityState === 'visible') playReadyVideos(); };
    standard.autoplay = true;
    ai.autoplay = true;
    standard.loop = false;
    ai.loop = false;
    standard.muted = true;
    ai.muted = true;
    standard.playsInline = true;
    ai.playsInline = true;
    standard.addEventListener('loadeddata', start);
    ai.addEventListener('loadeddata', start);
    standard.addEventListener('canplay', start);
    ai.addEventListener('canplay', start);
    standard.addEventListener('ended', reset);
    ai.addEventListener('ended', reset);
    document.addEventListener('visibilitychange', resume);
    start();
    const startupTimer = window.setTimeout(start, 0);
    const retryTimer = window.setInterval(() => {
      if (!started) start();
      else if (standard.paused || ai.paused) playReadyVideos().catch(() => {});
    }, 500);
    syncTimer = window.setInterval(syncAtSafeBoundary, 250);
    return () => {
      stopped = true;
      window.clearTimeout(startupTimer);
      window.clearInterval(retryTimer);
      if (syncTimer) window.clearInterval(syncTimer);
      standard.pause();
      ai.pause();
      standard.removeEventListener('loadeddata', start);
      ai.removeEventListener('loadeddata', start);
      standard.removeEventListener('canplay', start);
      ai.removeEventListener('canplay', start);
      standard.removeEventListener('ended', reset);
      ai.removeEventListener('ended', reset);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  return <div className="feature-ai-stage">
    <div className="feature-ai-pane"><div className="feature-ai-checkerboard" aria-hidden="true" /><video ref={standardRef} autoPlay muted playsInline preload="auto" aria-label="Standard background removal result"><source src="/21e70d3b-e0ad-43ff-8c23-31129a3cf0f2.webm" type="video/webm; codecs=vp9" /><source src="/homepage-ai-standard.mp4" type="video/mp4" /></video><span>STANDARD</span></div>
    <div className="feature-ai-pane"><div className="feature-ai-checkerboard" aria-hidden="true" /><video ref={aiRef} autoPlay muted playsInline preload="auto" aria-label="AI enhanced background removal result"><source src="/video_2026-10-21_22-51-50-ai-enhanced-transparent.webm" type="video/webm; codecs=vp9,opus" /><source src="/homepage-ai-enhanced.mp4" type="video/mp4" /></video><span>AI ENHANCED</span></div>
    <b className="feature-ai-focus">HAIR + SHOULDER EDGE</b>
  </div>;
}
function FeatureSceneCard() {
  const scenes = {
    beach: { src: '/homepage-beach-composite.mp4', label: 'BEACH SCENE', aria: 'Creator video composited into a dynamic beach background' },
    office: { src: '/homepage-office-composite.mp4', label: 'OFFICE SCENE', aria: 'Creator video composited into a bright modern office background' },
    solid: { src: '/homepage-solid-composite.mp4', label: 'SOLID COLOR', aria: 'Creator video composited over a light gray solid background' },
  };
  const [scene, setScene] = useState('beach');
  const [activeSlot, setActiveSlot] = useState(0);
  const [fadingSlot, setFadingSlot] = useState(null);
  const [loadError, setLoadError] = useState('');
  const videosRef = useRef([null, null]);
  const activeSlotRef = useRef(0);
  const displayedSceneRef = useRef('beach');
  const switchIdRef = useRef(0);
  const pendingRef = useRef(null);
  const fadeTimerRef = useRef(null);

  const cancelPending = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    pending.video.removeEventListener('loadeddata', pending.onLoadedData);
    pending.video.removeEventListener('canplay', pending.onCanPlay);
    pending.video.removeEventListener('seeked', pending.onSeeked);
    pending.video.removeEventListener('error', pending.onError);
    if (pending.rafId) cancelAnimationFrame(pending.rafId);
    pendingRef.current = null;
  };

  useEffect(() => {
    const first = videosRef.current[0];
    if (!first) return undefined;
    first.muted = true;
    first.play().catch(() => {});
    return () => {
      cancelPending();
      if (fadeTimerRef.current) window.clearTimeout(fadeTimerRef.current);
    };
  }, []);

  const selectScene = (nextScene) => {
    if (nextScene === displayedSceneRef.current && !pendingRef.current) return;
    const switchId = ++switchIdRef.current;
    cancelPending();
    if (fadeTimerRef.current) window.clearTimeout(fadeTimerRef.current);

    const renderedSlot = videosRef.current.findIndex((video) => video && Number.parseFloat(getComputedStyle(video).opacity) > 0.5);
    if (renderedSlot >= 0) activeSlotRef.current = renderedSlot;
    const current = videosRef.current[activeSlotRef.current];
    const nextSlot = activeSlotRef.current === 0 ? 1 : 0;
    const nextVideo = videosRef.current[nextSlot];
    if (!current || !nextVideo) return;
    const resumeTime = Number.isFinite(current.currentTime) ? current.currentTime : 0;
    const shouldPlay = !current.paused;

    nextVideo.pause();
    nextVideo.src = scenes[nextScene].src;
    nextVideo.preload = 'auto';
    nextVideo.muted = true;
    nextVideo.playsInline = true;
    nextVideo.__removeGreenResumeTime = resumeTime;

    const commit = () => {
      if (switchId !== switchIdRef.current) return;
      const oldVideo = videosRef.current[activeSlotRef.current];
      const oldSlot = activeSlotRef.current;
      pendingRef.current = null;
      activeSlotRef.current = nextSlot;
      displayedSceneRef.current = nextScene;
      setScene(nextScene);
      setLoadError('');
      setActiveSlot(nextSlot);
      setFadingSlot(oldSlot);
      nextVideo.play().catch(() => {});
      fadeTimerRef.current = window.setTimeout(() => {
        if (switchId !== switchIdRef.current) return;
        oldVideo?.pause();
        setFadingSlot(null);
        // Keep the previous buffer mounted. It remains a safe fallback and can be reused on the next switch.
      }, 920);
    };
    const onError = () => {
      if (switchId !== switchIdRef.current) return;
      cancelPending();
      nextVideo.pause();
      nextVideo.removeAttribute('src');
      nextVideo.load();
      setLoadError('Scene preview could not be loaded. The current scene is still playing.');
    };
    const onSeeked = () => {
      if (typeof nextVideo.requestVideoFrameCallback === 'function') nextVideo.requestVideoFrameCallback(commit);
      else requestAnimationFrame(() => requestAnimationFrame(commit));
    };
    let seekStarted = false;
    const onLoadedData = () => {
      if (switchId !== switchIdRef.current || seekStarted) return;
      seekStarted = true;
      const targetTime = Math.min(resumeTime, Math.max(0, nextVideo.duration - 0.05));
      try {
        nextVideo.currentTime = targetTime;
      } catch {
        return;
      }
      if (Math.abs(nextVideo.currentTime - targetTime) < 0.03) onSeeked();
      else nextVideo.addEventListener('seeked', onSeeked, { once: true });
    };
    const onCanPlay = () => {
      if (nextVideo.readyState >= 2) onLoadedData();
    };
    pendingRef.current = { video: nextVideo, onLoadedData, onCanPlay, onSeeked, onError };
    nextVideo.addEventListener('loadeddata', onLoadedData, { once: true });
    nextVideo.addEventListener('canplay', onCanPlay, { once: true });
    nextVideo.addEventListener('error', onError, { once: true });
    nextVideo.load();
    if (nextVideo.readyState >= 2) onLoadedData();
  };

  return <div className="feature-card feature-card-large"><div className="feature-media feature-media-scene" aria-live="polite" aria-busy={Boolean(pendingRef.current)}>
    {[0, 1].map((slot) => <video key={slot} ref={(element) => { videosRef.current[slot] = element; }} className={`feature-scene-video${fadingSlot === slot ? ' scene-wipe-out' : ''}`} src={slot === 0 ? scenes.beach.src : undefined} style={{ position: 'absolute', inset: 0, opacity: activeSlot === slot || fadingSlot === slot ? 1 : 0, transition: 'none', zIndex: fadingSlot === slot ? 2 : 1 }} muted playsInline preload={slot === 0 ? 'auto' : 'none'} aria-hidden={activeSlot !== slot} loop aria-label={scenes[scene].aria} />)}
    <span className="feature-media-tag">{scenes[scene].label}</span>
    {loadError && <span className="feature-scene-error" role="status">{loadError}</span>}
  </div><div className="feature-card-copy"><div><span className="feature-kicker">01 / BACKGROUND REPLACEMENT</span><h3>Replace Video Background</h3><p>Place a real person into a dynamic seaside scene after you remove green, or choose a solid color, image, or video background in the editor.</p><div className="feature-option-row" aria-label="Background options">{Object.entries({ beach: 'Beach', office: 'Office', solid: 'Solid Color' }).map(([value, label]) => <button key={value} type="button" className={`feature-option ${scene === value ? 'active' : ''}`} aria-pressed={scene === value} onClick={() => selectScene(value)}>{label}</button>)}</div></div><a className="feature-cta" href="/tools/video-background-changer">Explore <span>↗</span></a></div></div>;
}

function FeatureShowcaseInteractive() { useEffect(() => { const videos = [...document.querySelectorAll('#features video:not(.feature-scene-video)')]; videos.forEach((video) => { video.muted = true; video.play().catch(() => {}); }); }, []); return <section className="landing-section feature-showcase" id="features"><div className="section-intro feature-intro"><span className="eyebrow">ONE WORKFLOW, MORE POSSIBILITIES</span><h2>More Than Just Green Screen Removal</h2><p>Remove green backgrounds, replace scenes, and create ready-to-share videos — all in one place.</p></div><div className="feature-board"><FeatureSceneCard /><article className="feature-card feature-card-small"><div className="feature-media feature-media-transparent"><FeatureKeyedPreview src="/hero-person-before.mp4" label="Real-time Chroma Key result over a transparent checkerboard" /><span className="feature-media-tag">TRANSPARENT WEBM</span></div><div className="feature-card-copy"><div><span className="feature-kicker">02 / TRANSPARENT EXPORT</span><h3>Transparent Video Export</h3><p>Remove green backgrounds and export a transparent WebM for compositing and motion work.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video">Open tool <span>→</span></a></div></article><article className="feature-card feature-card-small"><div className="feature-media feature-media-ai"><FeatureAIComparison /><span className="feature-media-tag">EDGE DETAIL</span></div><div className="feature-card-copy"><div><span className="feature-kicker">03 / OPTIONAL AI</span><h3>AI Enhance</h3><p>Compare the standard Chroma Key result after you remove green with the real processed AI result on the same take.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video#ai-enhance">See how it works <span>→</span></a></div></article></div></section>;}

function FeatureShowcase() { useEffect(() => { const videos = [...document.querySelectorAll('#features video')]; videos.forEach((video) => { video.muted = true; video.play().catch(() => {}); }); }, []); return <section className="landing-section feature-showcase" id="features"><div className="section-intro feature-intro"><span className="eyebrow">ONE WORKFLOW, MORE POSSIBILITIES</span><h2>More Than Just Green Screen Removal</h2><p>Remove backgrounds, replace scenes, and create ready-to-share videos — all in one place.</p></div><div className="feature-board"><article className="feature-card feature-card-large"><div className="feature-media feature-media-scene"><video src="/homepage-beach-composite.mp4" autoPlay muted loop playsInline preload="metadata" aria-label="Creator video composited into a dynamic beach background" /><span className="feature-media-tag">BEACH SCENE</span></div><div className="feature-card-copy"><div><span className="feature-kicker">01 / BACKGROUND REPLACEMENT</span><h3>Replace Video Background</h3><p>Place a real person into a dynamic seaside scene after you remove green, or choose a solid color, image, or video background in the editor.</p><div className="feature-option-row" aria-label="Background options"><span className="feature-option active">Beach</span><span className="feature-option">Office</span><span className="feature-option">Solid Color</span></div></div><a className="feature-cta" href="/tools/video-background-changer">Explore <span>↗</span></a></div></article><article className="feature-card feature-card-small"><div className="feature-media feature-media-transparent"><FeatureKeyedPreview src="/hero-person-before.mp4" label="Real-time Chroma Key result over a transparent checkerboard" /><span className="feature-media-tag">TRANSPARENT WEBM</span></div><div className="feature-card-copy"><div><span className="feature-kicker">02 / TRANSPARENT EXPORT</span><h3>Transparent Video Export</h3><p>Remove the background and export a transparent WebM for compositing and motion work.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video">Open tool <span>→</span></a></div></article><article className="feature-card feature-card-small"><div className="feature-media feature-media-ai"><FeatureAIComparison /><span className="feature-media-tag">EDGE DETAIL</span></div><div className="feature-card-copy"><div><span className="feature-kicker">03 / OPTIONAL AI</span><h3>AI Enhance</h3><p>Compare the standard Chroma Key result with the real processed AI result on the same take.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video#ai-enhance">See how it works <span>→</span></a></div></article></div></section>; }
function FeatureShowcaseLegacy() { useEffect(() => { const videos = [...document.querySelectorAll('#features video')]; videos.forEach((video) => { video.muted = true; video.play().catch(() => {}); }); }, []); return <section className="landing-section feature-showcase" id="features"><div className="section-intro feature-intro"><span className="eyebrow">ONE WORKFLOW, MORE POSSIBILITIES</span><h2>More Than Just Green Screen Removal</h2><p>Remove backgrounds, replace scenes, and create ready-to-share videos — all in one place.</p></div><div className="feature-board"><article className="feature-card feature-card-large"><div className="feature-media feature-media-scene"><video src="/homepage-case-after-bright.mp4" autoPlay muted loop playsInline preload="metadata" aria-label="Creator video with a dynamic seaside background" /><span className="feature-media-tag">VIDEO BACKGROUND</span></div><div className="feature-card-copy"><div><span className="feature-kicker">01 / BACKGROUND REPLACEMENT</span><h3>Replace Video Background</h3><p>Put your subject in a scene that fits the story — with a solid color, image, or video background.</p></div><a className="feature-cta" href="/tools/video-background-changer">Explore <span>↗</span></a></div></article><article className="feature-card feature-card-small"><div className="feature-media feature-media-transparent"><video src="/hero-person-after.webm" autoPlay muted loop playsInline preload="metadata" aria-label="Person isolated over a transparent checkerboard background" /><span className="feature-media-tag">ALPHA WEBM</span></div><div className="feature-card-copy"><div><span className="feature-kicker">02 / TRANSPARENT EXPORT</span><h3>Transparent Video Export</h3><p>Export a clean transparent WebM for compositing and motion work.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video">Open tool <span>→</span></a></div></article><article className="feature-card feature-card-small"><div className="feature-media feature-media-ai"><div className="ai-edge-compare"><div><video src="/hero-person-before.mp4" autoPlay muted loop playsInline preload="metadata" aria-label="Original green screen footage showing hair and fine edges" /><span>ORIGINAL</span></div><div><video src="/hero-person-after.webm" autoPlay muted loop playsInline preload="metadata" aria-label="Processed footage showing refined hair and fine edges" /><span>REFINED EDGE</span></div></div><span className="feature-media-tag">AI ENHANCE</span></div><div className="feature-card-copy"><div><span className="feature-kicker">03 / OPTIONAL AI</span><h3>AI Enhance</h3><p>Refine difficult hair, motion blur, and edge detail when standard keying needs extra care.</p></div><a className="feature-text-link" href="/remove-green-screen-from-video#ai-enhance">See how it works <span>→</span></a></div></article></div></section>; }
function AIEnhance() { return <section className="landing-section ai-section" id="ai-enhance"><div className="section-intro"><span className="eyebrow">OPTIONAL AI ENHANCE</span><h2>Use AI when the edge is genuinely difficult.</h2><p>Standard processing is the default. AI Green Screen Cleanup is an optional path after you remove green from footage with hair, motion blur, green spill, or an uneven screen.</p></div><div className="ai-compare"><article className="ai-panel standard"><div className="ai-panel-head"><span>STANDARD</span><b>Clean, controllable key</b></div><div className="ai-art"><span className="ai-hair" /><span className="ai-edge-line" /></div><ul><li>Browser-first processing</li><li>Strength, Edge, and Spill controls</li><li>No AI upload required</li></ul></article><div className="compare-arrow">→</div><article className="ai-panel enhanced"><div className="ai-panel-head"><span>AI ENHANCED</span><b>For complex edges</b></div><div className="ai-art"><span className="ai-hair" /><span className="ai-edge-line" /><i className="ai-spark" /></div><ul><li>Hair and fine detail recovery</li><li>Motion blur and uneven screens</li><li>Green spill cleanup</li></ul></article></div></section>; }
function WhyIcon({ type }) {
  const paths = {
    transparent: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m8 15 3-3 2 2 3-4 3 5" /></>,
    backgrounds: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18M9 4v16" /></>,
    control: <><path d="M5 7h14M5 17h14" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></>,
    workflow: <><path d="M5 7h11M16 4l3 3-3 3M19 17H8M8 14l-3 3 3 3" /></>,
  };
  return <span className="why-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{paths[type]}</svg></span>;
}
function WhyRemoveGreen() {
  const reasons = [
    ['transparent', 'Transparent Export', 'Export a transparent WebM with an alpha channel for compositing and motion work.'],
    ['backgrounds', 'Flexible Backgrounds', 'Keep the subject and choose a solid color, image, or video background in the editor.'],
    ['control', 'Control the Result', 'Adjust the Chroma Key strength, edge, and spill controls. Use AI Enhance when difficult details need extra help.'],
    ['workflow', 'A Simple Workflow', 'Upload a video, remove the green screen, refine the result, and export the finished clip.'],
  ];
  return <section className="landing-section why-section" id="why-removegreen" data-section="why-removegreen"><div className="why-header"><span className="eyebrow">SECTION 06 / WHY REMOVEGREEN</span><h2>Why RemoveGreen?</h2><p>Remove the green. Keep your subject. Create the video you need.</p></div><div className="why-grid">{reasons.map(([icon, title, text]) => <article className="why-card" key={title}><WhyIcon type={icon} /><h3>{title}</h3><p>{text}</p></article>)}</div><a className="why-cta" href="/remove-green-screen-from-video">Try It Free <span aria-hidden="true">→</span></a></section>;
}
function HomeGuideSection() {
  return <section className="landing-section home-guide-section" id="remove-green-guide" aria-labelledby="remove-green-guide-title">
    <div className="section-intro home-guide-intro">
      <span className="eyebrow">REMOVE GREEN, YOUR WAY</span>
      <h2 id="remove-green-guide-title">A clearer path from green-screen footage to a finished video.</h2>
      <p>RemoveGreen is built for the moment when a useful clip is trapped behind a green background. You can remove green in your browser, inspect the edges, and decide whether the final result should stay transparent or use a new background.</p>
    </div>
    <div className="home-guide-grid">
      <article><span className="home-guide-number">01</span><h3>Remove green without a complicated timeline</h3><p>Upload MP4, MOV, or WebM footage, pick the green color, and adjust Strength, Edge, and Spill Removal. The focused workflow helps you remove green backgrounds without opening a full video editor.</p><a href="/remove-green-screen-from-video">Open the green screen remover <span aria-hidden="true">→</span></a></article>
      <article><span className="home-guide-number">02</span><h3>Choose transparency or a replacement scene</h3><p>When you need a compositing asset, export transparent WebM with an alpha channel. When you need a ready-to-share clip, replace the green screen with a solid color, image, or video background and export an MP4.</p><a href="/tools/video-background-changer">Explore background replacement <span aria-hidden="true">→</span></a></article>
      <article><span className="home-guide-number">03</span><h3>Check the edges before you export</h3><p>Hair, motion blur, uneven lighting, and green spill can change the result. Preview the keyed subject on a contrasting background, refine the controls, and use optional AI Enhance only when the edge genuinely needs extra cleanup.</p><a href="/blog">Read green-screen guides <span aria-hidden="true">→</span></a></article>
    </div>
    <div className="home-guide-note"><strong>What does “remove green” mean?</strong><p>It means isolating the subject from the green screen so the background becomes transparent or can be replaced. RemoveGreen keeps that decision visible: you can preview the result first, understand the export type, and avoid mistaking a black player background for lost transparency.</p></div>
  </section>;
}
function ExplainerVideoCompare({ before, background, beforeAlt, afterAlt, scene, title, text }) {
  const [position, setPosition] = useState(25);
  const beforeRef = useRef(null);
  const backgroundRef = useRef(null);
  const canvasRef = useRef(null);
  const targetRef = useRef(null);
  const previousAlphaRef = useRef(null);
  const frameRef = useRef(null);

  useEffect(() => {
    const source = beforeRef.current;
    const backgroundVideo = backgroundRef.current;
    const canvas = canvasRef.current;
    if (!source || !backgroundVideo || !canvas) return undefined;

    const TOTAL_SECONDS = 5;
    const width = 960;
    const height = 540;
    source.muted = true;
    backgroundVideo.muted = true;
    source.loop = false;
    backgroundVideo.loop = false;
    const output = canvas.getContext('2d', { alpha: true });
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const frameContext = frame.getContext('2d', { willReadFrequently: true });
    canvas.width = width;
    canvas.height = height;

    const syncBackground = (force = false) => {
      if (!Number.isFinite(source.duration) || source.duration <= 0 || !Number.isFinite(backgroundVideo.duration) || backgroundVideo.duration <= 0) return;
      const progress = Math.min(1, Math.max(0, source.currentTime / source.duration));
      const targetTime = progress * backgroundVideo.duration;
      if (force || Math.abs(backgroundVideo.currentTime - targetTime) > 0.02) {
        try { backgroundVideo.currentTime = targetTime; } catch { /* media may not be seekable yet */ }
      }
    };

    const setNormalizedPlaybackRates = () => {
      if (Number.isFinite(source.duration) && source.duration > 0) source.playbackRate = source.duration / TOTAL_SECONDS;
      if (Number.isFinite(backgroundVideo.duration) && backgroundVideo.duration > 0) backgroundVideo.playbackRate = backgroundVideo.duration / TOTAL_SECONDS;
    };

    const playBackgroundAtSourceTime = () => {
      setNormalizedPlaybackRates();
      if (!Number.isFinite(source.duration) || source.duration <= 0 || !Number.isFinite(backgroundVideo.duration) || backgroundVideo.duration <= 0) {
        backgroundVideo.play().catch(() => {});
        return;
      }
      const progress = Math.min(1, Math.max(0, source.currentTime / source.duration));
      const targetTime = progress * backgroundVideo.duration;
      backgroundVideo.pause();
      let played = false;
      const playAfterSeek = () => {
        if (played) return;
        played = true;
        backgroundVideo.play().catch(() => {});
      };
      backgroundVideo.addEventListener('seeked', playAfterSeek, { once: true });
      try {
        backgroundVideo.currentTime = targetTime;
        if (Math.abs(backgroundVideo.currentTime - targetTime) < 0.03) playAfterSeek();
      } catch {
        playAfterSeek();
      }
    };

    const playTogether = () => playBackgroundAtSourceTime();
    const pauseTogether = () => backgroundVideo.pause();
    const seekTogether = () => syncBackground(true);
    const restartTogether = () => {
      source.currentTime = 0;
      backgroundVideo.currentTime = 0;
      source.play().catch(() => {});
      backgroundVideo.play().catch(() => {});
    };

    const draw = () => {
      if (source.readyState >= 2 && source.videoWidth) {
        output.clearRect(0, 0, width, height);
        frameContext.clearRect(0, 0, width, height);
        frameContext.drawImage(source, 0, 0, width, height);
        const image = frameContext.getImageData(0, 0, width, height);
        if (!targetRef.current) targetRef.current = detectGreen(image);
        keyFrame(image, targetRef.current, { strength: 60, edge: 20, spill: 30 });
        previousAlphaRef.current = stabilizeAlpha(image, previousAlphaRef.current);
        frameContext.putImageData(image, 0, 0);
        output.drawImage(frame, 0, 0, width, height);
      }
      frameRef.current = typeof source.requestVideoFrameCallback === 'function'
        ? source.requestVideoFrameCallback(draw)
        : requestAnimationFrame(draw);
    };

    const start = () => {
      setNormalizedPlaybackRates();
      source.play().catch(() => {});
    };
    source.addEventListener('loadedmetadata', setNormalizedPlaybackRates);
    backgroundVideo.addEventListener('loadedmetadata', setNormalizedPlaybackRates);
    source.addEventListener('play', playTogether);
    source.addEventListener('pause', pauseTogether);
    source.addEventListener('seeking', seekTogether);
    const onTimeUpdate = () => syncBackground(false);
    source.addEventListener('timeupdate', onTimeUpdate);
    source.addEventListener('ended', restartTogether);
    source.addEventListener('loadeddata', start);
    backgroundVideo.addEventListener('loadedmetadata', playBackgroundAtSourceTime);
    source.load();
    backgroundVideo.load();
    start();
    draw();

    return () => {
      if (frameRef.current && typeof source.cancelVideoFrameCallback === 'function') source.cancelVideoFrameCallback(frameRef.current);
      else if (frameRef.current) cancelAnimationFrame(frameRef.current);
      source.pause();
      backgroundVideo.pause();
      source.removeEventListener('loadedmetadata', setNormalizedPlaybackRates);
      backgroundVideo.removeEventListener('loadedmetadata', setNormalizedPlaybackRates);
      source.removeEventListener('play', playTogether);
      source.removeEventListener('pause', pauseTogether);
      source.removeEventListener('seeking', seekTogether);
      source.removeEventListener('timeupdate', onTimeUpdate);
      source.removeEventListener('ended', restartTogether);
      source.removeEventListener('loadeddata', start);
      backgroundVideo.removeEventListener('loadedmetadata', playBackgroundAtSourceTime);
    };
  }, []);

  return <article className="use-case-card use-case-slider-card"><div className="use-case-card-head"><span>{scene}</span><b>Before / After</b></div><div className="before-after-slider" style={{ '--split': `${position}%` }}><video ref={beforeRef} className="before-after-image before-image" src={before} muted playsInline preload="auto" aria-label={beforeAlt} /><div className="before-after-after" style={{ width: `${100 - position}%`, position: 'relative', overflow: 'hidden' }}><video ref={backgroundRef} src={background} muted playsInline preload="auto" aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 0 }} /><canvas ref={canvasRef} className="before-after-image" aria-label={afterAlt} style={{ position: 'relative', zIndex: 1 }} /></div><label className="before-after-range"><span className="sr-only">Compare Before and After for {title}</span><input type="range" min="0" max="100" value={position} onChange={(event) => setPosition(Number(event.target.value))} /></label><span className="before-after-label before-label">BEFORE</span><span className="before-after-label after-label">AFTER</span></div><div className="use-case-copy"><h3>{title}</h3><p>{text}</p></div></article>;
}

function VideoBeforeAfter({ video, scene, title, text }) { const [playing, setPlaying] = useState(true); const videoRef = useRef(null); useEffect(() => { const element = videoRef.current; if (!element) return undefined; element.muted = true; const play = () => element.play().catch(() => setPlaying(false)); element.addEventListener('canplay', play); play(); return () => element.removeEventListener('canplay', play); }, []); return <article className="use-case-card use-case-slider-card"><div className="use-case-card-head"><span>{scene}</span><b>Before / After</b></div><div className="before-after-slider video-before-after"><video ref={videoRef} className="before-after-image" src={video} muted playsInline loop autoPlay preload="metadata" controls={!playing} aria-label={`${title} before and after video preview`} /><span className="before-after-label before-label">BEFORE</span><span className="before-after-label after-label">AFTER</span></div><div className="use-case-copy"><h3>{title}</h3><p>{text}</p></div></article>; }

function UseCases() {
  const cases = [
    {
      scene: 'SCENE 01',
      title: 'Talking-Head Shorts',
      text: 'See the same talking-head performance before and after the green screen is replaced.',
      before: '/use-cases-v2/scene01/scene01-presenter-before.mp4',
      paired: '/use-cases-v2/scene01/scene01-before-after-paired.mp4',
      beforeAlt: 'Original talking-head presenter on a green screen',
      afterAlt: 'Talking-head presenter composited over the replacement background',
    },
    {
      scene: 'SCENE 02',
      title: 'Product Marketing',
      text: 'Compare the original product footage with a finished promotional background treatment.',
      before: '/use-cases-v2/scene02/scene02-product-before.mp4',
      paired: '/use-cases-v2/scene02/scene02-before-after-paired.mp4',
      beforeAlt: 'Product footage before background replacement',
      afterAlt: 'Product footage after background replacement',
    },
    {
      scene: 'SCENE 03',
      title: 'Explainer Videos',
      text: 'Replace a plain green screen with dynamic data visuals. Create engaging explainer videos without a dedicated studio.',
      before: '/use-cases-v2/scene03/scene03-presenter-before.mp4',
      paired: '/use-cases-v2/scene03/scene03-before-after-paired.mp4',
      beforeAlt: 'Original presenter on a green screen',
      afterAlt: 'Presenter composited over a dynamic financial data map background',
    },
    {
      scene: 'SCENE 04',
      title: 'Sci-Fi Worlds',
      text: 'Replace your green screen with futuristic environments and bring science fiction scenes to life.',
      paired: '/use-cases-v2/scene04/scene04-before-after-paired-v2.mp4',
      beforeAlt: 'Original presenter on a green screen before entering a science fiction world',
      afterAlt: 'Presenter composited into the supplied futuristic science fiction environment',
    },
  ];

  return <section className="landing-section use-cases" id="use-cases"><div className="section-intro use-cases-intro"><span className="eyebrow">USE CASES</span><h2>See the Difference in Real Scenes</h2><p>Compare the original green screen footage with the final processed result across four common output scenarios.</p></div><div className="use-case-grid">{cases.map((item) => item.paired ? <PairedBeforeAfterSlider {...item} key={item.title} /> : item.scene === 'SCENE 03' ? <Scene03Explainer {...item} key={item.title} /> : <BeforeAfterSlider {...item} key={item.title} />)}</div><a className="use-cases-cta" href="/remove-green-screen-from-video">Start Creating <span>→</span></a></section>;
}
function FifthScreenPreview() {
  const videoRefs = useRef([]);
  const stages = [
    {
      index: '01',
      title: 'Original Footage',
      label: 'GREEN SCREEN INPUT',
      src: '/fifth-screen/original-green-screen.mp4',
      className: 'fifth-original',
      alt: 'Original talking-head footage on a green screen'
    },
    {
      index: '02',
      title: 'Transparent Output',
      label: 'ALPHA WEBM',
      src: '/fifth-screen/transparent-foreground.webm',
      className: 'fifth-checkerboard',
      alt: 'The same talking-head footage with a real transparent alpha background'
    },
    {
      index: '03',
      title: 'Background Replaced',
      label: 'FINAL MP4',
      src: '/fifth-screen/background-replaced.mp4',
      className: 'fifth-replaced',
      alt: 'The same transparent talking-head footage composited into a real indoor scene'
    }
  ];

  useEffect(() => {
    const sync = () => {
      const videos = videoRefs.current.filter(Boolean);
      const master = videos[0];
      if (master?.readyState >= 2 && Number.isFinite(master.duration) && master.duration > 0) {
        const progress = master.currentTime / master.duration;
        videos.slice(1).forEach((video) => {
          if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0) {
            const targetTime = progress * video.duration;
            if (Math.abs(video.currentTime - targetTime) > 0.12) video.currentTime = targetTime;
          }
          if (master.paused && !video.paused) video.pause();
          if (!master.paused && video.paused) video.play().catch(() => {});
        });
      }
    };
    sync();
    const interval = window.setInterval(sync, 250);
    return () => window.clearInterval(interval);
  }, []);

  return <div className="fifth-workflow" aria-label="Original footage, transparent output, and background replaced video workflow">
    <div className="fifth-stage-grid">
      {stages.map((stage, index) => <section className="fifth-stage" key={stage.title}>
        <header className="fifth-stage-head">
          <h3><span>{stage.index}</span> {stage.title}</h3>
          <span>{stage.label}</span>
        </header>
        <div className={`fifth-result-media ${stage.className}`}>
          <video ref={(node) => { videoRefs.current[index] = node; }} src={stage.src} muted playsInline loop autoPlay preload="auto" aria-label={stage.alt} />
        </div>
        <p className="fifth-stage-caption">{index === 0 ? 'Original MP4' : index === 1 ? 'Transparent WebM' : 'Composited MP4'}</p>
      </section>)}
    </div>
    <div className="fifth-workflow-note"><span>SAME PERSON</span><b>•</b><span>SAME FRAME</span><b>•</b><span>SAME SCALE AND POSITION</span></div>
  </div>;
}

function FifthScreen({ onFile, error }) {
  return <section className="landing-section fifth-screen" id="your-video-your-background" data-section="your-video-your-background">
    <div className="section-intro fifth-intro"><span className="eyebrow">YOUR VIDEO / YOUR BACKGROUND</span><h2>From Green Screen to Final Scene</h2><p>One source clip&nbsp; → &nbsp;transparent video&nbsp; → &nbsp;finished scene</p></div>
    <FifthScreenPreview />
    <div className="fifth-upload"><div><span className="fifth-upload-kicker">READY TO TRY YOUR OWN VIDEO?</span><h3>Ready to Try Your Own Video?</h3><p>Choose a video to remove green and replace its background.</p></div><Upload onFile={onFile} error={error} buttonLabel="Choose Video" showIcon={false} /></div>
  </section>;
}

function HomePage() { const [file, setFile] = useState(null); const [error, setError] = useState(''); const uploadRef = useRef(null); return <>{file ? <Editor file={file} editorMode="remover" onReset={()=>{setFile(null); clearVideoDraft();}} onReplaceFile={(nextFile)=>persistUpload(setFile,setError,nextFile,'')} /> : <><section className="hero"><div className="hero-copy"><span className="eyebrow">ONLINE VIDEO TOOL</span><h1>Remove Green Screen<br /><em>From Video Online</em></h1><p>Remove green backgrounds from videos in seconds. Remove green screen footage online, then export transparent video or replace the background with a color, image, or video.</p><div className="hero-upload" id="upload" ref={uploadRef}><Upload onFile={(f,e)=>persistUpload(setFile,setError,f,e)} error={error}/></div><div className="trust-line"><span>✓ Free 720p</span><span>✓ No watermark</span><span>✓ No signup</span></div><small className="privacy-note"><Icon>◉</Icon> Standard removal runs locally in your browser.</small></div><MarketingPreview onUpload={()=>uploadRef.current?.scrollIntoView({behavior:'smooth'})}/></section><section className="proof-strip" aria-label="Trust signals"><span>Browser-first processing</span><span>Free transparent export</span><span>No watermark</span><span>Built for creators</span></section><FeatureShowcaseInteractive /><HowItWorks /><UseCases /><FifthScreen onFile={(f,e)=>persistUpload(setFile,setError,f,e)} error={error}/><WhyRemoveGreen /><HomeGuideSection /><FAQSection07 /></>}<>{!file && <PartnerLinks />}<Footer /></></>; }
function CreditUsageTable({ rows = [] }) {
  const featureMeta = {
    express_export: { label: 'Express Export', className: 'express' },
    transparent_webm_export: { label: 'Transparent WebM', className: 'webm' },
    mp4_export: { label: 'Background MP4', className: 'mp4' },
    ai_enhance: { label: 'AI Enhance', className: 'ai' },
  };
  const [month, setMonth] = useState('all');
  const [feature, setFeature] = useState('all');
  const getDate = (row) => new Date(`${row.created_at.replace(' ', 'T')}Z`);
  const monthKey = (row) => { const date = getDate(row); return Number.isNaN(date.getTime()) ? '' : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`; };
  const monthLabel = (key) => { const [year, value] = key.split('-'); return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(year), Number(value) - 1, 1))); };
  const months = [...new Set(rows.map(monthKey).filter(Boolean))].sort().reverse();
  const features = [...new Set(rows.map((row) => row.feature).filter((item) => featureMeta[item]))];
  const visibleRows = rows.filter((row) => (month === 'all' || monthKey(row) === month) && (feature === 'all' || row.feature === feature));
  const label = (row) => { const meta = featureMeta[row.feature] || { label: row.feature || 'Export', className: 'other' }; if (row.feature === 'express_export') return `${meta.label} · ${row.job_resolution || row.export_resolution || '720p'}`; if (row.feature === 'transparent_webm_export') return `${meta.label} · ${row.export_resolution || '720p'}`; return meta.label; };
  return <section className="account-usage-section"><div className="account-section-heading"><div><span className="eyebrow">CREDIT ACTIVITY</span><h2>What you have spent</h2></div><span className="account-section-note">Charges are shown once per completed task.</span></div><div className="credit-usage-filters"><label><span>Month</span><select value={month} onChange={(event) => setMonth(event.target.value)}><option value="all">All months</option>{months.map((key) => <option value={key} key={key}>{monthLabel(key)}</option>)}</select></label><div><span className="credit-filter-label">Feature</span><div className="credit-feature-tags"><button type="button" className={feature === 'all' ? 'active' : ''} onClick={() => setFeature('all')}>All</button>{features.map((item) => <button type="button" className={feature === item ? 'active' : ''} key={item} onClick={() => setFeature(item)}>{featureMeta[item].label}</button>)}</div></div></div>{visibleRows.length ? <div className="credit-usage-list">{visibleRows.map((row) => { const meta = featureMeta[row.feature] || { label: row.feature || 'Export', className: 'other' }; return <article className="credit-usage-row" key={row.id}><div><strong><span className={`credit-feature-tag ${meta.className}`}>{meta.label}</span>{label(row).replace(`${meta.label} · `, ' · ')}</strong><span>{row.description || 'Export task'}{row.job_id ? ` · ${row.job_id.slice(0, 8)}` : ''}</span><small>{getDate(row).toLocaleString()}</small></div><strong className="credit-usage-amount">Spent {Math.abs(row.amount)} Credits</strong></article>; })}</div> : <p className="account-empty-state">No paid task usage for this filter. Free Modal exports do not consume Credits.</p>}</section>;
}

function AccountPage() { const [state,setState] = useState({loading:true,user:null,account:null,error:''}); const [notice,setNotice] = useState(''); const [token,setToken] = useState(null); const requestedPlan = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('plan'); const selectedPlan = ['starter','creator','pro'].includes(requestedPlan || '') ? requestedPlan : null; useEffect(()=>{ setToken(localStorage.getItem('removegreen_token')); },[]); useEffect(()=>{ fetch('/api/account',{headers: token ? {Authorization:`Bearer ${token}`} : {}}).then(async r=>{const body=await r.json(); if(!r.ok) throw new Error(body.error?.message||'Authentication required'); setState({loading:false,user:body.data.user,account:body.data,error:''})}).catch(error=>setState({loading:false,user:null,account:null,error:error.message})); },[token]); useEffect(()=>{ if(!state.loading && !state.user && new URLSearchParams(window.location.search).get('signin') !== '1') window.location.replace('/account?signin=1#signin'); },[state.loading,state.user]); const checkout=async(plan)=>{ if(!token) return setNotice('Please sign in with Google before starting a subscription.'); trackEvent('checkout_started',{plan}); setNotice('Opening PayPal checkout…'); const r=await fetch('/api/paypal/subscription/create',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({plan})}); const body=await r.json(); if(body.data?.approvalUrl){ trackEvent('checkout_created',{plan}); window.location.href=body.data.approvalUrl; } else { trackEvent('checkout_failed',{plan,reason:body.error?.code||'provider_response'}); setNotice(body.error?.message||'Unable to create subscription.'); } }; useEffect(()=>{ if(selectedPlan && token && state.user && !state.loading){ checkout(selectedPlan); } },[selectedPlan,token,state.user,state.loading]); useEffect(()=>{ const subscription=state.account?.subscription; if(subscription?.status !== 'active') return; const key=`removegreen_subscription_active_${subscription.plan || 'unknown'}`; try { if(sessionStorage.getItem(key)) return; sessionStorage.setItem(key,'1'); } catch { /* best effort */ } trackEvent('subscription_active',{plan:subscription.plan || 'unknown'}); },[state.account]); if(state.loading) return <section className="page-hero"><h1>Loading account…</h1></section>; if(!state.user) return null; const account=state.account||{}; return <><section className="page-hero"><span className="eyebrow">ACCOUNT</span><h1>{state.user.name || state.user.email}</h1><p>{state.user.email} · Plan: {state.user.plan || 'free'}</p></section>{selectedPlan && <section className="content-section checkout-section"><span className="eyebrow">SUBSCRIPTION</span><h2>Continue with {selectedPlan.charAt(0).toUpperCase() + selectedPlan.slice(1)}</h2><p>Review the selected monthly plan in PayPal. Your subscription and monthly Credits become active after PayPal confirmation and webhook processing.</p><button className="primary-button" type="button" onClick={() => checkout(selectedPlan)}>Continue to PayPal</button>{notice && <p className="notice" role="status">{notice}</p>}</section>}<section className="account-grid"><article className="price-card"><h2>Credits</h2><strong>{account.balance?.available ?? account.balance?.balance ?? 0}</strong><p>Available Credits</p></article><article className="price-card"><h2>Recent Jobs</h2><p>{account.recentJobs?.length || 0} recent jobs</p></article></section><CreditUsageTable rows={account.creditUsage} />{!selectedPlan && notice&&<p className="notice" role="status">{notice}</p>}<Footer/></>; }
function PaymentResultPage({ cancelled = false }) {
  const plan = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('plan');
  const planName = { starter: 'Starter', creator: 'Creator', pro: 'Pro' }[plan] || 'selected';
  useEffect(() => { trackEvent(cancelled ? 'checkout_cancelled' : 'subscription_returned', { plan: plan || 'unknown' }); }, [cancelled, plan]);
  return <>
    <Meta path={cancelled ? '/payment/cancel' : '/payment/success'} />
    <section className="page-hero payment-result-page">
      <span className="eyebrow">{cancelled ? 'PAYMENT CANCELLED' : 'PAYMENT RECEIVED'}</span>
      <h1>{cancelled ? 'Your subscription was not started.' : 'Your payment was successful.'}</h1>
      <p>{cancelled ? 'No subscription changes were made. You can return to pricing whenever you are ready.' : `Your ${planName} subscription approval was received. PayPal is confirming the subscription and your account will update automatically.`}</p>
      <div className="payment-result-actions">
        {!cancelled && <a className="primary-button" href="/account">Open my account</a>}
        <a className={cancelled ? 'primary-button' : 'ghost-button'} href={cancelled ? '/pricing' : '/'}>{cancelled ? 'Back to pricing' : 'Continue to RemoveGreen'}</a>
      </div>
    </section>
    {!cancelled && <section className="content-section payment-result-note"><h2>What happens next?</h2><p>We will activate your plan after PayPal’s subscription notification is received. If your Credits are not visible within a few minutes, sign in to your account or contact support with your PayPal receipt.</p></section>}
    <Footer />
  </>;
}

function CookieBanner() {
  const [consent, setConsent] = useState(null);
  const [showPreferences, setShowPreferences] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  useEffect(() => {
    try { setConsent(localStorage.getItem('removegreen_cookie_consent')); } catch { setConsent('unknown'); }
  }, []);
  useEffect(() => { initAnalytics(); }, []);
  const save = (value) => {
    try { localStorage.setItem('removegreen_cookie_consent', value); } catch { /* best effort */ }
    setAnalyticsConsent(value);
    setConsent(value);
    setShowPreferences(false);
  };
  if (consent && consent !== 'unknown') return null;
  return <aside className="cookie-banner" role="dialog" aria-label="Cookie preferences">
    <div className="cookie-banner-copy"><span className="eyebrow">PRIVACY</span><h2>Cookies, your way.</h2><p>RemoveGreen uses necessary storage to keep the site and sign-in working. Optional analytics cookies are off unless you choose to enable them. <a href="/cookie-policy">Read the Cookie Policy</a>.</p></div>
    {!showPreferences ? <div className="cookie-banner-actions"><button className="cookie-secondary" type="button" onClick={() => save('necessary')}>Reject optional</button><button className="cookie-primary" type="button" onClick={() => save('all')}>Accept all</button><button className="cookie-link" type="button" onClick={() => setShowPreferences(true)}>Manage choices</button></div> : <div className="cookie-preferences"><label><input type="checkbox" checked disabled /> Necessary storage <small>Always active</small></label><label><input type="checkbox" checked={analytics} onChange={(event) => setAnalytics(event.target.checked)} /> Optional analytics <small>Only enabled with your choice</small></label><button className="cookie-primary" type="button" onClick={() => save(analytics ? 'analytics' : 'necessary')}>Save choices</button></div>}
  </aside>;
}

function App({ initialPath = '/' }) { const [path,setPath] = useState(initialPath); useEffect(()=>{ const onPop=()=>setPath(window.location.pathname.replace(/\/$/,'')||'/'); window.addEventListener('popstate',onPop); return()=>window.removeEventListener('popstate',onPop); },[]); useEffect(()=>{ try { const pending = JSON.parse(sessionStorage.getItem('removegreen_pending_export') || localStorage.getItem('removegreen_pending_export') || 'null'); const validPath = pending?.path && /^\/(remove-green-screen-from-video|green-screen-video-remover|chroma-key-online|tools\/video-background-changer)(\?|$)/.test(pending.path); if (path === '/' && validPath && (!pending.savedAt || Date.now() - pending.savedAt < 10 * 60 * 1000)) { window.location.replace(pending.path); return; } } catch { /* best effort */ } initAnalytics(); trackEvent('page_view',{page_path:path}); },[path]); let content; if (path === '/') content=<HomePage/>; else if (['/remove-green-screen-from-video','/green-screen-video-remover','/chroma-key-online','/tools/video-background-changer'].includes(path)) content=<SeoToolPage path={path}/>; else if (path === '/pricing') content=<PricingPage/>; else if (path === '/docs/credits') content=<CreditsGuidePage/>; else if (path === '/account') content=<AccountPage/>; else if (path === '/payment/success') content=<PaymentResultPage/>; else if (path === '/payment/cancel') content=<PaymentResultPage cancelled/>; else if (['/privacy','/terms','/refund','/cookie-policy','/acceptable-use','/disclaimer','/contact'].includes(path)) content=<LegalPage type={path.slice(1)}/>; else if (path === '/blog') content=<BlogHome/>; else if (path === '/feedback') content=<Suspense fallback={<section className="page-hero"><h1>Loading feedback…</h1></section>}><FeedbackPage/></Suspense>; else if (path === '/admin/feedback') content=<Suspense fallback={<section className="page-hero"><h1>Loading feedback…</h1></section>}><AdminFeedbackPage/></Suspense>; else if (path.startsWith('/blog/')) content=<BlogArticle slug={path.slice('/blog/'.length)}/>; else content=<><section className="page-hero"><h1>RemoveGreen</h1><p>This page is not available.</p></section><Footer/></>; return <div className="app"><Meta path={path}/><Header/>{content}<Suspense fallback={null}><FeedbackWidget/></Suspense><CookieBanner/></div>; }

export default App;
