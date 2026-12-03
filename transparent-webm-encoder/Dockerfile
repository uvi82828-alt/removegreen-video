FROM python:3.12-slim-bookworm@sha256:34386ef0cb081344d7ec1c103ba398e6e9f64e9ab3a1509accc92a4e24a07258

# FFmpeg is installed inside the image; the host FFmpeg is never used.
# The base distro is pinned to Bookworm for a reproducible staging runtime.
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg=7:5.1.9-0+deb12u1 libvpx7=1.12.0-1+deb12u5 \
    && rm -rf /var/lib/apt/lists/* \
    && ffmpeg -hide_banner -encoders | grep -q 'libvpx-vp9'

RUN python -m pip install --no-cache-dir --disable-pip-version-check numpy==2.1.3

WORKDIR /app
COPY encoder/server.py /app/encoder/server.py
COPY encoder/rgb_processor.py /app/encoder/rgb_processor.py
RUN python -m py_compile /app/encoder/server.py /app/encoder/rgb_processor.py

ENV PYTHONUNBUFFERED=1 \
    R2_DIR=/app/data/r2 \
    HOST=0.0.0.0 \
    PORT=8788
EXPOSE 8788
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD python -c "import json,urllib.request; d=json.load(urllib.request.urlopen('http://127.0.0.1:8788/health', timeout=2)); assert d['status']=='ok'"
CMD ["python", "/app/encoder/server.py"]
