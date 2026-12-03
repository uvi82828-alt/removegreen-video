# Transparent WebM encoder

This is the validated single-worker VP9 Alpha encoder copied from the standalone test project.

## Runtime variables

- `ENCODER_WORKER_SECRET`: shared secret expected on Worker -> Encoder `/encode` requests.
- `ENCODER_CALLBACK_SECRET`: shared secret sent on Encoder -> Worker callbacks.
- `ENCODER_ALLOWED_ORIGIN`: exact Worker origin, for example `https://staging.example.com`.
- `R2_DIR`, `HOST`, `PORT`: local work directory and listener settings.

The Encoder has no R2 credentials. It only consumes Worker-issued presigned URLs. The Worker keeps the browser-facing `WEBM_ENCODER_SECRET`; configure its value equal to `ENCODER_WORKER_SECRET` and `ENCODER_CALLBACK_SECRET` unless separate secrets are intentionally used.

The queue is bounded to one waiting job and one active job. Temporary input/output files are removed in `finally`, and VP9 Alpha is decoded as RGBA before the output upload is accepted.
