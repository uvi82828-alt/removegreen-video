import Fastify from 'fastify';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createWriteStream, createReadStream, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';

const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 });
const port = Number(process.env.PORT || 8080);
const secret = process.env.ENCODER_SHARED_SECRET;
const maxConcurrent = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS || 1));
const pauseFile = process.env.ENCODER_PAUSE_FILE || '/tmp/removegreen-hermes-in-use';
let active = 0;
let paused = false;

function isPaused() {
  return paused || existsSync(pauseFile);
}

function authorized(request) {
  return Boolean(secret) && request.headers['x-encoder-secret'] === secret;
}

function hexToRgb(hex) {
  const value = String(hex || '#22c55e').replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(value)) return { r: 34, g: 197, b: 94 };
  return { r: parseInt(value.slice(0, 2), 16), g: parseInt(value.slice(2, 4), 16), b: parseInt(value.slice(4, 6), 16) };
}

function rgbToFfmpegColor({ r, g, b }) {
  return `0x${[r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0))).toString(16).padStart(2, '0')).join('')}`;
}

function similarityFromStrength(value) {
  return Math.min(0.45, Math.max(0.03, 0.06 + (Number(value || 70) / 100) * 0.24));
}

function probePixelFormat(path) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,pix_fmt:stream_tags=ALPHA_MODE', '-of', 'json', path]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr || `ffprobe exited with ${code}`));
      try {
        const stream = JSON.parse(stdout).streams?.[0] || {};
        const tags = stream.tags || {};
        const alphaTag = tags.ALPHA_MODE ?? tags.alpha_mode ?? '';
        resolve({
          codec: String(stream.codec_name || ''),
          width: Number(stream.width || 0),
          height: Number(stream.height || 0),
          pixFmt: String(stream.pix_fmt || ''),
          alphaMode: String(stream.alpha_mode || ''),
          alphaContainerSignal: String(alphaTag) === '1',
        });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function isVp9AlphaCandidate(probe) {
  return probe.codec === 'vp9' && probe.alphaContainerSignal;
}

function inspectDecodedAlpha(path) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-c:v', 'libvpx-vp9', '-i', path,
      '-vf', 'alphaextract,format=gray', '-frames:v', '3',
      '-f', 'rawvideo', 'pipe:1',
    ]);
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr || `Alpha inspection exited with ${code}`));
      const bytes = Buffer.concat(chunks);
      if (!bytes.length) return reject(new Error('Alpha inspection returned no pixels'));
      let min = 255;
      let max = 0;
      let transparentPixels = 0;
      for (const value of bytes) {
        min = Math.min(min, value);
        max = Math.max(max, value);
        if (value < 255) transparentPixels += 1;
      }
      resolve({ min, max, transparentPixels, hasDecodedTransparency: transparentPixels >= 16, bytes: bytes.length });
    });
  });
}

async function inspectBlackBackground(path) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-i', path,
      '-vf', 'fps=1,scale=64:64:force_original_aspect_ratio=decrease,pad=64:64:(ow-iw)/2:(oh-ih)/2,format=rgb24',
      '-frames:v', '3', '-f', 'rawvideo', 'pipe:1',
    ]);
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr || `Black background inspection exited with ${code}`));
      const bytes = Buffer.concat(chunks);
      if (bytes.length < 3) return reject(new Error('Black background inspection returned no pixels'));
      let darkPixels = 0;
      let pixels = 0;
      for (let index = 0; index + 2 < bytes.length; index += 3) {
        const r = bytes[index]; const g = bytes[index + 1]; const b = bytes[index + 2];
        if (Math.max(r, g, b) <= 18) darkPixels += 1;
        pixels += 1;
      }
      resolve({ darkRatio: pixels ? darkPixels / pixels : 0, isBlackBackground: pixels > 0 && darkPixels / pixels >= 0.55, bytes: bytes.length });
    });
  });
}

async function download(url, path) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
  await pipeline(response.body, createWriteStream(path));
}

async function upload(path, url) {
  const { size } = await stat(path);
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size) },
    body: createReadStream(path),
    duplex: 'half',
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`R2 upload failed (${response.status})${detail ? `: ${detail}` : ''}`);
  }
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); if (stderr.length > 4000) stderr = stderr.slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `FFmpeg exited with ${code}`)));
  });
}

