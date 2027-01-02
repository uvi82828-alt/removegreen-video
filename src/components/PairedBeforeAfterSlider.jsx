"use client";

import { useEffect, useRef, useState } from "react";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function drawComparison(video, canvas, position) {
  if (!video || !canvas || video.videoWidth < 2 || video.videoHeight < 1) return;
  const context = canvas.getContext("2d");
  if (!context) return;

  const width = canvas.width;
  const height = canvas.height;
  const halfWidth = video.videoWidth / 2;
  const splitX = (clamp(position, 0, 100) / 100) * width;

  context.clearRect(0, 0, width, height);
  // The left half of the paired source is the original Before frame.
  context.drawImage(video, 0, 0, halfWidth, video.videoHeight, 0, 0, width, height);
  // The right half is the real precomposed After frame. Canvas only crops it.
  context.save();
  context.beginPath();
  context.rect(splitX, 0, width - splitX, height);
  context.clip();
  context.drawImage(video, halfWidth, 0, halfWidth, video.videoHeight, 0, 0, width, height);
  context.restore();
}

function usePairedVideoRenderer(videoRef, canvasRef, position) {
  const frameRef = useRef(null);
  const positionRef = useRef(position);
  positionRef.current = position;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return undefined;

    let disposed = false;
    let fallbackStarted = false;
    let fallbackTimer = 0;
    let objectUrl = '';
    canvas.width = 960;
    canvas.height = 540;
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = 'auto';

    const loadBlobFallback = async () => {
      if (disposed || fallbackStarted || video.readyState >= HTMLMediaElement.HAVE_METADATA) return;
      fallbackStarted = true;
      try {
        const response = await fetch(video.currentSrc || video.src, { cache: 'force-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (disposed || !blob.size) return;
        objectUrl = URL.createObjectURL(blob);
        video.src = objectUrl;
        video.load();
        start();
      } catch {
        // Keep the original media error path; the canvas remains empty if both fail.
      }
    };

    const draw = () => {
      if (disposed) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        drawComparison(video, canvas, positionRef.current);
      }
      if (typeof video.requestVideoFrameCallback === "function") {
        frameRef.current = video.requestVideoFrameCallback(draw);
      } else {
        frameRef.current = window.requestAnimationFrame(draw);
      }
    };

    const start = () => {
      video.muted = true;
      video.play().catch(() => {});
    };
    const onCanPlay = () => {
      draw();
      start();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") start();
    };
    fallbackTimer = window.setTimeout(() => { void loadBlobFallback(); }, 2500);
    const card = canvas.closest(".use-case-slider-card");
    const observer = typeof IntersectionObserver === "function" && card
      ? new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) video.load();
            start();
            draw();
          }
        }, { threshold: 0.1 })
      : null;
    observer?.observe(card);
    video.addEventListener("loadeddata", start);
    video.addEventListener("loadeddata", draw);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("play", draw);
    document.addEventListener("visibilitychange", onVisibilityChange);
    video.load();
    start();
    draw();

    return () => {
      disposed = true;
      if (frameRef.current !== null) {
        if (typeof video.cancelVideoFrameCallback === "function") video.cancelVideoFrameCallback(frameRef.current);
        else window.cancelAnimationFrame(frameRef.current);
      }
      video.pause();
      window.clearTimeout(fallbackTimer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      video.removeEventListener("loadeddata", start);
      video.removeEventListener("loadeddata", draw);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("play", draw);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      observer?.disconnect();
    };
  }, [videoRef, canvasRef]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      drawComparison(video, canvas, position);
    }
  }, [videoRef, canvasRef, position]);
}

export default function PairedBeforeAfterSlider({ scene, title, text, paired, beforeAlt, afterAlt }) {
  const [position, setPosition] = useState(25);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  usePairedVideoRenderer(videoRef, canvasRef, position);

  return (
    <article className="use-case-card use-case-slider-card">
      <div className="use-case-card-head">
        <span>{scene}</span>
        <b>Before / After</b>
      </div>
      <div className="before-after-slider" style={{ "--split": `${position}%` }}>
        <video ref={videoRef} src={paired} muted playsInline preload="auto" className="paired-video-clock" aria-hidden="true" />
        <canvas
          ref={canvasRef}
          className="before-after-image paired-before-after-canvas"
          aria-label={`${beforeAlt}. ${afterAlt}. Use the comparison slider to reveal the After result.`}
        />
        <label className="before-after-range">
          <span className="sr-only">Compare Before and After for {title}</span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={position}
            onChange={(event) => setPosition(clamp(Number(event.target.value), 0, 100))}
            aria-label={`Compare Before and After for ${title}`}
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
