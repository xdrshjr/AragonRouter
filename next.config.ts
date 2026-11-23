import type { NextConfig } from 'next';

/**
 * AragonRouter Next.js configuration.
 *
 * Only two concerns live here:
 *  - keep the proxy routes on the Node.js runtime so `node:sqlite` is available;
 *  - harden every response with three security headers.
 *
 * `GET /` is served by `src/app/page.tsx` (the landing page) and is **not** redirected to
 * the console any more; the redirect that used to live here was the product's only answer
 * to "what is this site", and it has been replaced by a real page.
 *
 * No environment variables are read at build time: every secret is resolved at
 * request time in `src/lib/env.ts` so that `next build` never needs real
 * credentials.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        // The console and the admin API are never embedded and never sniffed.
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ];
  },
};

export default nextConfig;
