"use client";

import { useEffect, useRef, useState } from "react";
import { detectGreen, keyFrame, stabilizeAlpha } from "../chroma";

const TARGET_DURATION = 5;
const OUTPUT_WIDTH = 960;
const OUTPUT_HEIGHT = 540;
// Process at the source/output resolution. Downscaling to 480×270 before
// keying softens hair, fingers, and shoulder edges when the keyed result is
// enlarged back to the 960×540 display canvas.
const PROCESS_WIDTH = OUTPUT_WIDTH;
const PROCESS_HEIGHT = OUTPUT_HEIGHT;
// Keep the homepage preview on the same chroma-key profile as the tool page.
// The previous Scene 03 profile over-erased the soft edge and over-corrected
// subject colors, which made the presenter look cut out and poorly integrated.
const KEY_SETTINGS = { strength: 62, edge: 28, spill: 35 };

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizedTime(video) {
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return 0;
  return clamp(video.currentTime / video.duration, 0, 1);
}

function seekToProgress(video, progress) {
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
  const nextTime = clamp(progress, 0, 1) * video.duration;
  if (Math.abs(video.currentTime - nextTime) < 0.025) return;
  try {
    video.currentTime = nextTime;
  } catch {
    // Media can reject a seek while metadata is still loading.
  }
}

function setNormalizedPlaybackRate(video) {
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
  // Keep the original files untouched while presenting a normalized five-second scene.
  video.playbackRate = video.duration / TARGET_DURATION;
}

function playMuted(video) {
  if (!video) return;
  video.muted = true;
  video.play().catch(() => {});
}

/**
 * Scene 03 uses the presenter video as the only playback clock.
 * The map video is a real background layer and the canvas contains only the
 * keyed presenter. This avoids two independent autoplay timelines drifting.
 */
