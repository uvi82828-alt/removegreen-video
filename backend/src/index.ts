import { calculateAiEnhanceCredits, parseAiPricingConfig } from './pricing';
import { calculateMp4ExportCredits, calculateTransparentWebmExportCredits, calculateExpressWebmExportCredits, getExportDurationLimit } from '../../shared/pricing';

type Plan = 'free' | 'starter' | 'creator' | 'pro';
type JobStatus = 'queued' | 'processing' | 'finalizing' | 'completed' | 'failed';
type QueueMessage = { kind?: 'ai' | 'mp4' | 'webm'; jobId: string };

type Env = {
  DB: D1Database;
  R2_BUCKET?: R2Bucket;
  AI_QUEUE?: Queue<QueueMessage>;
  GOOGLE_CLIENT_ID?: string;
  JWT_SECRET?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_PLAN_STARTER_MONTHLY?: string;
  PAYPAL_PLAN_CREATOR_MONTHLY?: string;
  PAYPAL_PLAN_PRO_MONTHLY?: string;
  PAYPAL_MODE?: string;
  APP_BASE_URL?: string;
  ALLOWED_ORIGINS?: string;
  FAL_API_KEY?: string;
  FAL_GREEN_SCREEN_MODEL_ENDPOINT?: string;
  FAL_FAST_MODEL_ENDPOINT?: string;
  AI_PRICING_CONFIG?: string;
  UPLOAD_URL_TTL_SECONDS?: string;
  RESULT_TTL_HOURS?: string;
  ENCODER_URL?: string;
  ENCODER_SHARED_SECRET?: string;
  WEBM_ENCODER_URL?: string;
  WEBM_ENCODER_SECRET?: string;
  WEBM_ENCODER_CALLBACK_SECRET?: string;
  MODAL_WEBM_ENCODER_URL?: string;
  MODAL_CANARY_PERCENT?: string;
  MODAL_MP4_ENCODER_URL?: string;
  MODAL_ENCODER_SECRET?: string;
  MODAL_ENCODER_SHARED_SECRET?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  FEEDBACK_ENABLED?: string;
  ADMIN_EMAILS?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;

};

type UserRow = { id: string; google_user_id: string; email: string; name: string | null; avatar_url: string | null; plan: Plan };
type PayPalEvent = { id: string; event_type: string; resource: Record<string, unknown>; create_time?: string };
type Handler = (request: Request, env: Env, ctx: ExecutionContext, params: Record<string, string>) => Promise<Response>;

const PLANS: Record<Exclude<Plan, 'free'>, { priceCents: number; credits: number; envPlanKey: keyof Env }> = {
  starter: { priceCents: 999, credits: 200, envPlanKey: 'PAYPAL_PLAN_STARTER_MONTHLY' },
  creator: { priceCents: 2499, credits: 1000, envPlanKey: 'PAYPAL_PLAN_CREATOR_MONTHLY' },
  pro: { priceCents: 4999, credits: 2000, envPlanKey: 'PAYPAL_PLAN_PRO_MONTHLY' },
};

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), request, env);
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/$/, '') || '/';
      const route = matchRoute(request.method, path);
      if (!route) return json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }, 404, request, env);
      const response = await route.handler(request, env, ctx, route.params);
      return withCors(response, request, env);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const code = error instanceof HttpError ? error.code : 'INTERNAL_ERROR';
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error('request_error', { status, code, message });
      return withCors(json({ error: { code, message } }, status), request, env);
    }
  },

  async queue(batch: MessageBatch<QueueMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      if (message.body.kind === 'mp4') await dispatchMp4Job(env, message.body.jobId);
      else if (message.body.kind === 'webm') await dispatchWebmJob(env, message.body.jobId);
      else await processAiJob(env, message.body.jobId);
      message.ack();
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await rolloverMonthlyCredits(env);
    await cleanupExpiredObjects(env);
    await dispatchQueuedMp4Exports(env);
    await dispatchQueuedWebmExports(env);
  },
};

const routes: Array<{ method: string; pattern: RegExp; keys: string[]; handler: Handler }> = [
  ['GET', /^\/health$/, [], health],
  ['GET', /^\/api\/health$/, [], health],
  ['GET', /^\/api\/auth\/config$/, [], authConfig],
  ['POST', /^\/api\/auth\/google$/, [], googleAuth],
  ['POST', /^\/api\/auth\/guest$/, [], guestAuth],
  ['POST', /^\/api\/auth\/google\/redirect$/, [], googleAuthRedirect],
  ['GET', /^\/api\/auth\/me$/, [], me],
  ['GET', /^\/api\/auth\/session-token$/, [], sessionToken],
  ['POST', /^\/api\/auth\/logout$/, [], logout],
  ['GET', /^\/api\/account$/, [], account],
  ['GET', /^\/api\/credits$/, [], credits],
  ['GET', /^\/api\/credits\/history$/, [], creditHistory],
  ['GET', /^\/api\/paypal\/config$/, [], paypalConfig],
  ['POST', /^\/api\/paypal\/subscription\/create$/, [], createSubscription],
  ['POST', /^\/api\/subscription\/cancel$/, [], cancelSubscription],
  ['POST', /^\/api\/webhooks\/paypal$/, [], paypalWebhook],
  ['POST', /^\/api\/uploads\/create$/, [], createUpload],
  ['PUT', /^\/api\/uploads\/direct$/, [], uploadDirect],
  ['POST', /^\/api\/exports\/mp4$/, [], createMp4Export],
  ['POST', /^\/api\/encoder\/jobs\/([^/]+)\/complete$/, ['id'], completeMp4Export],
  ['GET', /^\/api\/exports\/mp4\/([^/]+)$/, ['id'], getMp4Export],
  ['POST', /^\/api\/exports\/webm$/, [], createWebmExport],
  ['POST', /^\/api\/exports\/express-webm$/, [], createExpressWebmExport],
  ['GET', /^\/api\/exports\/webm\/([^/]+)$/, ['id'], getWebmExport],
  ['POST', /^\/api\/encoder\/webm\/([^/]+)\/complete$/, ['id'], completeWebmExport],


  ['POST', /^\/api\/ai\/enhance$/, [], createAiEnhance],
  ['GET', /^\/api\/jobs\/([^/]+)$/, ['id'], getJob],
  ['GET', /^\/api\/feedback\/config$/, [], feedbackConfig],
  ['POST', /^\/api\/feedback$/, [], createFeedback],
  ['GET', /^\/api\/admin\/feedback$/, [], listAdminFeedback],
  ['PATCH', /^\/api\/admin\/feedback\/([^/]+)$/, ['id'], updateAdminFeedback],
].map(([method, pattern, keys, handler]) => ({ method, pattern, keys, handler })) as Array<{ method: string; pattern: RegExp; keys: string[]; handler: Handler }>;

function matchRoute(method: string, path: string) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const match = route.pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    route.keys.forEach((key, index) => { params[key] = decodeURIComponent(match[index + 1]); });
    return { handler: route.handler, params };
  }
  return null;
}

async function health(_request: Request, env: Env): Promise<Response> {
  let db = 'unknown';
  try {
    await env.DB.prepare('SELECT 1').first();
    db = 'ok';
  } catch { db = 'error'; }
  return json({ data: { ok: true, service: 'removegreen-video-api', db, paypalMode: env.PAYPAL_MODE || 'sandbox' } });
}

async function authConfig(_request: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(503, 'AUTH_NOT_CONFIGURED', 'Google Sign-In is not configured');
  return json({ data: { clientId: env.GOOGLE_CLIENT_ID } });
}

async function createSessionFromGoogleIdToken(idToken: string, env: Env): Promise<{ user: unknown; token: string }> {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(500, 'AUTH_NOT_CONFIGURED', 'GOOGLE_CLIENT_ID is not configured');
  if (!env.JWT_SECRET) throw new HttpError(500, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured');
  const googleResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
  if (!googleResponse.ok) throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Google ID token verification failed');
  const googleUser = await googleResponse.json() as { sub: string; email: string; name?: string; picture?: string; aud: string; email_verified?: string | boolean };
  if (googleUser.aud !== env.GOOGLE_CLIENT_ID) throw new HttpError(401, 'AUDIENCE_MISMATCH', 'Google token audience mismatch');
  if (googleUser.email_verified === 'false' || googleUser.email_verified === false) throw new HttpError(401, 'EMAIL_NOT_VERIFIED', 'Google email is not verified');

  const existing = await env.DB.prepare('SELECT * FROM users WHERE google_user_id = ?').bind(googleUser.sub).first<UserRow>();
  const userId = existing?.id || crypto.randomUUID();
  if (existing) {
    await env.DB.prepare('UPDATE users SET email = ?, name = ?, avatar_url = ?, last_login_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(googleUser.email, googleUser.name || null, googleUser.picture || null, existing.id).run();
  } else {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, google_user_id, email, name, avatar_url) VALUES (?, ?, ?, ?, ?)').bind(userId, googleUser.sub, googleUser.email, googleUser.name || null, googleUser.picture || null),
      env.DB.prepare('INSERT INTO credit_balances (user_id, balance, reserved, monthly_allowance) VALUES (?, 0, 0, 0)').bind(userId),
    ]);
  }
  const sessionId = crypto.randomUUID();
  const token = await signJwt({ sub: userId, email: googleUser.email, sid: sessionId }, env.JWT_SECRET, 60 * 60 * 24 * 7);
  await env.DB.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)')
    .bind(sessionId, userId, await sha256Hex(token), isoAfterSeconds(60 * 60 * 24 * 7)).run();
  const user = await env.DB.prepare('SELECT id, email, name, avatar_url, plan FROM users WHERE id = ?').bind(userId).first();
  return { user, token };
}

async function guestAuth(_request: Request, env: Env): Promise<Response> {
  if (!env.JWT_SECRET) throw new HttpError(500, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured');
  const guestId = crypto.randomUUID();
  const userId = guestId;
  const guestEmail = `guest-${guestId}@guest.removegreen.invalid`;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, google_user_id, email, name, avatar_url) VALUES (?, ?, ?, ?, ?)').bind(userId, `guest:${guestId}`, guestEmail, 'Guest', null),
    env.DB.prepare('INSERT INTO credit_balances (user_id, balance, reserved, monthly_allowance) VALUES (?, 0, 0, 0)').bind(userId),
  ]);
  const sessionId = crypto.randomUUID();
  const token = await signJwt({ sub: userId, email: guestEmail, sid: sessionId, guest: true }, env.JWT_SECRET, 60 * 60 * 24);
  await env.DB.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)')
    .bind(sessionId, userId, await sha256Hex(token), isoAfterSeconds(60 * 60 * 24)).run();
  return json({ data: { token, guest: true } });
}

async function googleAuth(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ idToken?: string }>(request);
  if (!body.idToken) throw new HttpError(400, 'MISSING_ID_TOKEN', 'idToken is required');
  return json({ data: await createSessionFromGoogleIdToken(body.idToken, env) });
}

