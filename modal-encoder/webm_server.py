#!/usr/bin/env python3
"""Single-concurrency VP9-alpha encoder service.

The service accepts Worker-issued URLs and never needs R2 credentials. It is
intentionally small and deterministic so the Docker image is the runtime
boundary for ffmpeg/libvpx.
"""
import json
import os
import queue
import re
import resource
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event

from rgb_processor import EncodeCancelled, EncodeTimedOut, encode_rgb_video

R2 = Path(os.getenv("R2_DIR", str(Path(__file__).resolve().parents[1] / "data/r2")))
R2.mkdir(parents=True, exist_ok=True)
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8788"))
WORKER_SECRET = os.getenv("ENCODER_WORKER_SECRET", os.getenv("ENCODER_CALLBACK_SECRET", ""))
CALLBACK_SECRET = os.getenv("ENCODER_CALLBACK_SECRET", WORKER_SECRET)
ALLOWED_ORIGIN = os.getenv("ENCODER_ALLOWED_ORIGIN", "").rstrip("/")


def allowed_origins():
    return {item.strip().rstrip("/") for item in ALLOWED_ORIGIN.split(",") if item.strip()}
MAX_BODY_BYTES = 64 * 1024
# One running job plus at most one waiting job. FFmpeg itself is never run concurrently.
JOBS = queue.Queue(maxsize=1)
CANCEL_EVENTS = {}
ACTIVE_PROCESSES = {}
CANCEL_LOCK = threading.Lock()


def tool_version(binary, component=None):
    """Return a short, non-sensitive version string for health diagnostics."""
    try:
        result = subprocess.run([binary, "-version"], capture_output=True, text=True, timeout=5, check=True)
        first = result.stdout.splitlines()[0] if result.stdout else "unknown"
        if component == "libvpx":
            package = subprocess.run(["dpkg-query", "-W", "-f=${Package}=${Version}", "libvpx7"], capture_output=True, text=True, timeout=5)
            if package.returncode == 0 and package.stdout.strip():
                return package.stdout.strip()
        if component:
            for line in result.stdout.splitlines():
                if component in line.lower():
                    return f"{first}; {line.strip()}"
        return first
    except (OSError, subprocess.SubprocessError) as exc:
        return f"unavailable: {exc}"


def fetch_input(url):
    path = R2 / "_work" / f"input-{time.time_ns()}"
    path.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--location", "--max-time", "60",
         "--user-agent", "Mozilla/5.0 (compatible; RemoveGreenEncoder/1.0)", url, "-o", str(path)],
        capture_output=True, text=True, timeout=70,
    )
    if result.returncode:
        path.unlink(missing_ok=True)
        raise RuntimeError(result.stderr[-1000:] or "input download failed")
    if not path.exists() or path.stat().st_size == 0:
        path.unlink(missing_ok=True)
        raise ValueError("input object is empty")
    return path


def upload_output(url, path):
    result = subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--max-time", "120",
         "--user-agent", "Mozilla/5.0 (compatible; RemoveGreenEncoder/1.0)",
         "-X", "PUT", "-H", "Content-Type: video/webm", "--data-binary", f"@{path}", url],
        capture_output=True, text=True, timeout=130,
    )
    if result.returncode:
        raise RuntimeError(result.stderr[-1000:] or "output upload failed")


def validate_worker_url(value, label):
    """Accept only Worker-issued HTTP(S) capability URLs, never object keys."""
    from urllib.parse import urlparse
    parsed = urlparse(value)
    origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
    if parsed.scheme not in ("https", "http") or not parsed.netloc or parsed.username or parsed.password:
        raise ValueError(f"{label} must be an absolute HTTP(S) URL")
    is_r2_signed_url = parsed.hostname.endswith(".r2.cloudflarestorage.com")
    if allowed_origins() and origin not in allowed_origins() and not is_r2_signed_url:
        raise ValueError(f"{label} origin is not allowed")
    if "token=" not in parsed.query and "X-Amz-Signature=" not in parsed.query:
        raise ValueError(f"{label} must contain a signed token")