function useScene03Renderer(sourceRef, backgroundRef, canvasRef) {
  const targetRef = useRef(null);
  const previousAlphaRef = useRef(null);
  const frameIdRef = useRef(null);

  useEffect(() => {
    const source = sourceRef.current;
    const background = backgroundRef.current;
    const canvas = canvasRef.current;
    if (!source || !background || !canvas) return undefined;

    const context = canvas.getContext("2d", { alpha: true });
    const frameCanvas = document.createElement("canvas");
    const frameContext = frameCanvas.getContext("2d", { willReadFrequently: true });
    if (!context || !frameContext) return undefined;

    canvas.width = OUTPUT_WIDTH;
    canvas.height = OUTPUT_HEIGHT;
    frameCanvas.width = PROCESS_WIDTH;
    frameCanvas.height = PROCESS_HEIGHT;

    let disposed = false;
    let syncing = false;
    let restartTimer = null;
    let syncFrameId = null;

    const syncBackground = (force = false) => {
      if (disposed || !source.duration || !background.duration) return;
      const progress = normalizedTime(source);
      const targetTime = progress * background.duration;
      if (force || Math.abs(background.currentTime - targetTime) > 0.045) {
        try {
          background.currentTime = targetTime;
        } catch {
          // Ignore transient seek errors until the media is seekable.
        }
      }
    };

    const normalizeRates = () => {
      setNormalizedPlaybackRate(source);
      setNormalizedPlaybackRate(background);
      syncBackground(true);
    };

    const playTogether = () => {
      if (syncing) return;
      syncing = true;
      syncBackground(true);
      playMuted(background);
      playMuted(source);
      window.setTimeout(() => {
        syncing = false;
      }, 0);
    };

    const pauseTogether = () => {
      background.pause();
      source.pause();
    };

    const seekTogether = () => syncBackground(true);

    const restartTogether = () => {
      if (disposed) return;
      source.pause();
      background.pause();
      source.currentTime = 0;
      background.currentTime = 0;
      restartTimer = window.setTimeout(playTogether, 0);
    };

    const draw = () => {
      if (disposed) return;
      if (source.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && source.videoWidth > 0) {
        frameContext.clearRect(0, 0, PROCESS_WIDTH, PROCESS_HEIGHT);
        frameContext.drawImage(source, 0, 0, PROCESS_WIDTH, PROCESS_HEIGHT);
        const image = frameContext.getImageData(0, 0, PROCESS_WIDTH, PROCESS_HEIGHT);
        if (!targetRef.current) targetRef.current = detectGreen(image);
        keyFrame(image, targetRef.current, KEY_SETTINGS);
        previousAlphaRef.current = stabilizeAlpha(image, previousAlphaRef.current);
        context.clearRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
        frameContext.putImageData(image, 0, 0);
        context.drawImage(frameCanvas, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
      }
      frameIdRef.current = typeof source.requestVideoFrameCallback === "function"
        ? source.requestVideoFrameCallback(draw)
        : window.requestAnimationFrame(draw);
    };

    const onTimeUpdate = () => syncBackground(false);
    const onMetadata = normalizeRates;
    const onSourcePlay = playTogether;
    const onSourcePause = pauseTogether;
    const onSourceSeeking = seekTogether;
    const onSourceEnded = restartTogether;
    const onBackgroundEnded = () => {
      if (!source.ended) syncBackground(true);
    };

    const maintainClock = () => {
      if (disposed) return;
      if (!source.paused && source.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        if (background.paused) playMuted(background);
        syncBackground(false);
      }
      syncFrameId = window.requestAnimationFrame(maintainClock);
    };

    source.muted = true;
    background.muted = true;
    source.playsInline = true;
    background.playsInline = true;
    source.loop = false;
    background.loop = false;

    source.addEventListener("loadedmetadata", onMetadata);
    background.addEventListener("loadedmetadata", onMetadata);
    source.addEventListener("play", onSourcePlay);
    source.addEventListener("pause", onSourcePause);
    source.addEventListener("seeking", onSourceSeeking);
    source.addEventListener("timeupdate", onTimeUpdate);
    source.addEventListener("ended", onSourceEnded);
    background.addEventListener("ended", onBackgroundEnded);

    source.load();
    background.load();
    normalizeRates();
    playTogether();
    maintainClock();
    draw();

    return () => {
      disposed = true;
      if (restartTimer) window.clearTimeout(restartTimer);
      if (syncFrameId !== null) window.cancelAnimationFrame(syncFrameId);
      if (frameIdRef.current !== null) {
        if (typeof source.cancelVideoFrameCallback === "function") source.cancelVideoFrameCallback(frameIdRef.current);
        else window.cancelAnimationFrame(frameIdRef.current);
      }
      source.pause();
      background.pause();
      source.removeEventListener("loadedmetadata", onMetadata);
      background.removeEventListener("loadedmetadata", onMetadata);
      source.removeEventListener("play", onSourcePlay);
      source.removeEventListener("pause", onSourcePause);
      source.removeEventListener("seeking", onSourceSeeking);
      source.removeEventListener("timeupdate", onTimeUpdate);
      source.removeEventListener("ended", onSourceEnded);
      background.removeEventListener("ended", onBackgroundEnded);
    };
  }, [sourceRef, backgroundRef, canvasRef]);
}

export default function Scene03Explainer({ before, background, beforeAlt, afterAlt, scene, title, text }) {
  const [position, setPosition] = useState(25);
  const sourceRef = useRef(null);
  const backgroundRef = useRef(null);
  const canvasRef = useRef(null);

  useScene03Renderer(sourceRef, backgroundRef, canvasRef);

  return (
    <article className="use-case-card use-case-slider-card scene03-explainer-card">
      <div className="use-case-card-head">
        <span>{scene}</span>
        <b>Before / After</b>
      </div>
      <div className="before-after-slider" style={{ "--split": `${position}%` }}>
        <video
          ref={sourceRef}
          className="before-after-image before-image"
          src={before}
          muted
          playsInline
          preload="auto"
          aria-label={beforeAlt}
        />
        <div className="before-after-after" style={{ clipPath: `inset(0 0 0 ${position}%)` }}>
          <video
            ref={backgroundRef}
            className="scene03-background-video"
            src={background}
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
          />
          <canvas ref={canvasRef} className="before-after-image scene03-keyed-canvas" aria-label={afterAlt} />
        </div>
        <label className="before-after-range">
          <span className="sr-only">Compare Before and After for {title}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={position}
            onChange={(event) => setPosition(Number(event.target.value))}
          />
        </label>
        <span className="before-after-label before-label">BEFORE</span>
        <span className="before-after-label after-label">AFTER</span>
        <span className="before-after-divider" aria-hidden="true"><span>↔</span></span>
      </div>
      <div className="use-case-copy">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </article>
  );
}
