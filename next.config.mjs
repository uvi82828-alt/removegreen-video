/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  images: { unoptimized: true },
  // These browser/runtime assets are loaded from the client or external services;
  // excluding them keeps the Worker below Cloudflare's script-size limit.
  outputFileTracingExcludes: {
    '*': [
      'node_modules/@ffmpeg/core/**',
      'node_modules/@img/**',
      'backend/node_modules/@img/**',
    ],
  },
};

export default nextConfig;