def normalized_settings(value):
    if not isinstance(value, dict):
        raise ValueError("settings must be an object")
    out = {}
    for key, default in (("strength", 60), ("edge", 20), ("spillRemoval", 30)):
        # Keep accepting the old internal spelling during staging migration.
        source_key = "spill" if key == "spillRemoval" and "spillRemoval" not in value else key
        v = value.get(source_key, default)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 100:
            raise ValueError(f"{key} must be a number between 0 and 100")
        out[key] = float(v)
    color = value.get("keyColor", "#22c55e")
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise ValueError("keyColor must be #RRGGBB")
    out["keyColor"] = color
    # 720p/30s is the free local-compatible profile. 1080p/60s is the paid cloud profile.
    is_1080p = value.get("width", 1280) == 1920 and value.get("height", 720) == 1080
    max_width, max_height, max_duration = (1920, 1080, 60) if is_1080p else (1280, 720, 30)
    for key, default, upper in (("width", 1280, max_width), ("height", 720, max_height), ("fps", 30, 30)):
        v = value.get(key, default)
        if isinstance(v, bool) or not isinstance(v, int) or v < 1 or v > upper:
            raise ValueError(f"{key} must be an integer <= {upper}")
        out[key] = v
    # D1 stores source duration as REAL (for example 5.241 seconds). Keep
    # frame geometry/fps integral, but accept a finite fractional duration.
    duration = value.get("duration", 30)
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or duration <= 0 or duration > max_duration:
        raise ValueError(f"duration must be a number <= {max_duration}")
    out["duration"] = float(duration)
    return out


def filter_for(settings):
    """Build a straight-alpha filter graph with an explicit YUV/RGB contract.

    FFmpeg's chromakey filter operates on YUV(A) frames.  Its ``yuv`` option
    controls the *key-color argument*, not the frame pixel format: yuv=0 means
    the hexadecimal color is RGB and is converted to YUV internally; yuv=1
    would mean that the hexadecimal components are already Y/U/V values.

    Do not force YUVA -> RGBA before chromakey or pass YUVA through an RGB
    filter with alpha attached.  On the recovered real fixture that implicit
    alpha-aware conversion changes retained RGB (green disappears from the
    subject before VP9).  We therefore:

    1. convert the untagged HD source explicitly as BT.709, then branch it;
    2. key one branch in YUVA444P with yuv=0 (RGB key color, converted by FFmpeg);
    3. preserve the other branch as non-premultiplied RGB24;
    4. run optional despill on RGB24 only and merge the keyed alpha back;
    5. downsample once to YUVA420P for VP9 alpha.
    """
    # P0 staging guard: browser Strength is RGB-distance based while FFmpeg
    # chromakey similarity is YUV-distance based. Do not let high Strength
    # values erase the entire subject until the mapping is calibrated.
    max_similarity = float(os.getenv("REMOVEGREEN_MAX_FFMPEG_SIMILARITY", "0.060"))
    if not 0.002 <= max_similarity <= 0.99:
        raise ValueError("REMOVEGREEN_MAX_FFMPEG_SIMILARITY must be between 0.002 and 0.99")
    similarity = max(0.002, min(max_similarity, settings["strength"] * 2.05 / 441.67))
    blend = max(0.002, min(0.99, settings["edge"] * 1.275 / 441.67))
    spill = max(0, min(1, settings["spillRemoval"] / 100))
    # Chromium treats an untagged HD YUV video as BT.709. FFmpeg otherwise
    # falls back to a legacy matrix for this fixture, changing G=24 into G=0
    # before the alpha is ever encoded. Make the conversion explicit and keep
    # the RGB source branch independent from chromakey's YUVA branch.
    prefix = (
        f"scale={settings['width']}:{settings['height']}:flags=lanczos,"
        "colorspace=iall=bt709:all=bt709:fast=1,format=rgb24,split=2[source][key]"
    )
    key = (
        f"[key]format=yuva444p,"
        f"chromakey={settings['keyColor']}:similarity={similarity:.6f}:blend={blend:.6f}:yuv=0,"
        "alphaextract[a]"
    )
    color = "[source]format=rgb24"
    # Global FFmpeg despill changes neutral foreground colors (the recovered
    # astronaut fixture becomes magenta/purple). Keep it opt-in until a
    # calibrated foreground-only despill filter is available.
    if spill > 0 and os.getenv("REMOVEGREEN_NATIVE_DESPILL", "0") == "1":
        color += f",despill=green:mix={spill:.3f}:expand=1"
    return f"{prefix};{key};{color}[rgb];[rgb][a]alphamerge,format=yuva420p[out]"


