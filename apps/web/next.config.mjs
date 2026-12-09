import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The browser only ever talks to this origin; /api/v1 is proxied to the NestJS API.
 * On Vercel set API_INTERNAL_URL to the API project's URL, e.g. https://leadsmatics-api.vercel.app
 */
const API_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker uses the standalone server; Vercel builds its own output.
  output: process.env.VERCEL ? undefined : 'standalone',
  // Trace from the monorepo root so the server bundle includes the workspace packages.
  outputFileTracingRoot: path.join(path.dirname(fileURLToPath(import.meta.url)), '../../'),
  poweredByHeader: false,
  transpilePackages: ['@leadsmatics/contracts'],
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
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
