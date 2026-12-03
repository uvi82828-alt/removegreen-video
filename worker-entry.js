import openNextWorker from './.open-next/worker.js';

const API_ORIGIN = 'https://removegreen-video-api.pdf-translate.workers.dev';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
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