def probe_path(path, require_metadata=True):
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,pix_fmt,width,height,r_frame_rate,duration,color_space,color_range,color_transfer,color_primaries:stream_tags=ALPHA_MODE:format=duration",
        "-of", "json", str(path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise ValueError(result.stderr[-1000:] or "ffprobe failed")
    data = json.loads(result.stdout)
    stream = data.get("streams", [{}])[0]
    rate = stream.get("r_frame_rate", "0/1").split("/")
    fps = float(rate[0]) / float(rate[1] or 1)
    format_duration = float((data.get("format") or {}).get("duration") or 0)
    duration = float(stream.get("duration") or format_duration or 0)
    if require_metadata and (not stream.get("width") or not stream.get("height") or duration <= 0):
        raise ValueError("video stream metadata is incomplete")
    tags = stream.get("tags") or {}
    alpha_tag = str(tags.get("ALPHA_MODE") or tags.get("alpha_mode") or "")
    codec = str(stream.get("codec_name") or "")
    alpha_container_signal = codec == "vp9" and alpha_tag == "1"
    return {
        "codec": codec,
        "pix_fmt": str(stream.get("pix_fmt") or ""),
        "alpha_mode": str(stream.get("alpha_mode") or ""),
        "alpha_container_signal": alpha_container_signal,
        "width": int(stream["width"]) if stream.get("width") else 0,
        "height": int(stream["height"]),
        "fps": fps,
        "duration": duration,
        "color_space": stream.get("color_space") or "unknown",
        "color_range": stream.get("color_range") or "unknown",
        "color_transfer": stream.get("color_transfer") or "unknown",
        "color_primaries": stream.get("color_primaries") or "unknown",
    }


def validate_alpha_output(path):
    """Prove Alpha using VP9 container signaling plus decoded gray Alpha."""
    probe = probe_path(path, require_metadata=False)
    if not probe["alpha_container_signal"]:
        raise ValueError(
            "encoded WebM is not a VP9 Alpha candidate: "
            f"codec={probe['codec']} pix_fmt={probe['pix_fmt']} "
            f"ALPHA_MODE={probe['alpha_mode']}"
        )
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-c:v", "libvpx-vp9",
        "-i", str(path), "-an", "-vf", "alphaextract", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
    ]
    process = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    transparent = opaque = partial = total = 0
    try:
        while True:
            chunk = process.stdout.read(1024 * 1024)
            if not chunk:
                break
            transparent += sum(value < 255 for value in chunk)
            opaque += sum(value == 255 for value in chunk)
            partial += sum(0 < value < 255 for value in chunk)
            total += len(chunk)
        stderr = process.stderr.read().decode(errors="replace")
        if process.wait() != 0:
            raise ValueError(stderr[-1000:] or "could not decode encoded WebM Alpha")
        if not total or transparent < 16:
            raise ValueError(
                "encoded WebM failed Alpha validation: "
                f"pixels={total} transparent={transparent} partial={partial} opaque={opaque}"
            )
        return {
            "hasAlphaContainerSignal": True,
            "hasDecodedTransparency": True,
            "codec": probe["codec"],
            "alphaDecoder": "libvpx-vp9",
            "transparent": transparent,
            "partial": partial,
            "opaque": opaque,
            "pixels": total,
        }
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()