async function googleAuthRedirect(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const credential = form.get('credential');
  const csrfForm = form.get('g_csrf_token');
  const csrfValues = cookieValues(request.headers.get('cookie') || '', 'g_csrf_token');
  if (typeof csrfForm !== 'string' || !csrfValues.some((value) => safeDecode(value) === csrfForm)) throw new HttpError(400, 'CSRF_CHECK_FAILED', 'Google Sign-In CSRF validation failed');
  if (typeof credential !== 'string' || !credential) throw new HttpError(400, 'MISSING_ID_TOKEN', 'Google credential is required');
  const { token } = await createSessionFromGoogleIdToken(credential, env);
  const returnToParam = new URL(request.url).searchParams.get('returnTo');
  const returnCookie = cookieValues(request.headers.get('cookie') || '', 'removegreen_return_to')[0];
  const returnTo = returnToParam || (returnCookie ? safeDecode(returnCookie) : null) || '/';
  const safeReturnTo = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';
  const headers = new Headers({ Location: new URL(safeReturnTo, env.APP_BASE_URL || 'https://removegreen.video').toString(), 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', `removegreen_token=${encodeURIComponent(token)}; Max-Age=604800; Path=/; Secure; SameSite=Lax`);
  headers.append('Set-Cookie', 'removegreen_return_to=; Max-Age=0; Path=/; Secure; SameSite=None');
  return new Response(null, { status: 303, headers });
}

async function sessionToken(request: Request, env: Env): Promise<Response> {
  const cookie = request.headers.get('cookie') || '';
  const match = cookie.match(/(?:^|;\s*)removegreen_token=([^;]+)/);
  if (!match) return json({ data: { token: null } });
  const token = decodeURIComponent(match[1]);
  const auth = await optionalAuth(request, env);
  return json({ data: { token: auth ? token : null } });
}

async function me(request: Request, env: Env): Promise<Response> {
  const auth = await optionalAuth(request, env);
  return json({ data: auth?.user || null });
}

async function logout(request: Request, env: Env): Promise<Response> {
  const token = bearerToken(request) || cookieToken(request);
  if (token) await env.DB.prepare('UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  return new Response(JSON.stringify({ data: { ok: true } }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': 'removegreen_token=; Max-Age=0; Path=/; Secure; SameSite=Lax' } });
}

async function account(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const balance = await env.DB.prepare('SELECT balance, reserved, monthly_allowance, reset_at FROM credit_balances WHERE user_id = ?').bind(user.id).first();
  const subscription = await env.DB.prepare('SELECT plan, status, current_period_end, cancel_at_period_end FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first();
  const jobs = await env.DB.prepare('SELECT id, feature, status, credits_reserved, credits_consumed, output_key, expires_at, created_at FROM ai_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').bind(user.id).all();
  const creditUsage = await env.DB.prepare(`
    SELECT ct.id, ct.job_id, ct.amount, ct.type, ct.feature, ct.description, ct.created_at,
      aj.model_name, aj.resolution AS job_resolution, aj.duration_seconds, aj.status AS job_status,
      te.encoder_route, te.resolution AS export_resolution, te.duration_seconds AS export_duration_seconds
    FROM credit_transactions ct
    LEFT JOIN ai_jobs aj ON aj.id = ct.job_id AND aj.user_id = ct.user_id
    LEFT JOIN transparent_exports te ON te.id = ct.job_id AND te.user_id = ct.user_id
    WHERE ct.user_id = ? AND ct.amount < 0
      AND ct.feature IN ('express_export', 'ai_enhance', 'mp4_export', 'transparent_webm_export')
      AND ct.type IN ('ai_reserve', 'mp4_reserve', 'webm_reserve')
      AND ((aj.id IS NOT NULL AND aj.status = 'completed') OR (te.id IS NOT NULL AND te.status = 'completed'))
    ORDER BY ct.created_at DESC LIMIT 50
  `).bind(user.id).all();
  return json({ data: { user, balance, subscription, recentJobs: jobs.results, creditUsage: creditUsage.results } });
}

async function credits(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const row = await env.DB.prepare('SELECT balance, reserved, balance - reserved AS available, monthly_allowance, reset_at FROM credit_balances WHERE user_id = ?').bind(user.id).first();
  return json({ data: row || { balance: 0, reserved: 0, available: 0, monthly_allowance: 0, reset_at: null } });
}

async function creditHistory(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const rows = await env.DB.prepare('SELECT amount, type, feature, job_id, description, created_at FROM credit_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').bind(user.id).all();
  return json({ data: rows.results });
}

async function paypalConfig(_request: Request, env: Env): Promise<Response> {
  const plans = (['starter', 'creator', 'pro'] as const).map((plan) => ({
    plan,
    priceCents: PLANS[plan].priceCents,
    currency: 'USD',
    interval: 'monthly',
    credits: PLANS[plan].credits,
    paypalPlanId: env[PLANS[plan].envPlanKey] || null,
  }));
  return json({ data: { provider: 'paypal', mode: env.PAYPAL_MODE || 'sandbox', plans } });
}

async function createSubscription(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<{ plan?: Plan }>(request);
  const plan = body.plan;
  if (plan !== 'starter' && plan !== 'creator' && plan !== 'pro') throw new HttpError(400, 'INVALID_PLAN', 'Plan must be starter, creator, or pro');
  const planId = getPayPalPlanId(env, plan);
  const paypal = await createPayPalSubscription(env, plan, planId, user);
  const subId = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO subscriptions (id, user_id, paypal_subscription_id, paypal_plan_id, plan, status) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(subId, user.id, paypal.id, planId, plan, 'pending').run();
  return json({ data: { subscriptionId: paypal.id, approvalUrl: paypal.approvalUrl } }, 201);
}

async function cancelSubscription(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const sub = await env.DB.prepare("SELECT paypal_subscription_id FROM subscriptions WHERE user_id = ? AND status IN ('active','pending','suspended') ORDER BY created_at DESC LIMIT 1").bind(user.id).first<{ paypal_subscription_id: string }>();
  if (!sub?.paypal_subscription_id) throw new HttpError(404, 'NO_ACTIVE_SUBSCRIPTION', 'No active subscription found');
  await cancelPayPalSubscription(env, sub.paypal_subscription_id, 'User requested cancellation from RemoveGreen.video account page');
  await env.DB.prepare("UPDATE subscriptions SET cancel_at_period_end = 1, updated_at = CURRENT_TIMESTAMP WHERE paypal_subscription_id = ?").bind(sub.paypal_subscription_id).run();
  return json({ data: { ok: true, cancelAtPeriodEnd: true } });
}

async function paypalWebhook(request: Request, env: Env): Promise<Response> {
  const rawBody = await request.text();
  const event = JSON.parse(rawBody) as PayPalEvent;
  if (!event.id || !event.event_type) throw new HttpError(400, 'INVALID_WEBHOOK', 'Missing PayPal event id or type');
  const verified = await verifyPayPalWebhook(request, env, rawBody);
  if (!verified) throw new HttpError(400, 'PAYPAL_WEBHOOK_SIGNATURE_INVALID', 'PayPal webhook signature verification failed');

  const webhookId = crypto.randomUUID();
  const inserted = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (id, provider, external_event_id, event_type, status, raw_json) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(webhookId, 'paypal', event.id, event.event_type, 'received', rawBody).run();
  if (inserted.meta.changes === 0) {
    const existingEvent = await env.DB.prepare('SELECT status FROM webhook_events WHERE provider = \'paypal\' AND external_event_id = ?').bind(event.id).first<{ status: string }>();
    if (!existingEvent || existingEvent.status === 'processed' || existingEvent.status === 'ignored') {
      return json({ data: { received: true, duplicate: true } });
    }
    // A prior attempt may have failed on a temporary PayPal lookup or D1 error.
    // Let PayPal's redelivery retry processing; credit ledger idempotency still
    // prevents a previously applied grant from being applied twice.
    await env.DB.prepare("UPDATE webhook_events SET status = 'received', error_message = NULL WHERE provider = 'paypal' AND external_event_id = ? AND status != 'processed'")
      .bind(event.id).run();
  }

  try {
    await processPayPalEvent(env, event);
    await env.DB.prepare("UPDATE webhook_events SET status = 'processed', processed_at = CURRENT_TIMESTAMP WHERE provider = 'paypal' AND external_event_id = ?").bind(event.id).run();
    return json({ data: { received: true } });
  } catch (error) {
    await env.DB.prepare("UPDATE webhook_events SET status = 'failed', error_message = ? WHERE provider = 'paypal' AND external_event_id = ?")
      .bind(error instanceof Error ? error.message : String(error), event.id).run();
    throw error;
  }
}

async function createUpload(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<{ purpose?: string; contentType?: string; byteSize?: number; fileName?: string }>(request);
  const purpose = body.purpose || 'ai_input';
  if (!['ai_input','background_image','background_video'].includes(purpose)) throw new HttpError(400, 'INVALID_PURPOSE', 'Unsupported upload purpose');
  const requestedContentType = String(body.contentType || '').toLowerCase().split(';')[0];
  const extension = (body.fileName || '').toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1] || '';
  const inferredContentType = ({ webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as Record<string, string>)[extension] || '';
  const contentType = (!requestedContentType || requestedContentType === 'application/octet-stream') && inferredContentType ? inferredContentType : requestedContentType;
  if (!contentType) throw new HttpError(400, 'INVALID_CONTENT_TYPE', 'contentType is required');
  if (!contentType.startsWith('video/') && purpose !== 'background_image') throw new HttpError(400, 'INVALID_CONTENT_TYPE', 'Video upload requires a video/* content type');
  if (!body.byteSize || body.byteSize <= 0 || body.byteSize > 524_288_000) throw new HttpError(400, 'INVALID_SIZE', 'Upload must be >0 and <=500MB');
  const ext = safeExt(body.fileName || '', contentType);
  const id = crypto.randomUUID();
  const key = `tmp/${user.id}/${purpose}/${id}${ext}`;
  const ttl = Number(env.UPLOAD_URL_TTL_SECONDS || 900);
  const expiresAt = isoAfterSeconds(Math.min(ttl, 3600));
  await env.DB.prepare('INSERT INTO upload_objects (id, user_id, r2_key, purpose, content_type, byte_size, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, user.id, key, purpose, contentType, body.byteSize, expiresAt).run();
  const uploadUrl = await createR2PresignedPutUrl(env, key, contentType, ttl);
  return json({ data: { uploadId: id, key, uploadUrl, method: 'PUT', headers: { 'Content-Type': contentType }, expiresAt } }, 201);
}

async function uploadDirect(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const key = request.headers.get('X-Upload-Key') || '';
  if (!key.startsWith(`tmp/${user.id}/`)) throw new HttpError(400, 'INVALID_UPLOAD_KEY', 'The upload key does not belong to this account');
  const upload = await env.DB.prepare("SELECT r2_key, content_type, byte_size FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status = 'authorized' AND expires_at > CURRENT_TIMESTAMP LIMIT 1")
    .bind(user.id, key).first<{ r2_key: string; content_type: string; byte_size: number }>();
  if (!upload) throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'The upload authorization is missing or expired');
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength && contentLength !== Number(upload.byte_size)) throw new HttpError(400, 'UPLOAD_SIZE_MISMATCH', 'The uploaded file size does not match the authorization');
  if (!env.R2_BUCKET) throw new HttpError(503, 'R2_NOT_CONFIGURED', 'Storage is not configured');
  await env.R2_BUCKET.put(key, request.body, { httpMetadata: { contentType: upload.content_type } });
  await env.DB.prepare("UPDATE upload_objects SET status = 'uploaded' WHERE user_id = ? AND r2_key = ? AND status = 'authorized'").bind(user.id, key).run();
  return json({ data: { key, status: 'uploaded' } });
}

