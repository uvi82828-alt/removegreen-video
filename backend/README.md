# RemoveGreen.video Backend

Cloudflare Workers backend for RemoveGreen.video P0 commercial system.

Implemented areas:
- Google Sign-In backend verification and JWT sessions (`POST /api/auth/google`, `GET /api/auth/me`).
- PayPal monthly subscriptions for `starter`, `creator`, `pro` with webhook idempotency.
- D1 schema for users, sessions, subscriptions, payments, credits ledger, upload objects, AI jobs, usage costs, refunds, provider config, webhook events.
- Credits reserve / release ledger for AI Green Screen Cleanup: `ceil(duration_seconds / 5) × 20`, max 60 seconds.
- R2 direct upload authorization via S3-compatible presigned PUT URL; files expire within 24h policy window.
- Queue-based AI job state machine (`queued`, `processing`, `finalizing`, `completed`, `failed`) and scheduled cleanup.
- fal.ai provider config stored in `provider_configs`; production fal payload remains gated until sandbox verification.

## Setup

1. Install dependencies:
   `npm install`

2. Create Cloudflare resources:
   - D1 database: `removegreen-video`
   - R2 bucket: `removegreen-video-temp`
   - Queue: `removegreen-ai-jobs`

3. Update `wrangler.toml`:
   - replace `REPLACE_WITH_D1_DATABASE_ID`
   - keep domain route commented until zone is ready

4. Configure secrets (values must be entered locally/dashboard, never committed):
   - `GOOGLE_CLIENT_ID`
   - `JWT_SECRET`
   - `PAYPAL_CLIENT_ID`
   - `PAYPAL_CLIENT_SECRET`
   - `PAYPAL_WEBHOOK_ID`
   - `PAYPAL_PLAN_STARTER_MONTHLY`
   - `PAYPAL_PLAN_CREATOR_MONTHLY`
   - `PAYPAL_PLAN_PRO_MONTHLY`
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`
   - `FAL_API_KEY` (only after fal.ai sandbox payload is confirmed)

5. Run local migration:
   `npm run db:migrate:local`

6. Verify:
   `npm run typecheck`
   `npm test`
   `npm run dev -- --port 8789`
   `curl http://127.0.0.1:8789/health`

## API contract

Auth:
- `POST /api/auth/google` body `{ "idToken": "..." }` -> `{ data: { user, token } }`
- `GET /api/auth/me` bearer token -> current user or null
- `POST /api/auth/logout` bearer token -> revokes session

Account/Credits:
- `GET /api/account` bearer token -> user, balance, subscription, recent jobs
- `GET /api/credits` bearer token -> balance/reserved/available
- `GET /api/credits/history` bearer token -> latest 20 ledger rows

PayPal:
- `GET /api/paypal/config` -> configured provider mode and the three monthly plan prices, Credits, and existing PayPal plan IDs; no credentials are exposed.
- `POST /api/paypal/subscription/create` bearer token, body `{ "plan": "starter|creator|pro" }` -> PayPal approval URL
- `POST /api/subscription/cancel` bearer token -> calls PayPal cancel and marks cancellation intent
- `POST /api/webhooks/paypal` -> validates PayPal signature and processes subscription/payment lifecycle idempotently

Uploads/AI:
- `POST /api/uploads/create` bearer token, body `{ "purpose": "ai_input", "contentType": "video/mp4", "byteSize": 12345, "fileName": "clip.mp4" }` -> presigned direct R2 PUT URL
- `POST /api/ai/enhance` bearer token, body `{ "inputKey": "tmp/...", "durationSeconds": 20, "resolution": "1080p", "idempotencyKey": "optional" }` -> reserves credits and queues job
- `GET /api/jobs/:id` bearer token -> job state

## Production gates still required

- PayPal Sandbox app/products/plans/webhook IDs must be created and configured.
- Remote D1 migration must be applied after `database_id` is known.
- R2 S3 credentials are required for browser direct upload signing.
- fal.ai VEED Green Screen payload must be sandbox-verified before enabling successful AI processing.