def callback(job, payload):
    callback_url = job.get("callbackUrl")
    if not callback_url:
        return
    data = json.dumps({
        "jobId": job["jobId"],
        "attemptId": job.get("attemptId"),
        "callbackEventId": f"{job.get('attemptId', 'unknown')}:{payload['status']}",
        **payload,
    }).encode()
    # Edge security can reject one callback before it reaches the Worker. The
    # output upload has already happened for a successful encode, so retry the
    # notification without turning a callback failure into an FFmpeg failure.
    last_error = None
    print(f"callback start job={job.get('jobId')} status={payload.get('status')} url={callback_url}", flush=True)
    for attempt in range(4):
        request = urllib.request.Request(
            callback_url,
            data=data,
            method="POST",
            headers={"Content-Type": "application/json", "Accept": "application/json", "X-Encoder-Secret": CALLBACK_SECRET, "User-Agent": "RemoveGreenEncoder/1.0"},
        )
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                response.read()
                if 200 <= response.status < 300:
                    print(f"callback delivered job={job.get('jobId')} status={response.status}", flush=True)
                    return
                last_error = f"HTTP {response.status}"
        except Exception as exc:
            last_error = str(exc)
        if attempt < 3:
            time.sleep(2 ** attempt)
    print(f"callback failed job={job.get('jobId')} after 4 attempts: {last_error}", flush=True)
    raise RuntimeError(f"callback delivery failed after 4 attempts: {last_error}")


def encode(job):
    inp = out = None
    started = time.monotonic()
    try:
        print(f"encode start job={job.get('jobId')}", flush=True)
        settings = normalized_settings(job.get("settings", {}))
        validate_worker_url(job["inputUrl"], "inputUrl")
        validate_worker_url(job["outputUrl"], "outputUrl")
        inp = fetch_input(job["inputUrl"])
        metadata = probe_path(inp)
        print(f"input probe job={job.get('jobId')} metadata={metadata}", flush=True)
        print(
            "input color metadata "
            f"space={metadata['color_space']} range={metadata['color_range']} "
            f"transfer={metadata['color_transfer']} primaries={metadata['color_primaries']}",
            flush=True,
        )
        # Browser/ffprobe timing can report nominal 30fps sources as 30.30fps
        # (for example 30/1 time bases). Keep the source gate aligned with the
        # frontend tolerance while still rejecting genuinely high-frame-rate input.
        if metadata["width"] > 1920 or metadata["height"] > 1080 or metadata["fps"] > 30.5 or metadata["duration"] > 60.0001:
            raise ValueError("video exceeds maximum 1920x1080, 30fps, or 60 seconds")
        out = R2 / "_work" / f"output-{time.time_ns()}.webm"
        out.parent.mkdir(parents=True, exist_ok=True)
        with CANCEL_LOCK:
            cancel_event = CANCEL_EVENTS.setdefault(job["jobId"], Event())
        if os.getenv("ENCODER_PROCESSING_MODE", "numpy") == "native":
            metrics = encode_native_video(
                inp, out, settings, cancel_event, ACTIVE_PROCESSES, job["jobId"], metadata
            )
        else:
            metrics = encode_rgb_video(
                inp,
                out,
                settings,
                cancel_event=cancel_event,
                timeout_seconds=max(float(os.getenv("ENCODER_MIN_TIMEOUT_SECONDS", "120")), float(os.getenv("ENCODER_TIMEOUT_MULTIPLIER", "3")) * settings["duration"] + 30),
                process_registry=ACTIVE_PROCESSES,
                job_id=job["jobId"],
                color_metadata=metadata,
            )
        output_bytes = metrics["outputBytes"]
        alpha = validate_alpha_output(out)
        print(
            "encode alpha validated "
            f"job={job.get('jobId')} transparent={alpha['transparent']} "
            f"partial={alpha['partial']} opaque={alpha['opaque']}",
            flush=True,
        )
        upload_output(job["outputUrl"], out)
        print(f"encode output uploaded job={job.get('jobId')} bytes={output_bytes}", flush=True)
        callback(job, {"status": "completed", "error": None, "outputBytes": output_bytes, "durationMs": round((time.monotonic() - started) * 1000), "encode": metrics, "alpha": alpha})
    except Exception as exc:
        print(f"encode failed job={job.get('jobId')}: {exc}", flush=True)
        callback(job, {"status": "failed", "error": str(exc), "outputBytes": 0, "durationMs": round((time.monotonic() - started) * 1000)})
    finally:
        active_before = job.get("jobId") in ACTIVE_PROCESSES
        with CANCEL_LOCK:
            CANCEL_EVENTS.pop(job.get("jobId"), None)
            ACTIVE_PROCESSES.pop(job.get("jobId"), None)
        for path in (inp, out):
            if path:
                try:
                    path.unlink()
                except FileNotFoundError:
                    pass
        print(
            f"encode cleanup job={job.get('jobId')} active_before={active_before} input_exists={bool(inp and inp.exists())} output_exists={bool(out and out.exists())}",
            flush=True,
        )


