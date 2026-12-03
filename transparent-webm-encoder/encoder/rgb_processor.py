"""Streaming RGB chroma-key processor for transparent VP9 WebM staging.

The pixel equations intentionally mirror ``removegreen.video/src/chroma.js``.
Frames are decoded as BT.709 RGB24, transformed one frame at a time with NumPy,
and piped as RGBA into a separate libvpx-vp9 encoder process. No full video is
buffered in Python memory.
"""
from __future__ import annotations

import os
import select
import subprocess
import time
from pathlib import Path
from threading import Event

import numpy as np


_COLORSPACES = {"bt709", "bt470bg", "bt601-6-525", "bt601-6-625", "smpte170m", "smpte240m", "bt2020"}
_COLOR_RANGES = {"tv", "mpeg", "pc", "jpeg"}


class EncodeCancelled(RuntimeError):
    """Raised when a queued/running staging job is cancelled."""


class EncodeTimedOut(TimeoutError):
    """Raised when the bounded encoder deadline is reached."""


def _round_js(values: np.ndarray) -> np.ndarray:
    """Round non-negative values like JavaScript Math.round."""
    return np.floor(values + 0.5)


def parse_key_color(value: str) -> tuple[int, int, int]:
    if not isinstance(value, str) or len(value) != 7 or value[0] != "#":
        raise ValueError("keyColor must be #RRGGBB")
    try:
        return tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))
    except ValueError as exc:
        raise ValueError("keyColor must be #RRGGBB") from exc


def decoder_color_filter(color_metadata: dict | None = None) -> str:
    """Select the input YUV-to-RGB matrix from ffprobe metadata.

    Tagged files keep their declared matrix/range. Untagged files retain the
    existing BT.709 fallback, which matches Chromium for the staging fixtures.
    """
    metadata = color_metadata or {}
    matrix = metadata.get("color_space")
    color_range = metadata.get("color_range")
    parts = [f"iall={matrix if matrix in _COLORSPACES else 'bt709'}"]
    if color_range in _COLOR_RANGES:
        parts.append(f"irange={color_range}")
    parts.extend(("all=bt709", "fast=1"))
    return "colorspace=" + ":".join(parts)


