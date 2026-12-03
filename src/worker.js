export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'removegreen-video-web' });
    }
    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      // Cloudflare Assets can return a 307 for an extensionless SPA route
      // before the Worker gets a chance to fall back to index.html.
      if (response.status !== 404 && response.status < 300) return response;
      if (!url.pathname.endsWith('/')) {
        const html = await env.ASSETS.fetch(new Request(new URL(`${url.pathname}.html`, request.url), request));
        if (html.status === 200) return html;
      }
      return env.ASSETS.fetch(new Request(new URL('/', request.url), request));
    }
    return new Response('Assets binding unavailable', { status: 503 });
  },
};
