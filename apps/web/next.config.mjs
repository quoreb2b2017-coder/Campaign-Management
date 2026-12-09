import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The browser only ever talks to this origin. /api/v1/* is forwarded to the NestJS API by
 * src/app/api/v1/[...path]/route.ts, which reads API_INTERNAL_URL at request time (no rebuild needed).
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker uses the standalone server; Vercel builds its own output.
  output: process.env.VERCEL ? undefined : 'standalone',
  // Trace from the monorepo root so the server bundle includes the workspace packages.
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), '../../'),
  poweredByHeader: false,
  transpilePackages: ['@leadsmatics/contracts'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
