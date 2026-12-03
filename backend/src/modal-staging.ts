type Env = {
  DB: D1Database;
  R2_BUCKET: R2Bucket;
  MODAL_WEBM_ENCODER_URL: string;
  MODAL_ENCODER_SECRET: string;
  STAGING_TEST_SECRET: string;
  STAGING_TOKEN_SECRET: string;
};

type Job = { id: string; original_job_id: string; input_key: string; output_key: string; status: string; output_bytes: number; payload_json: string | null; error_message: string | null };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function token(env: Env, jobId: string, purpose: string, ttl = 3600): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const body = `${jobId}:${purpose}:${exp}`;
  return `${exp}.${await hmac(env.STAGING_TOKEN_SECRET, body)}`;
}

async function checkToken(env: Env, request: Request, jobId: string, purpose: string): Promise<boolean> {
  const raw = new URL(request.url).searchParams.get('token') || '';
  const [expText, sig] = raw.split('.');
  const exp = Number(expText);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000) || !sig) return false;
  const expected = await hmac(env.STAGING_TOKEN_SECRET, `${jobId}:${purpose}:${exp}`);
  return sig === expected;
}

async function authTest(request: Request, env: Env): Promise<boolean> {
  return request.headers.get('X-Staging-Test-Secret') === env.STAGING_TEST_SECRET;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/health') return json({ ok: true, service: 'removegreen-modal-staging' });
      const input = url.pathname.match(/^\/api\/encoder\/webm\/([^/]+)\/input$/);
      const output = url.pathname.match(/^\/api\/encoder\/webm\/([^/]+)\/output$/);
      const callback = url.pathname.match(/^\/api\/encoder\/webm\/([^/]+)\/complete$/);
      const start = url.pathname === '/api/internal/test/start';
      const result = url.pathname.match(/^\/api\/internal\/test\/([^/]+)$/);

      if (input && request.method === 'GET') {
        if (!await checkToken(env, request, input[1], 'input')) return new Response('unauthorized', { status: 401 });
        const row = await env.DB.prepare('SELECT input_key FROM modal_test_jobs WHERE id=?').bind(input[1]).first<{ input_key: string }>();
        if (!row) return new Response('not found', { status: 404 });
        const object = await env.R2_BUCKET.get(row.input_key);
        if (!object) return new Response('not found', { status: 404 });
        return new Response(object.body, { headers: { 'content-type': object.httpMetadata?.contentType || 'video/mp4', 'cache-control': 'no-store' } });
      }
      if (output && (request.method === 'PUT' || request.method === 'GET')) {
        if (!await checkToken(env, request, output[1], 'output')) return new Response('unauthorized', { status: 401 });
        const row = await env.DB.prepare('SELECT output_key FROM modal_test_jobs WHERE id=?').bind(output[1]).first<{ output_key: string }>();
        if (!row) return new Response('not found', { status: 404 });
        if (request.method === 'GET') {
          const object = await env.R2_BUCKET.get(row.output_key);
          if (!object) return new Response('not found', { status: 404 });
          return new Response(object.body, { headers: { 'content-type': 'video/webm', 'cache-control': 'no-store' } });
        }
        const failure = await env.DB.prepare('SELECT inject_output_failure FROM modal_test_jobs WHERE id=?').bind(output[1]).first<{ inject_output_failure: number }>();
        if (failure?.inject_output_failure === 1) return new Response('injected R2 PUT failure', { status: 503 });
        if (failure?.inject_output_failure === 2) return new Response(null, { status: 200 });
        await env.R2_BUCKET.put(row.output_key, request.body, { httpMetadata: { contentType: 'video/webm' } });
        const head = await env.R2_BUCKET.head(row.output_key);
        await env.DB.prepare('UPDATE modal_test_jobs SET output_bytes=? WHERE id=?').bind(head?.size || 0, output[1]).run();
        return new Response(null, { status: 200 });
      }
      if (callback && request.method === 'POST') {
        if (request.headers.get('X-Encoder-Secret') !== env.MODAL_ENCODER_SECRET) return json({ error: 'unauthorized' }, 401);
        const body = await request.json<Record<string, unknown>>();
        const next = body.status === 'completed' ? 'completed' : 'failed';
        if (next === 'completed') {
          const row = await env.DB.prepare('SELECT output_key FROM modal_test_jobs WHERE id=?').bind(callback[1]).first<{ output_key: string }>();
          if (!row || !await env.R2_BUCKET.head(row.output_key)) return json({ error: 'output missing' }, 409);
        }
        await env.DB.prepare("UPDATE modal_test_jobs SET status=?, payload_json=?, error_message=? WHERE id=? AND status<>'completed'")
          .bind(next, JSON.stringify(body), body.error ? String(body.error) : null, callback[1]).run();
        return json({ ok: true });
      }
      if (start && request.method === 'POST') {
        if (!await authTest(request, env)) return json({ error: 'unauthorized' }, 401);
        const body = await request.json<Record<string, unknown>>();
        const id = crypto.randomUUID();
        const inputKey = String(body.inputKey || '');
        const outputKey = `outputs/${id}.webm`;
        const originalJobId = String(body.originalJobId || '');
        const idempotencyKey = String(body.idempotencyKey || `${originalJobId}:${inputKey}`);
        const injectOutputFailure = body.testFailure === 'r2-put' ? 1 : (body.testFailure === 'output-missing' ? 2 : 0);
        if (!inputKey || !originalJobId) return json({ error: 'inputKey and originalJobId required' }, 400);
        const existing = await env.DB.prepare('SELECT id, status FROM modal_test_jobs WHERE idempotency_key=?').bind(idempotencyKey).first<{ id: string; status: string }>();
        if (existing) return json({ id: existing.id, originalJobId, reused: true, status: existing.status }, 200);
        await env.DB.prepare('INSERT INTO modal_test_jobs (id, original_job_id, input_key, output_key, status, idempotency_key, inject_output_failure) VALUES (?, ?, ?, ?, \'queued\', ?, ?)')
          .bind(id, originalJobId, inputKey, outputKey, idempotencyKey, injectOutputFailure).run();
        const origin = url.origin;
        const inputUrl = `${origin}/api/encoder/webm/${id}/input?token=${await token(env, id, 'input')}`;
        const outputUrl = `${origin}/api/encoder/webm/${id}/output?token=${await token(env, id, 'output')}`;
        const callbackUrl = `${origin}/api/encoder/webm/${id}/complete`;
        const response = await fetch(`${env.MODAL_WEBM_ENCODER_URL.replace(/\/$/, '')}/encode`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Encoder-Secret': env.MODAL_ENCODER_SECRET },
          body: JSON.stringify({ jobId: id, inputUrl, outputUrl, callbackUrl, settings: body.settings, duration: body.duration }),
        });
        if (!response.ok) {
          await env.DB.prepare('UPDATE modal_test_jobs SET status=\'failed\', error_message=? WHERE id=?').bind(`Modal dispatch ${response.status}`, id).run();
          return json({ error: 'modal dispatch failed', status: response.status }, 502);
        }
        await env.DB.prepare('UPDATE modal_test_jobs SET status=\'processing\' WHERE id=?').bind(id).run();
        return json({ id, originalJobId, inputUrl, outputUrl, callbackUrl }, 202);
      }
      if (result && request.method === 'GET') {
        if (!await authTest(request, env)) return json({ error: 'unauthorized' }, 401);
        const row = await env.DB.prepare('SELECT * FROM modal_test_jobs WHERE id=?').bind(result[1]).first<Job>();
        if (!row) return json({ error: 'not found' }, 404);
        return json({ data: row });
      }
      return json({ error: 'not found' }, 404);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 500);
    }
  },
};
