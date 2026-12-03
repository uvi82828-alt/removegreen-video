"use client";

import { useEffect, useRef, useState } from "react";

const TARGET_DURATION = 5;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function progressOf(video) {
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return 0;
  return clamp(video.currentTime / video.duration, 0, 1);
}

function setProgress(video, progress) {
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
  try {
    video.currentTime = clamp(progress, 0, 1) * video.duration;
  } catch {
    // The browser may reject a seek before the media has a seekable range.
  }
}

function normalizeRate(video) {
  if (video && Number.isFinite(video.duration) && video.duration > 0) {
    video.playbackRate = video.duration / TARGET_DURATION;
  }
}

function playMuted(video) {
  if (!video) return;
  video.muted = true;
  video.play().catch(() => {});
}

function useSynchronizedVideos(beforeRef, afterRef, enabled) {
  useEffect(() => {
    if (!enabled) return undefined;
    const before = beforeRef.current;
    const after = afterRef.current;
    if (!before || !after) return undefined;

    let disposed = false;
    let frameId = null;
    let restartTimer = null;
    let syncing = false;

    const syncAfter = (force = false) => {
      if (!before.duration || !after.duration) return;
      const target = progressOf(before);
      if (force || Math.abs(progressOf(after) - target) > 0.012) setProgress(after, target);
    };

    const startTogether = () => {
      if (syncing || disposed) return;
      syncing = true;
      normalizeRate(before);
      normalizeRate(after);
      syncAfter(true);
      playMuted(after);
      playMuted(before);
      window.setTimeout(() => { syncing = false; }, 0);
    };

    const pauseTogether = () => after.pause();
    const seekTogether = () => syncAfter(true);
    const restartTogether = () => {
      if (disposed) return;
      before.pause();
      after.pause();
      setProgress(before, 0);
      setProgress(after, 0);
      restartTimer = window.setTimeout(startTogether, 0);
    };

    const maintainClock = () => {
      if (disposed) return;
      if (!before.paused && before.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        if (after.paused) playMuted(after);
        syncAfter(false);
      }
      frameId = window.requestAnimationFrame(maintainClock);
    };

    const onMetadata = () => {
      normalizeRate(before);
      normalizeRate(after);
      syncAfter(true);
    };
    const onMediaReady = () => {
      normalizeRate(before);
      normalizeRate(after);
      syncAfter(true);
      if (!before.paused) playMuted(after);
      if (before.paused && before.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) startTogether();
    };

    before.muted = true;
    after.muted = true;
    before.playsInline = true;
    after.playsInline = true;
    before.loop = false;
    after.loop = false;
    before.addEventListener("loadedmetadata", onMetadata);
    after.addEventListener("loadedmetadata", onMetadata);
    before.addEventListener("loadeddata", onMediaReady);
    after.addEventListener("loadeddata", onMediaReady);
    before.addEventListener("canplay", onMediaReady);
    after.addEventListener("canplay", onMediaReady);
    before.addEventListener("play", startTogether);
    before.addEventListener("pause", pauseTogether);
    before.addEventListener("seeking", seekTogether);
    before.addEventListener("timeupdate", seekTogether);
    before.addEventListener("ended", restartTogether);
    before.load();
    after.load();
    normalizeRate(before);
    normalizeRate(after);
    startTogether();
    maintainClock();

    return () => {
      disposed = true;
      if (restartTimer) window.clearTimeout(restartTimer);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      before.pause();
      after.pause();
      before.removeEventListener("loadedmetadata", onMetadata);
      after.removeEventListener("loadedmetadata", onMetadata);
      before.removeEventListener("loadeddata", onMediaReady);
      after.removeEventListener("loadeddata", onMediaReady);
      before.removeEventListener("canplay", onMediaReady);
      after.removeEventListener("canplay", onMediaReady);
      before.removeEventListener("play", startTogether);
      before.removeEventListener("pause", pauseTogether);
      before.removeEventListener("seeking", seekTogether);
      before.removeEventListener("timeupdate", seekTogether);
      before.removeEventListener("ended", restartTogether);
    };
  }, [beforeRef, afterRef]);
}

function Media({ src, alt, type, className, refProp }) {
  if (type === "video") {
    return <video ref={refProp} className={className} src={src} muted playsInline preload="auto" aria-label={alt} />;
  }
  return <img ref={refProp} className={className} src={src} alt={alt} draggable="false" />;
}

export default function BeforeAfterSlider({ scene, title, text, before, after, beforeAlt, afterAlt, mediaType = "video" }) {
  const [position, setPosition] = useState(25);
  const beforeRef = useRef(null);
  const afterRef = useRef(null);

  useSynchronizedVideos(beforeRef, afterRef, mediaType === "video");

  return (
    <article className="use-case-card use-case-slider-card">
      <div className="use-case-card-head">
        <span>{scene}</span>
        <b>Before / After</b>
      </div>
      <div className="before-after-slider" style={{ "--split": `${position}%` }}>
        <Media src={before} alt={beforeAlt} type={mediaType} refProp={beforeRef} className="before-after-image before-image" />
        <div className="before-after-after" style={{ clipPath: `inset(0 0 0 ${position}%)` }}>
          <Media src={after} alt={afterAlt} type={mediaType} refProp={afterRef} className="before-after-image after-image" />
        </div>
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
