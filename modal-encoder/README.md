# RemoveGreen Modal encoder

This directory is the staged VPS-to-Modal migration for video processing.

## Endpoints

The Modal app preserves the existing Worker contracts:

- WebM: `POST /encode`, `GET /health`
- MP4: `POST /v1/jobs`, `GET /health`

Both services accept short-lived Cloudflare R2 presigned URLs and call the existing Worker completion callback. They do not receive R2 access keys.

## Modal Secret

Create a Modal Secret named `removegreen-modal-encoder` with:

- `ENCODER_WORKER_SECRET` — Worker to encoder authentication
- `ENCODER_CALLBACK_SECRET` — encoder to Worker callback authentication
- `ENCODER_SHARED_SECRET` — MP4 compatibility alias; use the same value during migration
- `ENCODER_ALLOWED_ORIGIN=https://removegreen.video`
- `MAX_CONCURRENT_JOBS=1` — conservative initial MP4 limit
- `FFMPEG_PRESET=veryfast`
- `FFMPEG_CRF=20`

Do not commit these values. The Worker keeps only the matching `MODAL_ENCODER_SECRET` as a Cloudflare Secret.

## Deploy

```bash
modal token info
modal secret create removegreen-encoder ...
modal deploy modal-encoder/modal_app.py
```

The deployment is intentionally not run automatically from this repository until Modal authentication and the production Secret have been supplied. The Worker has staged `MODAL_WEBM_ENCODER_URL`, `MODAL_MP4_ENCODER_URL`, and `MODAL_ENCODER_SECRET` bindings, while legacy VPS endpoint variables remain as rollback-only fallbacks.

## Verification gate before cutover

1. Probe both Modal `/health` endpoints.
2. Submit a real short green-screen fixture through the Worker Queue.
3. Verify D1 transitions `queued -> processing -> completed`.
4. Verify the WebM is VP9 with `ALPHA_MODE=1` and decoded Alpha contains transparent pixels.
5. Verify output upload and browser download from R2.
6. Run two concurrent WebM jobs and confirm no loss or duplicate callbacks.
7. Verify a cold-start submission after Modal scales to zero.
8. Only then set the Modal URLs in the production Worker and remove the old VPS runtime variables, Tunnel, systemd, Docker Compose and monitoring references. Do not destroy the VPS itself without separate confirmation.