async function createMp4Export(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<{ inputKey?: string; foregroundKey?: string; foregroundJobId?: string; durationSeconds?: number; idempotencyKey?: string; background?: { mode?: string; color?: string; key?: string; fit?: string }; target?: { r?: number; g?: number; b?: number }; settings?: { strength?: number; edge?: number; spill?: number; resolution?: string; foregroundMode?: string } }>(request);
  const duration = Number(body.durationSeconds);
  const background = body.background;
  // All production video exports use the cloud 720p encoder. Keeping this
  // server-side prevents stale/older clients from selecting a local path
  // path and guarantees the CPU-saving deployment policy.
  const resolution = '720p';
  if (!body.inputKey || !body.inputKey.startsWith(`tmp/${user.id}/`)) throw new HttpError(400, 'INVALID_INPUT_KEY', 'The source video does not belong to this account');
  if (!Number.isFinite(duration) || duration <= 0 || duration > 30) throw new HttpError(400, 'INVALID_DURATION', 'MP4 export duration must be >0 and <=30 seconds');

  if (!background || !['solid', 'image', 'video'].includes(background.mode || '')) throw new HttpError(400, 'BACKGROUND_REQUIRED', 'MP4 export requires a solid, image, or video background');
  if (background.mode === 'solid' && !/^#[0-9a-f]{6}$/i.test(background.color || '')) throw new HttpError(400, 'INVALID_BACKGROUND_COLOR', 'A six-digit background color is required');
  if ((background.mode === 'image' || background.mode === 'video') && (!background.key || !background.key.startsWith(`tmp/${user.id}/`))) throw new HttpError(400, 'INVALID_BACKGROUND_KEY', 'The background file does not belong to this account');
  const input = await env.DB.prepare("SELECT r2_key FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status IN ('authorized','uploaded','attached') LIMIT 1").bind(user.id, body.inputKey).first<{ r2_key: string }>();
  if (!input) throw new HttpError(404, 'INPUT_NOT_FOUND', 'Upload the source video before exporting');
  let foregroundKey: string | null = null;
  if (body.foregroundJobId) {
    const foregroundJob = await env.DB.prepare("SELECT output_key FROM ai_jobs WHERE id = ? AND user_id = ? AND feature = 'ai_enhance' AND status = 'completed'").bind(body.foregroundJobId, user.id).first<{ output_key: string | null }>();
    if (!foregroundJob?.output_key) throw new HttpError(404, 'FOREGROUND_NOT_FOUND', 'The AI transparent foreground is no longer available. Run AI Enhance again.');
    foregroundKey = foregroundJob.output_key;
  } else if (body.foregroundKey) {
    if (!body.foregroundKey.startsWith(`tmp/${user.id}/`)) throw new HttpError(400, 'INVALID_FOREGROUND_KEY', 'The foreground video does not belong to this account');
    const foreground = await env.DB.prepare("SELECT r2_key FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status IN ('authorized','uploaded','attached') LIMIT 1").bind(user.id, body.foregroundKey).first<{ r2_key: string }>();
    if (!foreground) throw new HttpError(404, 'FOREGROUND_NOT_FOUND', 'Upload the transparent foreground before exporting');
    foregroundKey = body.foregroundKey;
  }
  if (body.settings?.foregroundMode === 'transparent-webm' && !foregroundKey) {
    throw new HttpError(400, 'FOREGROUND_REQUIRED', 'A transparent foreground is required for this export');
  }
  if (background.key) {
    const bg = await env.DB.prepare("SELECT r2_key FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status IN ('authorized','uploaded','attached') LIMIT 1").bind(user.id, background.key).first<{ r2_key: string }>();
    if (!bg) throw new HttpError(404, 'BACKGROUND_NOT_FOUND', 'Upload the background before exporting');
  }
  const idempotencyKey = body.idempotencyKey || `mp4:${body.inputKey}:${background.mode}:${background.key || background.color}:${duration}`;
  const existing = await env.DB.prepare('SELECT id, status, output_key, error_code, error_message FROM video_exports WHERE user_id = ? AND idempotency_key = ?').bind(user.id, idempotencyKey).first<Record<string, unknown>>();
  if (existing) return json({ data: await formatMp4Export(env, existing), duplicate: true });
  if (!env.AI_QUEUE) throw new HttpError(503, 'QUEUE_NOT_CONFIGURED', 'MP4 export queue is not configured');
  const creditsNeeded = calculateMp4ExportCredits(resolution, duration);
  const exportId = crypto.randomUUID();
  const expiresAt = isoAfterSeconds(Number(env.RESULT_TTL_HOURS || 24) * 3600);
  const outputKey = `tmp/${user.id}/export/${exportId}.mp4`;
  const exportSettings = { ...(body.settings || { strength: 70, edge: 30, spill: 30 }), ...(foregroundKey ? { foregroundKey, foregroundMode: 'transparent-webm' } : {}) };
  const exportInsert = env.DB.prepare('INSERT INTO video_exports (id, user_id, input_key, background_key, background_mode, background_color, background_fit, resolution, credits_reserved, target_json, settings_json, duration_seconds, status, output_key, idempotency_key, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(exportId, user.id, body.inputKey, background.key || null, background.mode, background.color || null, background.fit === 'contain' ? 'contain' : 'cover', resolution, creditsNeeded, JSON.stringify(body.target || { r: 34, g: 197, b: 94 }), JSON.stringify(exportSettings), duration, 'queued', outputKey, idempotencyKey, expiresAt);
  if (creditsNeeded === 0) {
    await env.DB.batch([exportInsert]);
  } else {
    const reservedExportInsert = env.DB.prepare('INSERT INTO video_exports (id, user_id, input_key, background_key, background_mode, background_color, background_fit, resolution, credits_reserved, target_json, settings_json, duration_seconds, status, output_key, idempotency_key, expires_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0').bind(exportId, user.id, body.inputKey, background.key || null, background.mode, background.color || null, background.fit === 'contain' ? 'contain' : 'cover', resolution, creditsNeeded, JSON.stringify(body.target || { r: 34, g: 197, b: 94 }), JSON.stringify(exportSettings), duration, 'queued', outputKey, idempotencyKey, expiresAt);
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE credit_balances SET reserved = reserved + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance - reserved >= ?').bind(creditsNeeded, user.id, creditsNeeded),
      reservedExportInsert,
      env.DB.prepare('INSERT INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0').bind(crypto.randomUUID(), user.id, exportId, -creditsNeeded, 'mp4_reserve', 'mp4_export', `mp4-reserve:${exportId}`, `Reserved ${creditsNeeded} credits for ${resolution} MP4 export`),
    ]);
    if (results[0].meta.changes === 0) throw new HttpError(402, 'INSUFFICIENT_CREDITS', `Insufficient credits. Required: ${creditsNeeded}`);
  }
  await env.AI_QUEUE.send({ kind: 'mp4', jobId: exportId });
  return json({ data: { exportId, status: 'queued', expiresAt, creditsReserved: creditsNeeded } }, 201);
}

type WebmBody = { inputKey?: string; durationSeconds?: number; idempotencyKey?: string; target?: { r?: number; g?: number; b?: number }; settings?: { strength?: number; edge?: number; spill?: number; keyColor?: string; resolution?: string } };

function validateWebmSettings(settings: WebmBody['settings'] = {}) {
  const out = { strength: Number(settings?.strength ?? 60), edge: Number(settings?.edge ?? 20), spill: Number(settings?.spill ?? 30), keyColor: String(settings?.keyColor || '#22c55e') };
  for (const key of ['strength', 'edge', 'spill'] as const) if (!Number.isFinite(out[key]) || out[key] < 0 || out[key] > 100) throw new HttpError(400, 'INVALID_WEBM_SETTINGS', `${key} must be between 0 and 100`);
  if (!/^#[0-9a-f]{6}$/i.test(out.keyColor)) throw new HttpError(400, 'INVALID_KEY_COLOR', 'keyColor must be #RRGGBB');
  return out;
}

async function createWebmExport(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<WebmBody>(request);
  const duration = Number(body.durationSeconds);
  // Production transparent exports are always dispatched to the cloud 720p
  // WebM encoder; do not trust a stale browser's resolution selection.
  const resolution = '720p';
  const durationLimit = getExportDurationLimit('webm', resolution);
  if (!body.inputKey || !body.inputKey.startsWith(`tmp/${user.id}/`)) throw new HttpError(400, 'INVALID_INPUT_KEY', 'The source video does not belong to this account');
  if (!Number.isFinite(duration) || duration <= 0 || duration > durationLimit) throw new HttpError(400, 'INVALID_DURATION', `Transparent WebM ${resolution} export duration must be >0 and <=${durationLimit} seconds`);
  const input = await env.DB.prepare("SELECT r2_key FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status IN ('authorized','uploaded','attached') LIMIT 1").bind(user.id, body.inputKey).first<{ r2_key: string }>();
  if (!input) throw new HttpError(404, 'INPUT_NOT_FOUND', 'Upload the source video before exporting');
  const settings = validateWebmSettings(body.settings);
  const idempotencyKey = body.idempotencyKey || `webm:${body.inputKey}:${duration}:${JSON.stringify(settings)}`;
  const existing = await env.DB.prepare('SELECT id, status, output_key, error_code, error_message, output_bytes, expires_at FROM transparent_exports WHERE user_id = ? AND idempotency_key = ?').bind(user.id, idempotencyKey).first<Record<string, unknown>>();
  if (existing) return json({ data: await formatWebmExport(env, existing), duplicate: true });
  if (!env.AI_QUEUE) throw new HttpError(503, 'QUEUE_NOT_CONFIGURED', 'Export queue is not configured');
  const creditsNeeded = calculateTransparentWebmExportCredits(resolution, duration);
  const id = crypto.randomUUID();
  const expiresAt = isoAfterSeconds(Number(env.RESULT_TTL_HOURS || 24) * 3600);
  const outputKey = `tmp/${user.id}/transparent/${id}.webm`;
  const insert = env.DB.prepare('INSERT INTO transparent_exports (id,user_id,input_key,target_json,settings_json,duration_seconds,status,output_key,idempotency_key,expires_at,resolution,credits_reserved,credits_consumed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, user.id, body.inputKey, JSON.stringify(body.target || { r: 34, g: 197, b: 94 }), JSON.stringify(settings), duration, 'queued', outputKey, idempotencyKey, expiresAt, resolution, creditsNeeded, 0);
  if (creditsNeeded === 0) await env.DB.batch([insert]);
  else {
    const reservedInsert = env.DB.prepare('INSERT INTO transparent_exports (id,user_id,input_key,target_json,settings_json,duration_seconds,status,output_key,idempotency_key,expires_at,resolution,credits_reserved,credits_consumed) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes() > 0').bind(id, user.id, body.inputKey, JSON.stringify(body.target || { r: 34, g: 197, b: 94 }), JSON.stringify(settings), duration, 'queued', outputKey, idempotencyKey, expiresAt, resolution, creditsNeeded, 0);
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE credit_balances SET reserved = reserved + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance - reserved >= ?').bind(creditsNeeded, user.id, creditsNeeded),
      reservedInsert,
      env.DB.prepare('INSERT INTO credit_transactions (id,user_id,job_id,amount,type,feature,idempotency_key,description) SELECT ?,?,?,?,?,?,?,? WHERE changes() > 0').bind(crypto.randomUUID(), user.id, id, -creditsNeeded, 'webm_reserve', 'transparent_webm_export', `webm-reserve:${id}`, `Reserved ${creditsNeeded} Credits for ${resolution} transparent WebM export`),
    ]);
    if (results[0].meta.changes === 0) throw new HttpError(402, 'INSUFFICIENT_CREDITS', `Insufficient Credits. Required: ${creditsNeeded}`);
  }
  await env.AI_QUEUE.send({ kind: 'webm', jobId: id });
  return json({ data: { exportId: id, status: 'queued', expiresAt, creditsReserved: creditsNeeded } }, 201);
}