def process_frame(rgb24: bytes, width: int, height: int, settings: dict) -> bytes:
    """Apply the browser chroma equations to one RGB24 frame and return RGBA."""
    expected = width * height * 3
    if len(rgb24) != expected:
        raise ValueError(f"decoder returned {len(rgb24)} bytes, expected {expected}")
    tr, tg, tb = parse_key_color(settings["keyColor"])
    strength = float(settings["strength"])
    edge = float(settings["edge"])
    spill = float(settings["spillRemoval"])

    pixels = np.frombuffer(rgb24, dtype=np.uint8).reshape(-1, 3).astype(np.float64)
    r, g, b = pixels[:, 0], pixels[:, 1], pixels[:, 2]
    distance = np.sqrt((r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2)
    threshold = max(1.0, strength * 2.05)
    feather = max(1.0, edge * 1.275)
    distance_alpha = np.clip((distance - threshold) / feather, 0.0, 1.0)
    green_dominance = np.maximum(0.0, g - np.maximum(r, b))
    green_confidence = np.clip((green_dominance - 10.0) / 58.0, 0.0, 1.0)
    base_alpha = distance_alpha * (0.72 + green_confidence * 0.28)
    non_green_subject = np.clip((24.0 - green_dominance) / 24.0, 0.0, 1.0)
    max_channel = np.maximum.reduce([r, g, b])
    dark_detail = np.clip((150.0 - max_channel) / 90.0, 0.0, 1.0)
    mixed_edge = np.clip((70.0 - green_dominance) / 10.0, 0.0, 1.0)
    near_key_boundary = 1.0 - np.clip(distance_alpha, 0.0, 1.0)
    subject_distance = np.clip((distance - threshold * 0.75) / max(1.0, threshold * 0.25), 0.0, 1.0)
    fine_detail_protection = dark_detail * mixed_edge * near_key_boundary * subject_distance
    alpha = _round_js(
        np.clip(np.maximum(base_alpha, non_green_subject) + fine_detail_protection, 0.0, 1.0) * 255.0
    ).astype(np.uint8)
    green_edge = np.clip((green_dominance - 24.0) / 76.0, 0.0, 1.0)
    edge_alpha_mask = (green_dominance > 24.0) & (alpha < 245)
    alpha = np.where(edge_alpha_mask, _round_js(alpha.astype(np.float64) * (1.0 - green_edge * 0.62)), alpha).astype(np.uint8)

    rgba = np.empty((pixels.shape[0], 4), dtype=np.uint8)
    rgba[:, :3] = pixels.astype(np.uint8)
    # Match the browser implementation: Spill is an edge-only correction, not
    # a color grade. In particular, Spill=0 must preserve every RGB channel.
    if spill > 0:
        spill_factor = np.clip((green_dominance - spill / 3.0) / 90.0, 0.0, 1.0)
        edge_weight = 1.0 - alpha.astype(np.float64) / 255.0
        residual_green = np.maximum(0.0, g - np.maximum(r, b))
        reduction = _round_js(residual_green * (spill / 100.0) * spill_factor * edge_weight).astype(np.int16)
        eligible = (spill_factor > 0) & (edge_weight > 0) & (alpha > 0)
        green = pixels[:, 1].astype(np.int16)
        neutral_green = np.maximum(r, b).astype(np.int16)
        green[eligible] = np.maximum(neutral_green[eligible], green[eligible] - reduction[eligible])
        rgba[:, 1] = green.astype(np.uint8)
    rgba[:, 3] = alpha
    return rgba.tobytes()


def _terminate(process: subprocess.Popen | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)


def _read_exact(process: subprocess.Popen, size: int, deadline: float, cancel_event: Event) -> bytes:
    buffer = bytearray()
    fd = process.stdout.fileno()
    os.set_blocking(fd, False)
    while len(buffer) < size:
        if cancel_event.is_set():
            raise EncodeCancelled("job cancelled")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise EncodeTimedOut("RGB encoder deadline exceeded")
        ready, _, _ = select.select([fd], [], [], min(remaining, 1.0))
        if not ready:
            continue
        chunk = os.read(fd, size - len(buffer))
        if not chunk:
            return bytes(buffer)
        buffer.extend(chunk)
    return bytes(buffer)


def encode_rgb_video(
    input_path: Path,
    output_path: Path,
    settings: dict,
    *,
    cancel_event: Event | None = None,
    timeout_seconds: float = 240.0,
    process_registry: dict[str, subprocess.Popen] | None = None,
    job_id: str | None = None,
    color_metadata: dict | None = None,
) -> dict:
    """Run the streaming RGB processor and return measured frame statistics."""
    cancel_event = cancel_event or Event()
    width, height, fps = int(settings["width"]), int(settings["height"]), int(settings["fps"])
    frame_bytes = width * height * 3
    output_path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + timeout_seconds
    decoder = encoder = None
    frames = 0
    started = time.monotonic()
    try:
        decoder = subprocess.Popen(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(input_path),
                "-vf", f"scale={width}:{height}:flags=lanczos,{decoder_color_filter(color_metadata)},fps={fps},format=rgb24",
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-threads", "1", "pipe:1",
            ],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        encoder = subprocess.Popen(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
                "-pix_fmt", "rgba", "-s", f"{width}x{height}", "-r", str(fps), "-i", "pipe:0",
                "-an", "-t", str(settings["duration"]), "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p",
                "-auto-alt-ref", "0", "-lag-in-frames", "0", "-tile-columns", "0", "-tile-rows", "0", "-row-mt", "0", "-threads", "1", "-deadline", "realtime", "-cpu-used", "6", "-b:v", "2M",
                str(output_path),
            ],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        if process_registry is not None and job_id:
            process_registry[job_id] = encoder
        while True:
            frame = _read_exact(decoder, frame_bytes, deadline, cancel_event)
            if not frame:
                break
            if frames >= fps * int(settings["duration"]):
                break
            encoder.stdin.write(process_frame(frame, width, height, settings))
            frames += 1
            if time.monotonic() >= deadline:
                raise EncodeTimedOut("RGB encoder deadline exceeded")
        encoder.stdin.close()
        decoder_code = decoder.wait(timeout=max(1, deadline - time.monotonic()))
        encoder_code = encoder.wait(timeout=max(1, deadline - time.monotonic()))
        decoder_error = decoder.stderr.read().decode(errors="replace")
        encoder_error = encoder.stderr.read().decode(errors="replace")
        if decoder_code or encoder_code:
            raise RuntimeError((decoder_error + encoder_error)[-2000:] or "RGB encoder subprocess failed")
        if not output_path.exists() or output_path.stat().st_size == 0:
            raise RuntimeError("RGB encoder produced no output")
        return {
            "frames": frames,
            "width": width,
            "height": height,
            "fps": fps,
            "duration": round(frames / fps, 3),
            "elapsedSeconds": round(time.monotonic() - started, 3),
            "outputBytes": output_path.stat().st_size,
        }
    finally:
        if process_registry is not None and job_id:
            process_registry.pop(job_id, None)
        if encoder is not None and encoder.stdin and not encoder.stdin.closed:
            encoder.stdin.close()
        _terminate(decoder)
        _terminate(encoder)
