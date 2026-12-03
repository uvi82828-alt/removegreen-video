"""RemoveGreen Modal migration.

Preserves the existing Worker contracts while replacing the VPS runtime:
- /encode: transparent WebM VP9 Alpha
- /v1/jobs: background MP4

Both endpoints accept Worker-issued R2 presigned URLs and callback to the
existing Worker completion routes. No R2 credentials are needed for video
jobs; Modal only receives short-lived capability URLs.
"""
import asyncio
import os
import subprocess
import sys
from pathlib import Path

import modal
from fastapi import FastAPI, Header, HTTPException

APP_NAME = "removegreen-video-encoder"
app = modal.App(APP_NAME)

webm_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "curl", "ca-certificates", "libvpx-dev")
    .pip_install("fastapi[standard]", "numpy")
    .add_local_file(Path(__file__).parent / "rgb_processor.py", "/root/encoder/rgb_processor.py")
    .add_local_file(Path(__file__).parent / "webm_server.py", "/root/encoder/webm_server.py")
)

# Reuse the proven MP4 service unchanged, replacing only its container runtime.
mp4_image = (
    modal.Image.from_registry("node:20-bookworm-slim", add_python="3.11")
    .apt_install("ffmpeg", "ca-certificates")
    .pip_install("fastapi[standard]", "numpy")
    .add_local_dir(Path(__file__).parent.parent / "mp4-encoder", "/app/mp4-encoder", copy=True)
    .run_commands("cd /app/mp4-encoder && npm install --omit=dev")
)

webm_api = FastAPI()
_mp4_process = None


def _check_secret(value: str | None):
    expected = os.environ.get("ENCODER_WORKER_SECRET") or os.environ.get("ENCODER_SHARED_SECRET", "")
    if not expected or value != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")


@app.function(
    image=webm_image,
    cpu=2,
    memory=4096,
    timeout=900,
    retries=1,
    max_containers=4,
    secrets=[
        modal.Secret.from_name("removegreen-modal-unified-v3"),
    ],
)
def process_webm(job: dict):
    # Import after Modal injects runtime variables and image paths.
    sys.path.insert(0, "/root/encoder")
    import webm_server
    webm_server.R2 = Path("/tmp/removegreen-r2")
    webm_server.R2.mkdir(parents=True, exist_ok=True)
    webm_server.ALLOWED_ORIGIN = os.environ.get("ENCODER_ALLOWED_ORIGIN", "https://removegreen.video").rstrip("/")
    webm_server.WORKER_SECRET = os.environ.get("ENCODER_WORKER_SECRET") or os.environ.get("ENCODER_SHARED_SECRET", "")
    webm_server.CALLBACK_SECRET = os.environ.get("ENCODER_CALLBACK_SECRET") or webm_server.WORKER_SECRET
    # Modal jobs can use a slower CPU-only RGB pipeline than the old VPS
    # deadline. Keep the same bounded timeout behavior, but allow enough time
    # for a real 720p fixture without falling back to local processing.
    os.environ.setdefault("ENCODER_MIN_TIMEOUT_SECONDS", "120")
    os.environ.setdefault("ENCODER_PROCESSING_MODE", "numpy")
    webm_server.encode(job)
    return {"accepted": True, "jobId": job.get("jobId")}


@webm_api.get("/health")
def webm_health():
    return {"status": "ok", "service": "removegreen-modal-webm-encoder", "queueDepth": 0, "concurrency": 4}


@webm_api.post("/encode")
async def webm_encode(job: dict, x_encoder_secret: str | None = Header(default=None)):
    _check_secret(x_encoder_secret)
    for key in ("jobId", "inputUrl", "outputUrl"):
        if not job.get(key):
            raise HTTPException(status_code=400, detail=f"{key} is required")
    # Existing encoder performs signed-URL, callback-path and settings checks.
    sys.path.insert(0, "/root/encoder")
    import webm_server
    try:
        webm_server.normalized_settings(job.get("settings", {}))
        webm_server.validate_worker_url(job["inputUrl"], "inputUrl")
        webm_server.validate_worker_url(job["outputUrl"], "outputUrl")
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    process_webm.spawn(job)
    return {"accepted": True, "jobId": job["jobId"], "queueDepth": 0}