async function createExpressWebmExport(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<{ inputKey?: string; durationSeconds?: number; resolution?: string; freeExportId?: string; idempotencyKey?: string }>(request);
  const duration = Number(body.durationSeconds);
  const resolution = body.resolution === '1080p' ? '1080p' : body.resolution === '720p' ? '720p' : null;
  const durationLimit = getExportDurationLimit('webm', resolution || '720p');
  if (!body.inputKey || !body.inputKey.startsWith(`tmp/${user.id}/`)) throw new HttpError(400, 'INVALID_INPUT_KEY', 'The source video does not belong to this account');
  if (!resolution) throw new HttpError(400, 'INVALID_RESOLUTION', 'Express export resolution must be 720p or 1080p');
  if (!Number.isFinite(duration) || duration <= 0 || duration > durationLimit) throw new HttpError(400, 'INVALID_DURATION', `Express WebM ${resolution} export duration must be >0 and <=${durationLimit} seconds`);
  const input = await env.DB.prepare("SELECT r2_key FROM upload_objects WHERE user_id = ? AND r2_key = ? AND status IN ('authorized','uploaded','attached') LIMIT 1").bind(user.id, body.inputKey).first<{ r2_key: string }>();
  if (!input) throw new HttpError(404, 'INPUT_NOT_FOUND', 'Upload the source video before exporting');

  // If the free export completed while the user was confirming Express, reuse it
  // and do not reserve or consume Credits.
  if (body.freeExportId) {
    const free = await env.DB.prepare("SELECT id, status, output_key FROM transparent_exports WHERE id=? AND user_id=? AND input_key=?").bind(body.freeExportId, user.id, body.inputKey).first<{ id: string; status: string; output_key: string }>();
    if (free?.status === 'completed' && free.output_key) {
      return json({ data: { status: 'completed', reusedFreeExport: true, downloadUrl: await createR2PresignedGetUrl(env, free.output_key, Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600)) } });
    }
  }
  if (!env.AI_QUEUE) throw new HttpError(503, 'QUEUE_NOT_CONFIGURED', 'Export queue is not configured');
  if (!env.FAL_API_KEY) throw new HttpError(503, 'FAL_NOT_CONFIGURED', 'Express export is not configured');
  const creditsNeeded = calculateExpressWebmExportCredits(duration);
  const idempotencyKey = body.idempotencyKey || `express_webm:${body.inputKey}:${duration}:${resolution}`;
  const existing = await env.DB.prepare('SELECT id, status, output_key FROM ai_jobs WHERE user_id=? AND idempotency_key=?').bind(user.id, idempotencyKey).first<{ id: string; status: JobStatus; output_key: string | null }>();
  if (existing) {
    const data: Record<string, unknown> = { jobId: existing.id, status: existing.status };
    if (existing.status === 'completed' && existing.output_key) data.downloadUrl = await createR2PresignedGetUrl(env, existing.output_key, Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600));
    return json({ data, duplicate: true });
  }
  const jobId = crypto.randomUUID();
  const expiresAt = isoAfterSeconds(Number(env.RESULT_TTL_HOURS || 24) * 3600);
  const model = env.FAL_FAST_MODEL_ENDPOINT || 'fal-ai/veed/video-background-removal/fast';
  const results = await env.DB.batch([
    env.DB.prepare('UPDATE credit_balances SET reserved=reserved+?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND balance-reserved>=?').bind(creditsNeeded, user.id, creditsNeeded),
    env.DB.prepare('INSERT INTO ai_jobs (id,user_id,feature,model_name,duration_seconds,fps,resolution,status,credits_reserved,input_key,idempotency_key,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()>0').bind(jobId, user.id, 'ai_video_background', model, duration, null, resolution, 'queued', creditsNeeded, body.inputKey, idempotencyKey, expiresAt),
    env.DB.prepare('INSERT INTO credit_transactions (id,user_id,job_id,amount,type,feature,idempotency_key,description) SELECT ?,?,?,?,?,?,?,? WHERE changes()>0').bind(crypto.randomUUID(), user.id, jobId, -creditsNeeded, 'ai_reserve', 'express_export', `express-reserve:${jobId}`, `Reserved ${creditsNeeded} Credits for Express ${resolution} WebM export`),
  ]);
  if (results[0].meta.changes === 0) throw new HttpError(402, 'INSUFFICIENT_CREDITS', `Insufficient Credits. Required: ${creditsNeeded}`);
  await env.AI_QUEUE.send({ jobId });
  return json({ data: { jobId, status: 'queued', creditsReserved: creditsNeeded, expiresAt, resolution } }, 201);
}

async function dispatchWebmJob(env: Env, exportId: string): Promise<void> {
  const job = await env.DB.prepare('SELECT * FROM transparent_exports WHERE id = ?').bind(exportId).first<Record<string, unknown>>();
  if (!job || job.status !== 'queued') return;
  let route = job.encoder_route === 'modal' || job.encoder_route === 'vps' ? String(job.encoder_route) : null;
  if (!route) {
    const percent = Math.max(0, Math.min(100, Number(env.MODAL_CANARY_PERCENT || 0)));
    let hash = 0;
    for (const char of exportId) hash = (hash * 31 + char.charCodeAt(0)) % 100;
    route = env.MODAL_WEBM_ENCODER_URL && percent > hash ? 'modal' : 'vps';
    await env.DB.prepare("UPDATE transparent_exports SET encoder_route=? WHERE id=? AND status='queued' AND encoder_route IS NULL").bind(route, exportId).run();
  }
  const encoderUrl = route === 'modal' ? env.MODAL_WEBM_ENCODER_URL : (env.WEBM_ENCODER_URL || env.ENCODER_URL);
  const secret = route === 'modal' ? (env.MODAL_ENCODER_SECRET || env.MODAL_ENCODER_SHARED_SECRET || env.ENCODER_SHARED_SECRET) : (env.WEBM_ENCODER_SECRET || env.ENCODER_SHARED_SECRET);
  if (!encoderUrl || !secret) return failWebmExport(env, exportId, 'ENCODER_NOT_CONFIGURED', 'The transparent WebM encoder is not configured');
  try {
    const inputUrl = await createR2PresignedGetUrl(env, String(job.input_key), 900);
    const outputUrl = await createR2PresignedPutUrl(env, String(job.output_key), 'video/webm', 3600);
    const callbackUrl = `${env.APP_BASE_URL || 'https://removegreen.video'}/api/encoder/webm/${exportId}/complete`;
    const resolution = String(job.resolution || '720p');
    const dimensions = resolution === '1080p' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
    const response = await fetch(`${encoderUrl.replace(/\/$/, '')}/encode`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Encoder-Secret': secret }, body: JSON.stringify({ jobId: exportId, inputUrl, outputUrl, settings: { ...JSON.parse(String(job.settings_json || '{}')), ...dimensions, fps: 30, duration: Number(job.duration_seconds) }, callbackUrl }) });
    if (!response.ok) { if ([409, 429, 503].includes(response.status)) return; throw new Error(`WebM encoder rejected job (${response.status})`); }
    await env.DB.prepare("UPDATE transparent_exports SET status='processing', started_at=CURRENT_TIMESTAMP WHERE id=? AND status='queued'").bind(exportId).run();
  } catch (error) {
    const attempts = Number(job.attempts || 0) + 1;
    if (attempts < 3) await env.DB.prepare("UPDATE transparent_exports SET attempts=?, error_code=?, error_message=? WHERE id=? AND status='queued'").bind(attempts, 'ENCODER_DISPATCH_RETRY', error instanceof Error ? error.message : 'Temporary WebM dispatch failure', exportId).run();
    else await failWebmExport(env, exportId, 'ENCODER_DISPATCH_FAILED', error instanceof Error ? error.message : 'Could not dispatch WebM job');
  }
}

async function dispatchQueuedWebmExports(env: Env): Promise<void> {
  const queued = await env.DB.prepare("SELECT id FROM transparent_exports WHERE status='queued' AND attempts < 3 ORDER BY created_at ASC LIMIT 10").all<{ id: string }>();
  for (const job of queued.results || []) await dispatchWebmJob(env, job.id);
}


async function getWebmExport(request: Request, env: Env, _ctx: ExecutionContext, params: Record<string, string>): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const job = await env.DB.prepare('SELECT * FROM transparent_exports WHERE id=? AND user_id=?').bind(params.id, user.id).first<Record<string, unknown>>();
  if (!job) throw new HttpError(404, 'EXPORT_NOT_FOUND', 'Transparent WebM export not found');
  return json({ data: await formatWebmExport(env, job) });
}

async function formatWebmExport(env: Env, job: Record<string, unknown>): Promise<Record<string, unknown>> {
  const data = { ...job }; delete data.target_json; delete data.settings_json;
  if (job.status === 'completed' && job.output_key) data.downloadUrl = await createR2PresignedGetUrl(env, String(job.output_key), Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600));
  return data;
}

async function completeWebmExport(request: Request, env: Env, _ctx: ExecutionContext, params: Record<string, string>): Promise<Response> {
  const callbackSecret = request.headers.get('X-Encoder-Secret');
  const validSecrets = [env.MODAL_ENCODER_SECRET, env.MODAL_ENCODER_SHARED_SECRET, env.WEBM_ENCODER_CALLBACK_SECRET, env.WEBM_ENCODER_SECRET, env.ENCODER_SHARED_SECRET].filter(Boolean);
  if (!callbackSecret || !validSecrets.includes(callbackSecret)) throw new HttpError(401, 'INVALID_ENCODER_SECRET', 'Invalid encoder callback secret');
  const body = await readJson<{ status?: string; error?: string; outputBytes?: number }>(request);
  const job = await env.DB.prepare('SELECT id, user_id, status, output_key, credits_reserved FROM transparent_exports WHERE id=?').bind(params.id).first<{ id: string; user_id: string; status: string; output_key: string; credits_reserved: number }>();
  if (!job) throw new HttpError(404, 'EXPORT_NOT_FOUND', 'Transparent WebM export not found');
  if (body.status === 'completed') {
    const output = env.R2_BUCKET ? await env.R2_BUCKET.head(job.output_key) : null;
    if (!output) throw new HttpError(409, 'OUTPUT_NOT_FOUND', 'Encoder reported completed but the R2 output object is missing');
    if (job.status !== 'completed' && job.status !== 'failed') {
      const credits = Number(job.credits_reserved || 0);
      const statements = [env.DB.prepare("UPDATE transparent_exports SET status='completed', credits_consumed=credits_consumed + ?, credits_reserved=0, output_bytes=?, completed_at=CURRENT_TIMESTAMP WHERE id=? AND status NOT IN ('completed','failed')").bind(credits, Number(body.outputBytes || 0), params.id)];
      if (credits > 0) {
        statements.push(env.DB.prepare('UPDATE credit_balances SET balance=balance-?, reserved=reserved-?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND balance>=? AND reserved>=?').bind(credits, credits, job.user_id, credits, credits));
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id,user_id,job_id,amount,type,feature,idempotency_key,description) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(), job.user_id, params.id, 0, 'webm_consume', 'transparent_webm_export', `webm-consume:${params.id}`, `Consumed ${credits} Credits for transparent WebM export`));
      }
      await env.DB.batch(statements);
    }
  } else await failWebmExport(env, params.id, 'ENCODER_FAILED', body.error || 'Transparent WebM encoding failed');
  return json({ data: { exportId: params.id, status: body.status === 'completed' ? 'completed' : 'failed' } });
}

async function failWebmExport(env: Env, id: string, code: string, message: string): Promise<void> {
  const job = await env.DB.prepare('SELECT user_id, credits_reserved FROM transparent_exports WHERE id=? AND status NOT IN (\'completed\',\'failed\')').bind(id).first<{ user_id: string; credits_reserved: number }>();
  if (!job) return;
  const credits = Number(job.credits_reserved || 0);
  const statements = [env.DB.prepare("UPDATE transparent_exports SET status='failed', credits_reserved=0, error_code=?, error_message=?, completed_at=CURRENT_TIMESTAMP WHERE id=? AND status NOT IN ('completed','failed')").bind(code, message, id)];
  if (credits > 0) {
    statements.push(env.DB.prepare('UPDATE credit_balances SET reserved=reserved-?, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND reserved>=?').bind(credits, job.user_id, credits));
    statements.push(env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id,user_id,job_id,amount,type,feature,idempotency_key,description) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(), job.user_id, id, 0, 'webm_release', 'transparent_webm_export', `webm-release:${id}`, `Released ${credits} Credits after transparent WebM export failure`));
  }
  await env.DB.batch(statements);
}

