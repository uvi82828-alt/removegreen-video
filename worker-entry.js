import openNextWorker from './.open-next/worker.js';

const API_ORIGIN = 'https://removegreen-video-api.pdf-translate.workers.dev';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/api/_site/events') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
      if (!env.DB) return Response.json({ error: 'Event storage unavailable' }, { status: 503 });
      const contentType = request.headers.get('content-type') || '';
      const contentLength = Number(request.headers.get('content-length') || 0);
      if (!contentType.toLowerCase().includes('application/json')) {
        return Response.json({ error: 'Content-Type must be application/json' }, { status: 415 });
      }
      if (contentLength > 16_384) return Response.json({ error: 'Event body too large' }, { status: 413 });
      let event;
      try {
        const body = await request.text();
        if (body.length > 16_384) return Response.json({ error: 'Event body too large' }, { status: 413 });
        event = JSON.parse(body);
      } catch {
        return Response.json({ error: 'Invalid JSON' }, { status: 400 });
      }
      const validProps = (value) => value && typeof value === 'object' && !Array.isArray(value)
        && Object.keys(value).length <= 50
        && Object.entries(value).every(([key, item]) => key.length <= 100 && ['string', 'number', 'boolean'].includes(typeof item) && (typeof item !== 'string' || item.length <= 1000) && (typeof item !== 'number' || Number.isFinite(item)));
      const workerOwnedEvents = new Set(['purchase', 'refund', 'checkout_started', 'checkout_completed']);
      const props = event?.props === undefined ? {} : event.props;
      const sid = event?.sid === undefined || event.sid === '' ? null : event.sid;
      if (!event || typeof event.name !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(event.name)
        || workerOwnedEvents.has(event.name)
        || typeof event.path !== 'string' || !event.path.startsWith('/') || event.path.length > 2048
        || !validProps(props)
        || (sid !== null && (typeof sid !== 'string' || !/^[0-9a-f]{16}$/.test(sid)))) {
        return Response.json({ error: 'Invalid event' }, { status: 400 });
      }
      const id = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const occurredAt = new Date().toISOString();
      try {
        await env.DB.prepare('INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(id, event.name, event.path, JSON.stringify(props), occurredAt, sid).run();
      } catch {
        return Response.json({ error: 'Could not store event' }, { status: 500 });
      }
      return Response.json({ ok: true, id }, { status: 201 });
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const apiUrl = new URL(url.pathname + url.search, API_ORIGIN);
      return fetch(new Request(apiUrl, request));
    }
    const response = await openNextWorker.fetch(request, env, ctx);
    // The landing page must always resolve to the current homepage. Tool pages
    // remain cacheable, but the homepage must not be stored at the edge.
    if (url.pathname === '/') {
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store, max-age=0');
      headers.delete('CDN-Cache-Control');
      headers.delete('Cloudflare-CDN-Cache-Control');
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const headers = new Headers(response.headers);
    const assetContentTypes = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.avif': 'image/avif',
    };
    const assetExtension = Object.keys(assetContentTypes).find((extension) => url.pathname.toLowerCase().endsWith(extension));
    if (assetExtension && response.ok) headers.set('Content-Type', assetContentTypes[assetExtension]);
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