async function processJob(job) {
  const dir = await mkdtemp(join(tmpdir(), 'removegreen-'));
  const input = join(dir, 'input');
  const fallbackInput = join(dir, 'fallback-input');
  const background = join(dir, 'background');
  const output = join(dir, 'output.mp4');
  try {
    await download(job.inputUrl, input);
    let sourceInput = input;
    let inputProbe = await probePixelFormat(sourceInput);
    let inputAlpha = null;
    let blackBackground = null;
    let usedFallbackInput = false;
    let aiOpaqueForeground = false;
    if (isVp9AlphaCandidate(inputProbe)) {
      // Do not trust the UI's foregroundMode alone. AI Enhance can produce a
      // real VP9 Alpha WebM while an older/stale client still labels the job
      // as chroma-key. The decoded Alpha plane is the authoritative signal.
      inputAlpha = await inspectDecodedAlpha(sourceInput).catch(() => null);
      if (!inputAlpha?.hasDecodedTransparency) {
        blackBackground = await inspectBlackBackground(sourceInput).catch(() => null);
        aiOpaqueForeground = Boolean(blackBackground?.isBlackBackground);
      }
    }
    if (job.settings?.foregroundMode === 'transparent-webm' && !inputAlpha?.hasDecodedTransparency && !aiOpaqueForeground && job.fallbackInputUrl) {
      await download(job.fallbackInputUrl, fallbackInput);
      const fallbackProbe = await probePixelFormat(fallbackInput);
      sourceInput = fallbackInput;
      inputProbe = fallbackProbe;
      inputAlpha = isVp9AlphaCandidate(fallbackProbe) ? await inspectDecodedAlpha(fallbackInput).catch(() => null) : null;
      usedFallbackInput = true;
    }
    const keyColor = rgbToFfmpegColor(job.target || hexToRgb(job.keyColor));
    const backgroundColor = rgbToFfmpegColor(hexToRgb(job.backgroundColor));
    const similarity = similarityFromStrength(job.settings?.strength);
    const blend = Math.min(0.25, Math.max(0.02, Number(job.settings?.edge || 30) / 1000));
    const canvasWidth = inputProbe.width;
    const canvasHeight = inputProbe.height;
    if (!canvasWidth || !canvasHeight) throw new Error('Foreground video dimensions are unavailable');
    const coverBackground = `[1:v]setpts=PTS-STARTPTS,fps=30,scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=increase,crop=${canvasWidth}:${canvasHeight},format=rgba[bg]`;
    const transparentForeground = isVp9AlphaCandidate(inputProbe) && inputAlpha?.hasDecodedTransparency;
    app.log.info({ exportId: job.exportId, inputCodec: inputProbe.codec, inputWidth: canvasWidth, inputHeight: canvasHeight, inputPixFmt: inputProbe.pixFmt, inputAlphaMode: inputProbe.alphaMode, hasAlphaContainerSignal: inputProbe.alphaContainerSignal, hasDecodedTransparency: inputAlpha?.hasDecodedTransparency ?? false, alphaDecoder: isVp9AlphaCandidate(inputProbe) ? 'libvpx-vp9' : null, alphaMin: inputAlpha?.min ?? null, alphaMax: inputAlpha?.max ?? null, transparentPixels: inputAlpha?.transparentPixels ?? 0, blackRatio: blackBackground?.darkRatio ?? null, aiOpaqueForeground, transparentForeground, usedFallbackInput }, 'prepared MP4 foreground');
    const filter = transparentForeground
      ? `[0:v]setpts=PTS-STARTPTS,format=rgba[fg];${coverBackground};[bg][fg]overlay=eof_action=repeat:repeatlast=1:shortest=0:format=auto,format=yuv420p[v]`
      : aiOpaqueForeground
        ? `[0:v]setpts=PTS-STARTPTS,format=rgba[rawsrc];${coverBackground};[rawsrc]colorkey=0x000000:0.08:0.02[fg];[bg][fg]overlay=eof_action=repeat:repeatlast=1:shortest=0:format=auto,format=yuv420p[v]`
        : `[0:v]setpts=PTS-STARTPTS,format=rgba[rawsrc];${coverBackground};[rawsrc]chromakey=${keyColor}:${similarity}:${blend}[fg];[bg][fg]overlay=eof_action=repeat:repeatlast=1:shortest=0:format=auto,format=yuv420p[v]`;
    const args = ['-y'];
    // Force the Alpha-capable VP9 decoder based on the file evidence, not only
    // on foregroundMode. Otherwise a stale chroma-key flag makes FFmpeg decode
    // the same WebM as opaque yuv420p and the black/opaque layer hides [bg].
    if (transparentForeground) args.push('-c:v', 'libvpx-vp9');
    args.push('-i', sourceInput);
    if (job.backgroundMode === 'solid') args.push('-f', 'lavfi', '-i', `color=c=${backgroundColor}:s=${canvasWidth}x${canvasHeight}:r=30`);
    else {
      await download(job.backgroundUrl, background);
      const backgroundStat = await stat(background);
      if (!backgroundStat.size) throw new Error('Downloaded background file is empty');
      const backgroundProbe = await probePixelFormat(background);
      app.log.info({ exportId: job.exportId, backgroundMode: job.backgroundMode, backgroundBytes: backgroundStat.size, backgroundCodec: backgroundProbe.codec, backgroundWidth: backgroundProbe.width, backgroundHeight: backgroundProbe.height, backgroundPixFmt: backgroundProbe.pixFmt }, 'prepared MP4 background');
      args.push(...(job.backgroundMode === 'image' ? ['-loop', '1'] : ['-stream_loop', '-1']), '-i', background);
    }
    const ffmpegInputs = args.reduce((inputs, value, index) => value === '-i' ? inputs.concat(args[index + 1]) : inputs, []);
    app.log.info({ exportId: job.exportId, ffmpegInputs, ffmpegFilter: filter, ffmpegMap: '[v]', backgroundMode: job.backgroundMode, transparentForeground }, 'running MP4 ffmpeg');
    args.push('-filter_complex', filter, '-map', '[v]', '-map', '0:a?', '-t', String(job.durationSeconds), '-fps_mode', 'cfr', '-c:v', 'libx264', '-preset', process.env.FFMPEG_PRESET || 'veryfast', '-crf', process.env.FFMPEG_CRF || '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '128k', output);
    await runFfmpeg(args);
    await upload(output, job.outputUrl);
    await fetch(job.callbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Encoder-Secret': secret }, body: JSON.stringify({ status: 'completed' }) });
  } catch (error) {
    await fetch(job.callbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Encoder-Secret': secret }, body: JSON.stringify({ status: 'failed', errorCode: 'ENCODER_FAILED', errorMessage: error instanceof Error ? error.message : 'Encoding failed' }) }).catch(() => {});
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

app.get('/health', async () => ({ ok: true, service: 'removegreen-mp4-encoder', active, paused: isPaused() }));
app.post('/v1/maintenance', async (request, reply) => {
  if (!authorized(request)) return reply.code(401).send({ error: 'Unauthorized' });
  if (typeof request.body?.paused !== 'boolean') return reply.code(400).send({ error: 'paused must be boolean' });
  paused = request.body.paused;
  return { ok: true, paused: isPaused() };
});
app.post('/v1/jobs', async (request, reply) => {
  if (!authorized(request)) return reply.code(401).send({ error: 'Unauthorized' });
  const job = request.body;
  if (!job?.exportId || !job.inputUrl || !job.outputUrl || !job.callbackUrl || !['solid', 'image', 'video'].includes(job.backgroundMode)) return reply.code(400).send({ error: 'Invalid job payload' });
  if (job.backgroundMode !== 'solid' && !job.backgroundUrl) return reply.code(400).send({ error: 'Background URL is required' });
  if (isPaused()) return reply.code(503).send({ error: 'Encoder paused', code: 'ENCODER_PAUSED' });
  if (active >= maxConcurrent) return reply.code(503).send({ error: 'Encoder busy', code: 'ENCODER_BUSY' });
  active += 1;
  reply.code(202).send({ accepted: true, exportId: job.exportId });
  processJob(job).catch((error) => app.log.error({ error, exportId: job.exportId }, 'MP4 job failed')).finally(() => { active -= 1; });
});

app.listen({ host: '0.0.0.0', port }).catch((error) => { app.log.error(error); process.exit(1); });