def encode_native_video(input_path, output_path, settings, cancel_event, process_registry, job_id, color_metadata):
    """Run the equivalent Alpha filter graph entirely inside FFmpeg."""
    started = time.monotonic()
    timeout = max(float(os.getenv("ENCODER_MIN_TIMEOUT_SECONDS", "120")), settings["duration"] * 3 + 30)
    filter_graph = filter_for(settings)
    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(input_path),
        "-filter_complex", filter_graph, "-map", "[out]", "-an", "-t", str(settings["duration"]),
        "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0",
        "-deadline", "realtime", "-cpu-used", "6", "-threads", "2", "-b:v", "2M", str(output_path),
    ]
    print(f"native start job={job_id} command_threads=2", flush=True)
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if process_registry is not None and job_id:
        process_registry[job_id] = process
    try:
        while process.poll() is None:
            if cancel_event.is_set():
                process.terminate()
                raise EncodeCancelled("job cancelled")
            if time.monotonic() - started >= timeout:
                process.terminate()
                raise EncodeTimedOut("native FFmpeg encoder deadline exceeded")
            time.sleep(0.25)
        stderr = process.stderr.read().decode(errors="replace")
        if process.returncode != 0:
            raise RuntimeError(stderr[-2000:] or "native FFmpeg encoder failed")
        result = {
            "mode": "native-ffmpeg",
            "elapsedSeconds": round(time.monotonic() - started, 3),
            "outputBytes": output_path.stat().st_size if output_path.exists() else 0,
            "cpuSeconds": round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_utime, 3),
            "maxRssMb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
        }
        print(f"native complete {result}", flush=True)
        return result
    finally:
        if process_registry is not None and job_id:
            process_registry.pop(job_id, None)
        if process.poll() is None:
            process.kill()
            process.wait()


def worker():
    while True:
        job = JOBS.get()
        try:
            encode(job)
        finally:
            JOBS.task_done()


threading.Thread(target=worker, daemon=True, name="encoder-single-worker").start()