async function dispatchMp4Job(env: Env, exportId: string): Promise<void> {
  const job = await env.DB.prepare('SELECT * FROM video_exports WHERE id = ?').bind(exportId).first<Record<string, unknown>>();
  if (!job || job.status !== 'queued') return;
  const encoderUrl = env.MODAL_MP4_ENCODER_URL || env.ENCODER_URL;
  const encoderIsModal = Boolean(env.MODAL_MP4_ENCODER_URL);
  const encoderSecret = encoderIsModal
    ? (env.MODAL_ENCODER_SECRET || env.MODAL_ENCODER_SHARED_SECRET || env.ENCODER_SHARED_SECRET)
    : env.ENCODER_SHARED_SECRET;
  if (!encoderUrl || !encoderSecret) return failMp4Export(env, exportId, 'ENCODER_NOT_CONFIGURED', 'The MP4 encoder is not configured');
  try {
    const rawSettings = JSON.parse(String(job.settings_json || '{}')) as Record<string, unknown>;
    const sourceKey = String(rawSettings.foregroundKey || job.input_key);
    const inputUrl = await createR2PresignedGetUrl(env, sourceKey, 900);
    const fallbackInputUrl = rawSettings.foregroundKey ? await createR2PresignedGetUrl(env, String(job.input_key), 900) : null;
    const backgroundUrl = job.background_key ? await createR2PresignedGetUrl(env, String(job.background_key), 900) : null;
    const outputUrl = await createR2PresignedPutUrl(env, String(job.output_key), 'video/mp4', 3600);
    // The browser keyer uses RGB-distance thresholds, while the VPS encoder's
    // FFmpeg chromakey `similarity` is substantially more aggressive at the
    // same numeric strength. Map the UI value down before dispatching so the
    // cloud path does not key out the subject together with the green screen.
    const encoderSettings = {
      ...rawSettings,
      strength: Math.max(0, Math.min(40, Number(rawSettings.strength ?? 62) * 0.55)),
    };
    const response = await fetch(`${encoderUrl.replace(/\/$/, '')}/v1/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Encoder-Secret': encoderSecret }, body: JSON.stringify({ exportId, inputUrl, backgroundUrl, outputUrl, durationSeconds: job.duration_seconds, backgroundMode: job.background_mode, backgroundColor: job.background_color, backgroundFit: job.background_fit, target: JSON.parse(String(job.target_json || '{}')), settings: encoderSettings, fallbackInputUrl, callbackUrl: `${env.APP_BASE_URL || 'https://removegreen.video'}/api/encoder/jobs/${exportId}/complete` }) });
    if (!response.ok) {
      // Encoder gateway/origin failures (including Cloudflare 530) are
      // transient infrastructure errors. Keep the job queued so the
      // scheduled sweep can retry it instead of permanently failing a user
      // export. 4xx responses remain permanent dispatch failures, except for
      // the explicit busy/rate-limit responses handled below.
      if (response.status === 409 || response.status === 429 || response.status === 503 || response.status >= 500) return;
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`Encoder rejected job (${response.status})${detail ? `: ${detail}` : ''}`);
    }
    await env.DB.prepare("UPDATE video_exports SET status = 'processing', started_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'").bind(exportId).run();
  } catch (error) {
    await failMp4Export(env, exportId, 'ENCODER_DISPATCH_FAILED', error instanceof Error ? error.message : 'Could not dispatch MP4 job');
  }
}

async function dispatchQueuedMp4Exports(env: Env): Promise<void> {
  const queued = await env.DB.prepare("SELECT id FROM video_exports WHERE status = 'queued' ORDER BY created_at ASC LIMIT 10").all<{ id: string }>();
  for (const job of queued.results || []) await dispatchMp4Job(env, job.id);
}

async function completeMp4Export(request: Request, env: Env, _ctx: ExecutionContext, params: Record<string, string>): Promise<Response> {
  const encoderCallbackSecret = env.MODAL_ENCODER_SECRET || env.MODAL_ENCODER_SHARED_SECRET || env.ENCODER_SHARED_SECRET;
  if (!encoderCallbackSecret || request.headers.get('X-Encoder-Secret') !== encoderCallbackSecret) throw new HttpError(401, 'INVALID_ENCODER_SECRET', 'Invalid encoder callback secret');
  const body = await readJson<{ status?: string; errorCode?: string; errorMessage?: string }>(request);
  const job = await env.DB.prepare('SELECT id, user_id, status, credits_reserved FROM video_exports WHERE id = ?').bind(params.id).first<{ id: string; user_id: string; status: string; credits_reserved: number }>();
  if (!job) throw new HttpError(404, 'EXPORT_NOT_FOUND', 'MP4 export not found');
  if (body.status === 'completed') {
    if (job.status !== 'completed' && job.status !== 'failed') {
      const credits = Number(job.credits_reserved || 0);
      const statements = [env.DB.prepare("UPDATE video_exports SET status = 'completed', credits_consumed = credits_consumed + ?, credits_reserved = 0, completed_at = CURRENT_TIMESTAMP WHERE id = ? AND status NOT IN ('completed','failed')").bind(credits, params.id)];
      if (credits > 0) {
        statements.push(env.DB.prepare('UPDATE credit_balances SET balance = balance - ?, reserved = reserved - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ? AND reserved >= ?').bind(credits, credits, job.user_id, credits, credits));
        statements.push(env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), job.user_id, params.id, 0, 'mp4_consume', 'mp4_export', `mp4-consume:${params.id}`, `Consumed ${credits} credits for MP4 export`));
      }
      await env.DB.batch(statements);
    }
  }
  else await failMp4Export(env, params.id, body.errorCode || 'ENCODER_FAILED', body.errorMessage || 'MP4 encoding failed');
  return json({ data: { exportId: params.id, status: body.status === 'completed' ? 'completed' : 'failed' } });
}

async function getMp4Export(request: Request, env: Env, _ctx: ExecutionContext, params: Record<string, string>): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const job = await env.DB.prepare('SELECT * FROM video_exports WHERE id = ? AND user_id = ?').bind(params.id, user.id).first<Record<string, unknown>>();
  if (!job) throw new HttpError(404, 'EXPORT_NOT_FOUND', 'MP4 export not found');
  return json({ data: await formatMp4Export(env, job) });
}

async function formatMp4Export(env: Env, job: Record<string, unknown>): Promise<Record<string, unknown>> {
  const data = { ...job };
  delete data.target_json; delete data.settings_json;
  if (job.status === 'completed' && job.output_key) data.downloadUrl = await createR2PresignedGetUrl(env, String(job.output_key), Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600));
  return data;
}

async function failMp4Export(env: Env, exportId: string, code: string, message: string): Promise<void> {
  const job = await env.DB.prepare('SELECT user_id, status, credits_reserved FROM video_exports WHERE id = ?').bind(exportId).first<{ user_id: string; status: string; credits_reserved: number }>();
  if (!job || job.status === 'completed' || job.status === 'failed') return;
  const credits = Number(job.credits_reserved || 0);
  const statements = [env.DB.prepare("UPDATE video_exports SET status = 'failed', error_code = ?, error_message = ?, credits_reserved = 0, completed_at = CURRENT_TIMESTAMP WHERE id = ? AND status NOT IN ('completed','failed')").bind(code, message, exportId)];
  if (credits > 0) {
    statements.push(env.DB.prepare('UPDATE credit_balances SET reserved = CASE WHEN reserved >= ? THEN reserved - ? ELSE 0 END, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').bind(credits, credits, job.user_id));
    statements.push(env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), job.user_id, exportId, credits, 'mp4_release', 'mp4_export', `mp4-release:${exportId}`, `Released ${credits} credits after ${code}`));
  }
  await env.DB.batch(statements);
}

async function createAiEnhance(request: Request, env: Env): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const body = await readJson<{ inputKey?: string; durationSeconds?: number; fps?: number; resolution?: string; idempotencyKey?: string }>(request);
  if (!body.inputKey) throw new HttpError(400, 'MISSING_INPUT_KEY', 'inputKey is required');
  const duration = Number(body.durationSeconds);
  const pricingConfig = parseAiPricingConfig(env.AI_PRICING_CONFIG);
  const maxDuration = pricingConfig.aiEnhance.maxDurationSeconds;
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxDuration) throw new HttpError(400, 'INVALID_DURATION', `AI Enhance duration must be >0 and <=${maxDuration}s`);
  const creditsNeeded = aiEnhanceCredits(env, duration);
  const idempotencyKey = body.idempotencyKey || `ai_enhance:${body.inputKey}:${duration}:${body.resolution || 'source'}`;
  const existing = await env.DB.prepare('SELECT id, status, output_key FROM ai_jobs WHERE user_id = ? AND idempotency_key = ?').bind(user.id, idempotencyKey).first<{ id: string; status: JobStatus; output_key: string | null }>();
  if (existing) {
    const data: Record<string, unknown> = { jobId: existing.id, status: existing.status };
    if (existing.status === 'completed' && existing.output_key) data.downloadUrl = await createR2PresignedGetUrl(env, existing.output_key, Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600));
    return json({ data, duplicate: true });
  }

  const updated = await env.DB.prepare('UPDATE credit_balances SET reserved = reserved + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance - reserved >= ?')
    .bind(creditsNeeded, user.id, creditsNeeded).run();
  if (updated.meta.changes === 0) throw new HttpError(402, 'INSUFFICIENT_CREDITS', `Insufficient credits. Required: ${creditsNeeded}`);

  const jobId = crypto.randomUUID();
  const expiresAt = isoAfterSeconds(Number(env.RESULT_TTL_HOURS || 24) * 3600);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO ai_jobs (id, user_id, feature, model_name, duration_seconds, fps, resolution, status, credits_reserved, input_key, idempotency_key, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(jobId, user.id, 'ai_enhance', env.FAL_GREEN_SCREEN_MODEL_ENDPOINT || 'fal-ai/veed/video-background-removal/green-screen', duration, body.fps || null, body.resolution || null, 'queued', creditsNeeded, body.inputKey, idempotencyKey, expiresAt),
    env.DB.prepare('INSERT INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), user.id, jobId, -creditsNeeded, 'ai_reserve', 'ai_enhance', `reserve:${jobId}`, `Reserved ${creditsNeeded} credits for AI Enhance`),
  ]);
  if (env.AI_QUEUE) await env.AI_QUEUE.send({ jobId });
  return json({ data: { jobId, status: 'queued', creditsReserved: creditsNeeded, expiresAt } }, 201);
}

async function getJob(request: Request, env: Env, _ctx: ExecutionContext, params: Record<string, string>): Promise<Response> {
  const { user } = await requireAuth(request, env);
  const row = await env.DB.prepare('SELECT id, feature, model_provider, model_name, duration_seconds, resolution, status, credits_reserved, credits_consumed, provider_job_id, output_key, error_code, error_message, expires_at, created_at, completed_at FROM ai_jobs WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first<Record<string, unknown>>();
  if (!row) throw new HttpError(404, 'JOB_NOT_FOUND', 'Job not found');
  const data = { ...row };
  if (row.status === 'completed' && row.output_key) {
    data.downloadUrl = await createR2PresignedGetUrl(env, String(row.output_key), Math.min(Number(env.RESULT_TTL_HOURS || 24) * 3600, 3600));
  }
  return json({ data });
}

async function processAiJob(env: Env, jobId: string): Promise<void> {
  const job = await env.DB.prepare('SELECT * FROM ai_jobs WHERE id = ?').bind(jobId).first<{ id: string; status: JobStatus; input_key: string; duration_seconds: number; model_name: string; feature: string; credits_reserved: number; user_id: string }>();
  if (!job || job.status !== 'queued') return;
  await env.DB.prepare("UPDATE ai_jobs SET status = 'processing', started_at = CURRENT_TIMESTAMP WHERE id = ?").bind(jobId).run();
  if (!env.FAL_API_KEY) {
    await failJobAndReleaseCredits(env, jobId, job.user_id, job.credits_reserved, 'FAL_NOT_CONFIGURED', 'FAL_API_KEY is not configured', job.feature === 'ai_video_background' ? 'express_export' : 'ai_enhance');
    return;
  }
  try {
    const inputUrl = await createR2PresignedGetUrl(env, job.input_key, 900);
    const outputKey = `ai/${job.user_id}/${job.id}.webm`;
    const model = job.model_name.replace('fal-ai/', '').replace(/^\//, '');
    const isExpress = job.feature === 'ai_video_background' || model.endsWith('/fast');
    const requestBody = isExpress
      ? { video_url: inputUrl, output_codec: 'vp9', refine_foreground_edges: true, subject_is_person: true }
      : { video_url: inputUrl, output_codec: 'vp9', spill_suppression_strength: 0.8 };
    const response = await fetch(`https://fal.run/${model}`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.FAL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`fal.ai ${response.status}: ${raw.slice(0, 800)}`);
    const result = JSON.parse(raw) as { request_id?: string; video?: { url?: string } | Array<{ url?: string }> };
    const video = Array.isArray(result.video) ? result.video[0] : result.video;
    if (!video?.url) throw new Error('fal.ai response did not include a video URL');
    const outputResponse = await fetch(video.url);
    if (!outputResponse.ok) throw new Error(`fal.ai output download failed: ${outputResponse.status}`);
    const outputBytes = await outputResponse.arrayBuffer();
    if (!outputBytes.byteLength) throw new Error('fal.ai returned an empty video');
    if (!env.R2_BUCKET) throw new Error('R2_BUCKET is not configured');
    await env.R2_BUCKET.put(outputKey, outputBytes, { httpMetadata: { contentType: 'video/webm' } });
    const credits = Number(job.credits_reserved || 0);
    const ledgerFeature = job.feature === 'ai_video_background' ? 'express_export' : 'ai_enhance';
    await env.DB.batch([
      env.DB.prepare("UPDATE ai_jobs SET status = 'completed', provider_job_id = ?, output_key = ?, credits_consumed = credits_consumed + ?, credits_reserved = 0, completed_at = CURRENT_TIMESTAMP WHERE id = ? AND status NOT IN ('completed','failed')").bind(result.request_id || null, outputKey, credits, jobId),
      env.DB.prepare('UPDATE credit_balances SET balance = balance - ?, reserved = reserved - ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND balance >= ? AND reserved >= ?').bind(credits, credits, job.user_id, credits, credits),
      env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), job.user_id, jobId, 0, 'ai_consume', ledgerFeature, `consume:${jobId}`, `Consumed ${credits} Credits for ${ledgerFeature}`),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'fal.ai processing failed';
    await failJobAndReleaseCredits(env, jobId, job.user_id, job.credits_reserved, 'FAL_PROVIDER_ERROR', message, job.feature === 'ai_video_background' ? 'express_export' : 'ai_enhance');
  }
}

async function failJobAndReleaseCredits(env: Env, jobId: string, userId: string, credits: number, code: string, message: string, ledgerFeature = 'ai_enhance'): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE ai_jobs SET status = 'failed', error_code = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'completed'").bind(code, message, jobId),
    env.DB.prepare('UPDATE credit_balances SET reserved = CASE WHEN reserved >= ? THEN reserved - ? ELSE 0 END, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?').bind(credits, credits, userId),
    env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id, user_id, job_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), userId, jobId, credits, 'ai_release', ledgerFeature, `release:${jobId}`, `Released ${credits} credits after ${code}`),
  ]);
}