@app.function(
    image=webm_image,
    secrets=[modal.Secret.from_name("removegreen-modal-unified-v3")],
    min_containers=0,
    max_containers=1,
)
@modal.asgi_app()
def webm_endpoint():
    return webm_api


@app.function(
    image=mp4_image,
    timeout=900,
    max_containers=4,
    secrets=[modal.Secret.from_name("removegreen-modal-unified-v3")],
)
@modal.web_server(8080, startup_timeout=120)
def mp4_endpoint():
    global _mp4_process
    if _mp4_process is None:
        env = os.environ.copy()
        env.setdefault("PORT", "8080")
        _mp4_process = subprocess.Popen(
            ["npm", "start"], cwd="/app/mp4-encoder", env=env
        )


def _benchmark_video(video_bytes: bytes, seconds: float, width: int, height: int, mode: str, preserve_source: bool = False):
    """Isolated benchmark helper; it never touches R2 or production D1."""
    import json
    import tempfile
    import threading
    sys.path.insert(0, "/root/encoder")
    import webm_server
    from rgb_processor import encode_rgb_video

    root = Path(tempfile.mkdtemp(prefix="removegreen-bench-"))
    source = root / "source.mp4"
    trimmed = root / "trimmed.mp4"
    output = root / "output.webm"
    source.write_bytes(video_bytes)
    try:
        if preserve_source:
            trimmed = source
        else:
            subprocess.run([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-stream_loop", "-1",
                "-i", str(source), "-t", str(seconds), "-vf", f"scale={width}:{height}:flags=lanczos",
                "-r", "30", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(trimmed),
            ], check=True, timeout=180)
        probe = webm_server.probe_path(trimmed)
        settings = webm_server.normalized_settings({
            "width": width, "height": height, "fps": 30, "duration": seconds,
            "strength": 60, "edge": 20, "spillRemoval": 30, "keyColor": "#22c55e",
        })
        cancel = threading.Event()
        os.environ["ENCODER_MIN_TIMEOUT_SECONDS"] = "900"
        started = __import__("time").monotonic()
        if mode == "native":
            metrics = webm_server.encode_native_video(trimmed, output, settings, cancel, {}, "benchmark", probe)
        else:
            metrics = encode_rgb_video(trimmed, output, settings, cancel_event=cancel, timeout_seconds=900, color_metadata=probe)
        alpha = webm_server.validate_alpha_output(output)
        metrics["wallSeconds"] = round(__import__("time").monotonic() - started, 3)
        return {"mode": mode, "input": probe, "metrics": metrics, "alpha": alpha}
    finally:
        import shutil
        shutil.rmtree(root, ignore_errors=True)


@app.function(image=webm_image, cpu=2, memory=4096, timeout=1200, max_containers=1)
def benchmark_2cpu(video_bytes: bytes, seconds: float, width: int, height: int, mode: str = "native"):
    return _benchmark_video(video_bytes, seconds, width, height, mode)


@app.function(image=webm_image, cpu=4, memory=4096, timeout=1200, max_containers=1)
def benchmark_4cpu(video_bytes: bytes, seconds: float, width: int, height: int, mode: str = "native"):
    return _benchmark_video(video_bytes, seconds, width, height, mode)


@app.function(image=webm_image, cpu=2, memory=4096, timeout=1200, max_containers=1)
def benchmark_source_2cpu(video_bytes: bytes, seconds: float, width: int, height: int, mode: str = "numpy"):
    return _benchmark_video(video_bytes, seconds, width, height, mode, preserve_source=True)


@app.function(image=webm_image, cpu=4, memory=4096, timeout=1200, max_containers=1)
def benchmark_source_4cpu(video_bytes: bytes, seconds: float, width: int, height: int, mode: str = "numpy"):
    return _benchmark_video(video_bytes, seconds, width, height, mode, preserve_source=True)
