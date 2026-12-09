import { assertSupabaseUrl } from '@leadsmatics/db';

/** All configuration comes from environment variables; nothing secret lives in code. */
function required(name: string, fallbackForDev?: string): string {
  const v = process.env[name];
  if (v && v.length) return v;
  if (process.env.NODE_ENV !== 'production' && fallbackForDev !== undefined) return fallbackForDev;
  throw new Error(`Missing required environment variable ${name}`);
}

/**
 * Leadsmatics uses one backend service: Supabase.
 *   - Database: Supabase Postgres (DATABASE_URL)
 *   - Files:    Supabase Storage (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, private bucket SUPABASE_STORAGE_BUCKET)
 *   - Jobs:     a queue in the same Postgres database (import_jobs), no Redis
 */
if (process.env.DATABASE_URL?.includes('YOUR-PASSWORD')) {
  throw new Error('DATABASE_URL in .env still has [YOUR-PASSWORD]. Replace it with your Supabase database password (or run "npm run setup:db").');
}
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is empty in .env. Run "npm run setup:db" in the project folder to add your Supabase connection.');
}
const databaseUrl = required('DATABASE_URL');
assertSupabaseUrl(databaseUrl);

const supabaseUrl = required('SUPABASE_URL').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
  throw new Error(`SUPABASE_URL must look like https://PROJECT_REF.supabase.co (got "${supabaseUrl}")`);
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  // Railway (and most hosts) provide PORT; API_PORT is the local/Docker setting.
  port: Number(process.env.PORT ?? process.env.API_PORT ?? 4000),
  databaseUrl,
  sessionSecret: required('SESSION_SECRET', 'dev-only-session-secret-change-me-32chars!!'),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  supabase: {
    url: supabaseUrl,
    serviceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
    bucket: process.env.SUPABASE_STORAGE_BUCKET || 'leadsmatics',
  },
  jobs: {
    /** How often an idle process checks the database for queued jobs. */
    pollMs: Number(process.env.JOBS_POLL_MS ?? 5000),
    concurrency: Number(process.env.JOBS_CONCURRENCY ?? 2),
  },
  keycloak: {
    issuer: process.env.KEYCLOAK_ISSUER || null,
    clientId: process.env.KEYCLOAK_CLIENT_ID || 'leadsmatics-web',
    clientSecret: process.env.KEYCLOAK_CLIENT_SECRET || '',
    redirectUri: process.env.KEYCLOAK_REDIRECT_URI || 'http://localhost:3000/api/v1/auth/oidc/callback',
  },
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 50),
};