async function processPayPalEvent(env: Env, event: PayPalEvent): Promise<void> {
  switch (event.event_type) {
    case 'BILLING.SUBSCRIPTION.ACTIVATED':
    case 'BILLING.SUBSCRIPTION.UPDATED':
      await activateSubscription(env, event);
      break;
    case 'PAYMENT.SALE.COMPLETED':
      await recordPaymentAndGrantCredits(env, event);
      break;
    case 'BILLING.SUBSCRIPTION.CANCELLED':
    case 'BILLING.SUBSCRIPTION.SUSPENDED':
    case 'BILLING.SUBSCRIPTION.EXPIRED':
    case 'BILLING.SUBSCRIPTION.PAYMENT.FAILED':
      await markSubscriptionNonActive(env, event);
      break;
    case 'PAYMENT.SALE.REFUNDED':
    case 'PAYMENT.SALE.REVERSED':
      await recordRefundOrReversal(env, event);
      break;
    default:
      await env.DB.prepare("UPDATE webhook_events SET status = 'ignored', processed_at = CURRENT_TIMESTAMP WHERE provider = 'paypal' AND external_event_id = ?").bind(event.id).run();
  }
}

async function activateSubscription(env: Env, event: PayPalEvent): Promise<void> {
  const subscriptionId = String(event.resource.id || '');
  if (!subscriptionId) return;
  const details = await getPayPalSubscription(env, subscriptionId);
  const sub = await env.DB.prepare('SELECT user_id, plan, paypal_plan_id FROM subscriptions WHERE paypal_subscription_id = ?').bind(subscriptionId).first<{ user_id: string; plan: Exclude<Plan, 'free'>; paypal_plan_id: string }>();
  // Activation notifications and browser returns are not payment evidence. Keep
  // this lifecycle update limited to a subscription whose configured plan matches.
  if (!sub || details.plan_id !== sub.paypal_plan_id || details.custom_id !== sub.user_id || details.status !== 'ACTIVE') return;
  const nextBilling = details.billing_info?.next_billing_time || null;
  await env.DB.prepare("UPDATE subscriptions SET status = 'active', current_period_start = COALESCE(current_period_start, CURRENT_TIMESTAMP), current_period_end = ?, updated_at = CURRENT_TIMESTAMP WHERE paypal_subscription_id = ? AND paypal_plan_id = ? AND user_id = ?")
    .bind(nextBilling, subscriptionId, sub.paypal_plan_id, sub.user_id).run();
}

async function recordPaymentAndGrantCredits(env: Env, event: PayPalEvent): Promise<void> {
  const resource = event.resource as { billing_agreement_id?: string; id?: string; amount?: { total?: string; value?: string; currency?: string; currency_code?: string } };
  const saleId = String(resource.id || '');
  const subscriptionId = String(resource.billing_agreement_id || '');
  if (!saleId || !subscriptionId) throw new HttpError(400, 'PAYPAL_PAYMENT_UNVERIFIABLE', 'Sale or subscription reference is missing');
  const sub = await env.DB.prepare('SELECT id, user_id, plan, paypal_plan_id FROM subscriptions WHERE paypal_subscription_id = ?').bind(subscriptionId).first<{ id: string; user_id: string; plan: Exclude<Plan, 'free'>; paypal_plan_id: string }>();
  if (!sub || !sub.paypal_plan_id || getPayPalPlanId(env, sub.plan) !== sub.paypal_plan_id) throw new HttpError(400, 'PAYPAL_PLAN_UNVERIFIED', 'Subscription plan mapping is not configured and verified');
  const [sale, details, paypalPlan] = await Promise.all([
    getPayPalSale(env, saleId),
    getPayPalSubscription(env, subscriptionId),
    getPayPalPlan(env, sub.paypal_plan_id),
  ]);
  const saleSubscriptionId = String(sale.billing_agreement_id || sale.billing_agreement?.id || '');
  const currency = sale.amount?.currency_code || sale.amount?.currency || '';
  const saleAmount = Number(sale.amount?.value || sale.amount?.total);
  const configuredCurrency = paypalPlan.billing_cycles?.find((cycle) => cycle.tenure_type === 'REGULAR')?.pricing_scheme?.fixed_price?.currency_code;
  const configuredAmount = Number(paypalPlan.billing_cycles?.find((cycle) => cycle.tenure_type === 'REGULAR')?.pricing_scheme?.fixed_price?.value);
  const cycle = paypalPlan.billing_cycles?.find((item) => item.tenure_type === 'REGULAR')?.frequency;
  if (sale.state !== 'completed' && sale.status !== 'COMPLETED') throw new HttpError(400, 'PAYPAL_PAYMENT_NOT_COMPLETED', 'PayPal sale is not completed');
  if (saleSubscriptionId !== subscriptionId || details.id !== subscriptionId || details.custom_id !== sub.user_id || details.plan_id !== sub.paypal_plan_id || details.status !== 'ACTIVE') throw new HttpError(400, 'PAYPAL_PAYMENT_ASSOCIATION_MISMATCH', 'PayPal payment does not match the stored user and subscription');
  if (cycle?.interval_unit !== 'MONTH' || Number(cycle.interval_count || 1) !== 1 || configuredCurrency !== 'USD' || configuredAmount * 100 !== PLANS[sub.plan].priceCents || currency !== 'USD' || !Number.isFinite(saleAmount) || Math.round(saleAmount * 100) !== PLANS[sub.plan].priceCents) throw new HttpError(400, 'PAYPAL_PAYMENT_AMOUNT_MISMATCH', 'PayPal amount, currency, or monthly plan does not match the configured offer');
  const amountCents = Math.round(saleAmount * 100);
  const period = currentCreditPeriod();
  const credits = PLANS[sub.plan].credits;
  // D1 batch is atomic: the uniquely keyed ledger insertion gates both the
  // balance update and payment record, so retried sale events cannot double grant.
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO credit_transactions (id, user_id, subscription_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), sub.user_id, sub.id, credits, 'subscription_grant', 'subscription', `paypal-sale-grant:${saleId}`, `Granted ${credits} ${sub.plan} monthly credits for verified PayPal sale ${saleId}`),
    env.DB.prepare('UPDATE credit_balances SET balance = balance + ?, monthly_allowance = monthly_allowance + ?, credit_period = ?, reset_at = COALESCE(reset_at, ?), updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND changes() > 0')
      .bind(credits, credits, period, nextCreditResetAt(period), sub.user_id),
    env.DB.prepare('INSERT OR IGNORE INTO payments (id, user_id, subscription_id, paypal_event_id, paypal_sale_id, paypal_subscription_id, amount_cents, currency, status, plan, raw_resource_json) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0')
      .bind(crypto.randomUUID(), sub.user_id, sub.id, event.id, saleId, subscriptionId, amountCents, currency, 'completed', sub.plan, JSON.stringify(sale)),
    env.DB.prepare("UPDATE subscriptions SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE paypal_subscription_id = ? AND user_id = ? AND paypal_plan_id = ?")
      .bind(subscriptionId, sub.user_id, sub.paypal_plan_id),
    env.DB.prepare('UPDATE users SET plan = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND EXISTS (SELECT 1 FROM credit_transactions WHERE idempotency_key = ?)')
      .bind(sub.plan, sub.user_id, `paypal-sale-grant:${saleId}`),
  ]);
}