class Handler(BaseHTTPRequestHandler):
    def send_json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            raise ValueError("request body must be between 1 byte and 64 KiB")
        return json.loads(self.rfile.read(length))

    def do_POST(self):
        print(f"POST {self.path}", flush=True)
        if self.path not in ("/encode", "/probe", "/cancel", "/api/encode", "/api/probe", "/api/cancel"):
            return self.send_json(404, {"error": "not found"})
        try:
            if not WORKER_SECRET or self.headers.get("X-Encoder-Secret") != WORKER_SECRET:
                raise PermissionError("unauthorized")
            body = self.read_json()
            if self.path in ("/cancel", "/api/cancel"):
                job_id = body.get("jobId")
                if not isinstance(job_id, str) or not job_id:
                    raise ValueError("jobId is required")
                with CANCEL_LOCK:
                    event = CANCEL_EVENTS.setdefault(job_id, Event())
                    event.set()
                    process = ACTIVE_PROCESSES.get(job_id)
                    if process is not None and process.poll() is None:
                        process.terminate()
                return self.send_json(202, {"accepted": True, "jobId": job_id, "cancelRequested": True})
            is_encode = self.path in ("/encode", "/api/encode")
            for key in ("jobId", "inputUrl", "outputUrl") if is_encode else ("inputUrl",):
                if not body.get(key):
                    raise ValueError(f"{key} is required")
            validate_worker_url(body["inputUrl"], "inputUrl")
            if not is_encode:
                inp = fetch_input(body["inputUrl"])
                try:
                    return self.send_json(200, probe_path(inp))
                finally:
                    inp.unlink(missing_ok=True)
            validate_worker_url(body["outputUrl"], "outputUrl")
            if body.get("callbackUrl"):
                callback = body["callbackUrl"]
                callback_origin = f"{urllib.parse.urlparse(callback).scheme}://{urllib.parse.urlparse(callback).netloc}".rstrip("/")
                if not allowed_origins() or callback_origin not in allowed_origins() or not urllib.parse.urlparse(callback).path.startswith("/api/encoder/webm/") or not urllib.parse.urlparse(callback).path.endswith("/complete"):
                    raise ValueError("callbackUrl must target the configured Worker WebM callback path")
            normalized_settings(body.get("settings", {}))
            JOBS.put_nowait(body)
            return self.send_json(202, {"accepted": True, "jobId": body["jobId"], "queueDepth": JOBS.qsize()})
        except queue.Full:
            return self.send_json(429, {"error": "encoder queue is full"})
        except PermissionError as exc:
            print(f"request rejected: {exc}", flush=True)
            return self.send_json(401, {"error": str(exc)})
        except (ValueError, json.JSONDecodeError, KeyError) as exc:
            print(f"request rejected: {exc}", flush=True)
            return self.send_json(400, {"error": str(exc)})

    def do_GET(self):
        if self.path.startswith("/encode?"):
            try:
                if not WORKER_SECRET or self.headers.get("X-Encoder-Secret") != WORKER_SECRET:
                    raise PermissionError("unauthorized")
                query = urllib.parse.urlparse(self.path).query
                payload = urllib.parse.parse_qs(query).get("payload", [""])[0]
                body = json.loads(payload)
                for key in ("jobId", "inputUrl", "outputUrl"):
                    if not body.get(key):
                        raise ValueError(f"{key} is required")
                validate_worker_url(body["inputUrl"], "inputUrl")
                validate_worker_url(body["outputUrl"], "outputUrl")
                if body.get("callbackUrl") and (not ALLOWED_ORIGIN or not body["callbackUrl"].startswith(f"{ALLOWED_ORIGIN}/internal/jobs/") or not body["callbackUrl"].endswith("/callback")):
                    raise ValueError("callbackUrl must target the configured Worker callback path")
                normalized_settings(body.get("settings", {}))
                JOBS.put_nowait(body)
                return self.send_json(202, {"accepted": True, "jobId": body["jobId"], "queueDepth": JOBS.qsize()})
            except queue.Full:
                return self.send_json(429, {"error": "encoder queue is full"})
            except PermissionError as exc:
                return self.send_json(401, {"error": str(exc)})
            except (ValueError, json.JSONDecodeError, KeyError) as exc:
                return self.send_json(400, {"error": str(exc)})
        if self.path == "/health":
            return self.send_json(200, {
                "status": "ok",
                "service": "transparent-webm-encoder",
                "queueDepth": JOBS.qsize(),
                "concurrency": 1,
                "ffmpeg": tool_version("ffmpeg"),
                "libvpx": tool_version("ffmpeg", "libvpx"),
            })
        return self.send_json(404, {"error": "not found"})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    print(f"encoder listening on http://{HOST}:{PORT} concurrency=1", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