async function markSubscriptionNonActive(env: Env, event: PayPalEvent): Promise<void> {
  const subscriptionId = String(event.resource.id || '');
  const status = event.event_type.includes('CANCELLED') ? 'cancelled' : event.event_type.includes('EXPIRED') ? 'expired' : 'suspended';
  await env.DB.prepare('UPDATE subscriptions SET status = ?, cancel_at_period_end = 1, cancelled_at = COALESCE(cancelled_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE paypal_subscription_id = ?')
    .bind(status, subscriptionId).run();
}

async function recordRefundOrReversal(env: Env, event: PayPalEvent): Promise<void> {
  const resource = event.resource as { id?: string; amount?: { total?: string; value?: string } };
  await env.DB.prepare("UPDATE payments SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE paypal_sale_id = ? OR paypal_event_id = ?")
    .bind(event.event_type.includes('REFUNDED') ? 'refunded' : 'reversed', String(resource.id || ''), event.id).run();
}

function getPayPalPlanId(env: Env, plan: Exclude<Plan, 'free'>): string {
  const value = env[PLANS[plan].envPlanKey];
  if (!value) throw new HttpError(500, 'PAYPAL_PLAN_NOT_CONFIGURED', `PayPal monthly plan id is not configured for ${plan}`);
  return String(value);
}

async function createPayPalSubscription(env: Env, plan: Exclude<Plan, 'free'>, planId: string, user: UserRow): Promise<{ id: string; approvalUrl: string }> {
  const token = await getPayPalAccessToken(env);
  const base = paypalApiBase(env);
  const appBase = env.APP_BASE_URL || 'https://removegreen.video';
  const response = await fetch(`${base}/v1/billing/subscriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'PayPal-Request-Id': `sub-${user.id}-${plan}-${Date.now()}` },
    body: JSON.stringify({
      plan_id: planId,
      custom_id: user.id,
      subscriber: { email_address: user.email },
      application_context: {
        brand_name: 'RemoveGreen.video', locale: 'en-US', user_action: 'SUBSCRIBE_NOW',
        return_url: `${appBase}/payment/success?plan=${plan}`,
        cancel_url: `${appBase}/payment/cancel?plan=${plan}`,
      },
    }),
  });
  if (!response.ok) throw new HttpError(502, 'PAYPAL_SUBSCRIPTION_CREATE_FAILED', await response.text());
  const data = await response.json() as { id: string; links?: Array<{ rel: string; href: string }> };
  const approvalUrl = data.links?.find((link) => link.rel === 'approve')?.href;
  if (!approvalUrl) throw new HttpError(502, 'PAYPAL_APPROVAL_LINK_MISSING', 'PayPal did not return an approval link');
  return { id: data.id, approvalUrl };
}

async function cancelPayPalSubscription(env: Env, subscriptionId: string, reason: string): Promise<void> {
  const token = await getPayPalAccessToken(env);
  const response = await fetch(`${paypalApiBase(env)}/v1/billing/subscriptions/${subscriptionId}/cancel`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
  });
  if (!response.ok && response.status !== 204) throw new HttpError(502, 'PAYPAL_CANCEL_FAILED', await response.text());
}

async function getPayPalSubscription(env: Env, subscriptionId: string): Promise<{ id?: string; status?: string; custom_id?: string; plan_id?: string; billing_info?: { next_billing_time?: string } }> {
  const token = await getPayPalAccessToken(env);
  const response = await fetch(`${paypalApiBase(env)}/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new HttpError(502, 'PAYPAL_SUBSCRIPTION_LOOKUP_FAILED', await response.text());
  return response.json();
}

async function getPayPalSale(env: Env, saleId: string): Promise<{ id?: string; state?: string; status?: string; billing_agreement_id?: string; billing_agreement?: { id?: string }; amount?: { total?: string; value?: string; currency?: string; currency_code?: string } }> {
  const token = await getPayPalAccessToken(env);
  const response = await fetch(`${paypalApiBase(env)}/v1/payments/sale/${encodeURIComponent(saleId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new HttpError(502, 'PAYPAL_SALE_LOOKUP_FAILED', await response.text());
  return response.json();
}

async function getPayPalPlan(env: Env, planId: string): Promise<{ billing_cycles?: Array<{ tenure_type?: string; frequency?: { interval_unit?: string; interval_count?: number }; pricing_scheme?: { fixed_price?: { value?: string; currency_code?: string } } }> }> {
  const token = await getPayPalAccessToken(env);
  const response = await fetch(`${paypalApiBase(env)}/v1/billing/plans/${encodeURIComponent(planId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new HttpError(502, 'PAYPAL_PLAN_LOOKUP_FAILED', await response.text());
  return response.json();
}

async function getPayPalAccessToken(env: Env): Promise<string> {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw new HttpError(500, 'PAYPAL_NOT_CONFIGURED', 'PayPal credentials are not configured');
  const basic = btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`);
  const response = await fetch(`${paypalApiBase(env)}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  if (!response.ok) throw new HttpError(502, 'PAYPAL_AUTH_FAILED', await response.text());
  const data = await response.json() as { access_token: string };
  return data.access_token;
}

function paypalApiBase(env: Env): string { return env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'; }

async function verifyPayPalWebhook(request: Request, env: Env, rawBody: string): Promise<boolean> {
  if (!env.PAYPAL_WEBHOOK_ID) throw new HttpError(500, 'PAYPAL_WEBHOOK_NOT_CONFIGURED', 'PAYPAL_WEBHOOK_ID is not configured');
  const token = await getPayPalAccessToken(env);
  const response = await fetch(`${paypalApiBase(env)}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auth_algo: request.headers.get('paypal-auth-algo'),
      cert_url: request.headers.get('paypal-cert-url'),
      transmission_id: request.headers.get('paypal-transmission-id'),
      transmission_sig: request.headers.get('paypal-transmission-sig'),
      transmission_time: request.headers.get('paypal-transmission-time'),
      webhook_id: env.PAYPAL_WEBHOOK_ID,
      webhook_event: JSON.parse(rawBody),
    }),
  });
  if (!response.ok) return false;
  const data = await response.json() as { verification_status?: string };
  return data.verification_status === 'SUCCESS';
}

type FeedbackBody = {
  feedbackType?: string;
  message?: string;
  rating?: string | null;
  issueCategory?: string | null;
  toolName?: string | null;
  jobId?: string | null;
  pageUrl?: string | null;
  email?: string | null;
  honeypot?: string;
};

const FEEDBACK_TYPES = new Set(['bug', 'feature', 'quality', 'other']);
const FEEDBACK_ISSUES = new Set(['background_not_fully_removed', 'unnatural_edges', 'missing_subject_parts', 'background_replacement_wrong', 'quality_decreased', 'export_problem', 'other']);
const FEEDBACK_STATUSES = new Set(['new', 'reviewing', 'planned', 'resolved']);

function feedbackEnabled(env: Env): boolean { return env.FEEDBACK_ENABLED !== 'false'; }
function clampText(value: unknown, max: number): string { return String(value ?? '').trim().slice(0, max); }
function adminEmails(env: Env): Set<string> { return new Set((env.ADMIN_EMAILS || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean)); }

async function requireAdmin(request: Request, env: Env): Promise<{ user: UserRow; payload: Record<string, unknown> }> {
  const auth = await requireAuth(request, env);
  if (!adminEmails(env).has(auth.user.email.toLowerCase())) throw new HttpError(403, 'ADMIN_REQUIRED', 'Administrator access is required');
  return auth;
}

async function feedbackConfig(_request: Request, env: Env): Promise<Response> {
  return json({ data: { enabled: feedbackEnabled(env) } });
}

async function createFeedback(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!feedbackEnabled(env)) throw new HttpError(404, 'FEEDBACK_DISABLED', 'Feedback is currently disabled');
  const body = await readJson<FeedbackBody>(request);
  if (body.honeypot) throw new HttpError(400, 'INVALID_FEEDBACK', 'Feedback could not be submitted');
  const feedbackType = clampText(body.feedbackType, 32);
  const rating = body.rating == null || body.rating === '' ? null : clampText(body.rating, 32);
  const issueCategory = body.issueCategory == null || body.issueCategory === '' ? null : clampText(body.issueCategory, 64);
  const message = clampText(body.message, 4000);
  if (!FEEDBACK_TYPES.has(feedbackType)) throw new HttpError(400, 'INVALID_FEEDBACK_TYPE', 'Choose a valid feedback type');
  if (rating !== null && !['good', 'needs_improvement'].includes(rating)) throw new HttpError(400, 'INVALID_RATING', 'Choose a valid rating');
  if (feedbackType === 'quality' && rating === 'needs_improvement' && issueCategory !== null && !FEEDBACK_ISSUES.has(issueCategory)) throw new HttpError(400, 'INVALID_ISSUE_CATEGORY', 'Choose a valid issue category');
  if (!message && rating !== 'good') throw new HttpError(400, 'MESSAGE_REQUIRED', 'Please enter a short message');
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clampText(body.email, 320))) throw new HttpError(400, 'INVALID_EMAIL', 'Enter a valid email address');
  const fingerprint = await sha256Hex(`${request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || 'unknown'}|${request.headers.get('user-agent') || 'unknown'}`);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS count FROM feedback WHERE fingerprint_hash = ? AND created_at > datetime('now', '-10 minutes')").bind(fingerprint).first<{ count: number }>();
  if (Number(recent?.count || 0) >= 5) throw new HttpError(429, 'FEEDBACK_RATE_LIMITED', 'Please wait a few minutes before sending more feedback');
  const auth = await optionalAuth(request, env);
  const id = crypto.randomUUID();
  const row = {
    feedbackType,
    message: message || 'Result rated Good',
    rating,
    issueCategory,
    toolName: clampText(body.toolName, 80) || null,
    jobId: clampText(body.jobId, 160) || null,
    pageUrl: clampText(body.pageUrl, 500) || null,
    userId: auth?.user.id || null,
    email: clampText(body.email, 320) || null,
  };
  await env.DB.prepare('INSERT INTO feedback (id, feedback_type, message, rating, issue_category, tool_name, job_id, page_url, user_id, email, fingerprint_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, row.feedbackType, row.message, row.rating, row.issueCategory, row.toolName, row.jobId, row.pageUrl, row.userId, row.email, fingerprint).run();
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) ctx.waitUntil(sendFeedbackTelegram(env, id, row).catch((error) => console.warn('feedback_telegram_failed', error)));
  return json({ data: { id, message: 'Thanks for your feedback! Your feedback helps us improve RemoveGreen.video.' } }, 201);
}

async function sendFeedbackTelegram(env: Env, id: string, row: Record<string, string | null>): Promise<void> {
  const text = ['New RemoveGreen feedback', `ID: ${id}`, `Type: ${row.feedbackType}`, row.rating ? `Rating: ${row.rating}` : null, row.issueCategory ? `Issue: ${row.issueCategory}` : null, row.toolName ? `Tool: ${row.toolName}` : null, row.jobId ? `Job ID: ${row.jobId}` : null, `Message: ${row.message}`].filter(Boolean).join('\\n');
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }) });
  if (!response.ok) throw new Error(`Telegram returned ${response.status}`);
}

async function listAdminFeedback(request: Request, env: Env): Promise<Response> {
  await requireAdmin(request, env);
  const url = new URL(request.url);
  const type = clampText(url.searchParams.get('type'), 32);
  const tool = clampText(url.searchParams.get('tool'), 80);
  const status = clampText(url.searchParams.get('status'), 32);
  const clauses: string[] = [];
  const values: string[] = [];
  if (type && FEEDBACK_TYPES.has(type)) { clauses.push('feedback_type = ?'); values.push(type); }
  if (tool) { clauses.push('tool_name = ?'); values.push(tool); }
  if (status && FEEDBACK_STATUSES.has(status)) { clauses.push('status = ?'); values.push(status); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await env.DB.prepare(`SELECT id, feedback_type, message, rating, issue_category, tool_name, job_id, page_url, user_id, email, status, created_at FROM feedback ${where} ORDER BY created_at DESC LIMIT 500`).bind(...values).all();
  const issueStats = await env.DB.prepare("SELECT issue_category AS category, COUNT(*) AS count FROM feedback WHERE issue_category IS NOT NULL GROUP BY issue_category ORDER BY count DESC, category ASC").all();
  const featureStats = await env.DB.prepare("SELECT message, COUNT(*) AS count FROM feedback WHERE feedback_type = 'feature' GROUP BY message ORDER BY count DESC, message ASC LIMIT 20").all();
  return json({ data: { rows: rows.results, issueStats: issueStats.results, featureStats: featureStats.results } });
}

async function updateAdminFeedback(request: Request, env: Env, params: Record<string, string>): Promise<Response> {
  await requireAdmin(request, env);
  const body = await readJson<{ status?: string }>(request);
  const status = clampText(body.status, 32);
  if (!FEEDBACK_STATUSES.has(status)) throw new HttpError(400, 'INVALID_FEEDBACK_STATUS', 'Choose a valid feedback status');
  const result = await env.DB.prepare('UPDATE feedback SET status = ? WHERE id = ?').bind(status, params.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
  return json({ data: { id: params.id, status } });
}

async function optionalAuth(request: Request, env: Env): Promise<{ user: UserRow; payload: Record<string, unknown> } | null> {
  const candidates = [bearerToken(request), cookieToken(request)].filter((token, index, all): token is string => Boolean(token) && all.indexOf(token) === index);
  if (!env.JWT_SECRET) return null;
  for (const token of candidates) {
    try {
      const payload = await verifyJwt(token, env.JWT_SECRET);
      const tokenHash = await sha256Hex(token);
      const session = await env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP').bind(tokenHash).first<{ user_id: string }>();
      if (!session) continue;
      const user = await env.DB.prepare('SELECT id, google_user_id, email, name, avatar_url, plan FROM users WHERE id = ?').bind(session.user_id || payload.sub).first<UserRow>();
      if (user) return { user, payload };
    } catch { /* try the next available auth source */ }
  }
  return null;
}

async function requireAuth(request: Request, env: Env): Promise<{ user: UserRow; payload: Record<string, unknown> }> {
  const auth = await optionalAuth(request, env);
  if (!auth) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
  return auth;
}

function bearerToken(request: Request): string | null {
  const value = request.headers.get('authorization');
  return value?.startsWith('Bearer ') ? value.slice(7) : null;
}

function cookieValues(header: string, name: string): string[] {
  const prefix = `${name}=`;
  return header.split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix)).map((part) => part.slice(prefix.length));
}

function safeDecode(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function cookieToken(request: Request): string | null {
  const value = cookieValues(request.headers.get('cookie') || '', 'removegreen_token')[0];
  return value ? safeDecode(value) : null;
}

async function readJson<T>(request: Request): Promise<T> {
  try { return await request.json() as T; } catch { throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON'); }
}

function json(data: unknown, status = 200, request?: Request, env?: Env): Response {
  return withCors(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }), request, env);
}

function withCors(response: Response, request?: Request, env?: Env): Response {
  if (!request || !env) return response;
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const headers = new Headers(response.headers);
  if (allowed.includes(origin)) headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type,Authorization,PayPal-Transmission-Id,PayPal-Transmission-Time,PayPal-Transmission-Sig,PayPal-Cert-Url,PayPal-Auth-Algo');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function aiEnhanceCredits(env: Env, durationSeconds: number): number {
  const config = parseAiPricingConfig(env.AI_PRICING_CONFIG);
  return calculateAiEnhanceCredits(config, durationSeconds);
}

function isoAfterSeconds(seconds: number): string { return new Date(Date.now() + seconds * 1000).toISOString(); }
function base64Url(bytes: ArrayBuffer | Uint8Array): string {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of array) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function base64UrlJson(value: unknown): string { return base64Url(new TextEncoder().encode(JSON.stringify(value))); }
async function hmac(secret: string | ArrayBuffer, value: string): Promise<ArrayBuffer> {
  const keyData = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret;
  const key = await crypto.subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
}
async function signJwt(payload: Record<string, unknown>, secret: string, ttlSeconds: number): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const body = base64UrlJson({ ...payload, iat: now, exp: now + ttlSeconds });
  const signature = base64Url(await hmac(secret, `${header}.${body}`));
  return `${header}.${body}.${signature}`;
}
async function verifyJwt(token: string, secret: string): Promise<Record<string, unknown>> {
  const [header, body, signature] = token.split('.');
  if (!header || !body || !signature) throw new Error('Invalid JWT');
  const expected = base64Url(await hmac(secret, `${header}.${body}`));
  if (signature !== expected) throw new Error('Invalid JWT signature');
  const payload = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
  if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) throw new Error('JWT expired');
  return payload;
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeExt(fileName: string, contentType: string): string {
  const ext = fileName.match(/\.[a-z0-9]{1,8}$/i)?.[0]?.toLowerCase();
  if (ext) return ext;
  if (contentType.includes('webm')) return '.webm';
  if (contentType.includes('quicktime')) return '.mov';
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('jpeg')) return '.jpg';
  return '.mp4';
}

async function createR2PresignedGetUrl(env: Env, key: string, ttlSeconds: number): Promise<string> {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new HttpError(500, 'R2_PRESIGN_NOT_CONFIGURED', 'R2 S3 credentials are not configured for signed downloads');
  }
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${env.R2_BUCKET_NAME}/${encodedKey}`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${env.R2_ACCESS_KEY_ID}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.min(ttlSeconds, 3600)),
    'X-Amz-SignedHeaders': 'host',
  });
  const queryPairs: Array<[string, string]> = [];
  params.forEach((value, name) => queryPairs.push([name, value]));
  const canonicalQuery = queryPairs.sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&');
  const canonicalRequest = ['GET', canonicalUri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, await sha256Hex(canonicalRequest)].join('\n');
  const signingKey = await awsSigningKey(env.R2_SECRET_ACCESS_KEY, dateStamp, region, service);
  const signature = [...new Uint8Array(await hmac(signingKey, stringToSign))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function createR2PresignedPutUrl(env: Env, key: string, contentType: string, ttlSeconds: number): Promise<string> {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new HttpError(500, 'R2_PRESIGN_NOT_CONFIGURED', 'R2 S3 credentials are not configured for direct upload signing');
  }
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${env.R2_BUCKET_NAME}/${encodedKey}`;
  const signedHeaders = 'host';
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${env.R2_ACCESS_KEY_ID}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.min(ttlSeconds, 3600)),
    'X-Amz-SignedHeaders': signedHeaders,
  });
  const queryPairs: Array<[string, string]> = [];
  params.forEach((value, key) => queryPairs.push([key, value]));
  const canonicalQuery = queryPairs.sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const canonicalRequest = ['PUT', canonicalUri, canonicalQuery, `host:${host}\n`, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, await sha256Hex(canonicalRequest)].join('\n');
  const signingKey = await awsSigningKey(env.R2_SECRET_ACCESS_KEY, dateStamp, region, service);
  const signature = [...new Uint8Array(await hmac(signingKey, stringToSign))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
async function awsSigningKey(secret: string, dateStamp: string, region: string, service: string): Promise<ArrayBuffer> {
  const kDate = await hmac(`AWS4${secret}`, dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

async function rolloverMonthlyCredits(env: Env): Promise<void> {
  const period = currentCreditPeriod();
  const nextResetAt = nextCreditResetAt(period);
  const balances = await env.DB.prepare('SELECT b.user_id, b.balance, b.reserved, b.credit_period, u.plan FROM credit_balances b JOIN users u ON u.id = b.user_id').all<{ user_id: string; balance: number; reserved: number; credit_period: string | null; plan: Plan }>();

  for (const balance of balances.results || []) {
    if (balance.credit_period === period) continue;
    const activeSubscription = await env.DB.prepare("SELECT plan FROM subscriptions WHERE user_id = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > CURRENT_TIMESTAMP) ORDER BY created_at DESC LIMIT 1")
      .bind(balance.user_id).first<{ plan: Exclude<Plan, 'free'> }>();
    const plan = activeSubscription?.plan || 'free';
    const grant = plan === 'free' ? 0 : PLANS[plan].credits;
    const expired = Math.max(0, Number(balance.balance || 0) - Number(balance.reserved || 0));
    const newBalance = Number(balance.reserved || 0) + grant;
    const rolloverKey = `monthly-rollover:${balance.user_id}:${period}`;
    const statements = [
      env.DB.prepare('UPDATE credit_balances SET balance = ?, monthly_allowance = ?, credit_period = ?, reset_at = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND (credit_period IS NULL OR credit_period <> ?)')
        .bind(newBalance, grant, period, nextResetAt, balance.user_id, period),
      env.DB.prepare("INSERT OR IGNORE INTO credit_transactions (id, user_id, amount, type, feature, idempotency_key, description) SELECT ?, ?, ?, 'subscription_expire', 'subscription', ?, ? WHERE ? > 0")
        .bind(crypto.randomUUID(), balance.user_id, -expired, rolloverKey, `Expired ${expired} unused monthly Credits at ${period} rollover`, expired),
    ];
    if (grant > 0) {
      statements.push(env.DB.prepare("INSERT OR IGNORE INTO credit_transactions (id, user_id, amount, type, feature, idempotency_key, description) VALUES (?, ?, ?, 'subscription_grant', 'subscription', ?, ?)")
        .bind(crypto.randomUUID(), balance.user_id, grant, `monthly-grant:${balance.user_id}:${period}`, `Granted ${grant} ${plan} monthly Credits for ${period}`));
    }
    await env.DB.batch(statements);
  }
}

function currentCreditPeriod(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function nextCreditResetAt(period: string): string {
  const [year, month] = period.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  return next.toISOString();
}

async function cleanupExpiredObjects(env: Env): Promise<void> {
  const expired = await env.DB.prepare("SELECT id, r2_key FROM upload_objects WHERE expires_at <= CURRENT_TIMESTAMP AND status IN ('authorized','uploaded','attached') LIMIT 100").all<{ id: string; r2_key: string }>();
  for (const object of expired.results || []) {
    try { await env.R2_BUCKET?.delete(object.r2_key); } catch (error) { console.warn('r2_delete_failed', object.r2_key, error); }
    await env.DB.prepare("UPDATE upload_objects SET status = 'expired', deleted_at = CURRENT_TIMESTAMP WHERE id = ?").bind(object.id).run();
  }
  const jobs = await env.DB.prepare("SELECT id, input_key, output_key FROM ai_jobs WHERE expires_at <= CURRENT_TIMESTAMP AND status IN ('completed','failed') LIMIT 100").all<{ id: string; input_key: string; output_key: string | null }>();
  for (const job of jobs.results || []) {
    try { await env.R2_BUCKET?.delete(job.input_key); if (job.output_key) await env.R2_BUCKET?.delete(job.output_key); } catch (error) { console.warn('job_r2_delete_failed', job.id, error); }
  }
  const exports = await env.DB.prepare("SELECT id, input_key, output_key FROM transparent_exports WHERE expires_at <= CURRENT_TIMESTAMP LIMIT 100").all<{ id: string; input_key: string; output_key: string }>();
  for (const job of exports.results || []) {
    try { await env.R2_BUCKET?.delete(job.input_key); await env.R2_BUCKET?.delete(job.output_key); } catch (error) { console.warn('webm_export_r2_delete_failed', job.id, error); }
    await env.DB.prepare('DELETE FROM transparent_exports WHERE id = ?').bind(job.id).run();
  }
}
