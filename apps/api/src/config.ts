import { createHash } from 'node:crypto';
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
  /** Data jobs run on the database queue. Kept so shared code can tell Redis mode from this one. */
  redisUrl: null as string | null,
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
  dice: {
    /** Upload limit for data-intelligence imports (streamed to disk, never held in memory). */
    maxUploadMb: Number(process.env.DATA_MAX_UPLOAD_MB ?? 200),
    /** Largest uncompressed size accepted inside an XLSX (zip-bomb guard). */
    maxXlsxUncompressedMb: Number(process.env.DATA_MAX_XLSX_UNCOMPRESSED_MB ?? 1024),
    maxRowsPerImport: Number(process.env.DATA_MAX_ROWS_PER_IMPORT ?? 2_000_000),
    /**
     * Pepper for keyed hashes of emails and phones. Falls back to the session secret so an existing
     * deployment keeps booting; set DATA_HASH_PEPPER before the first DNC import and do not change it later.
     */
    hashPepper: process.env.DATA_HASH_PEPPER || required('SESSION_SECRET', 'dev-only-session-secret-change-me-32chars!!'),
    /** 32-byte key (base64) for AES-256-GCM encryption of enrichment provider credentials. */
    encryptionKey: process.env.DATA_ENCRYPTION_KEY || createHash('sha256').update(required('SESSION_SECRET', 'dev-only-session-secret-change-me-32chars!!')).digest('base64'),
    dnsTimeoutMs: Number(process.env.DATA_DNS_TIMEOUT_MS ?? 4000),
    dnsConcurrency: Number(process.env.DATA_DNS_CONCURRENCY ?? 20),
    dnsCacheDays: Number(process.env.DATA_DNS_CACHE_DAYS ?? 7),
    dnsCanaryDomains: (process.env.DATA_DNS_CANARY_DOMAINS ?? 'gmail.com,outlook.com,yahoo.com').split(',').map((d) => d.trim()).filter(Boolean),
    batchSize: Number(process.env.DATA_BATCH_SIZE ?? 1000),
    tenantConcurrency: Number(process.env.DATA_TENANT_CONCURRENCY ?? 2),
    downloadTokenMinutes: Number(process.env.DATA_DOWNLOAD_TOKEN_MINUTES ?? 10),
    exportRetentionDays: Number(process.env.DATA_EXPORT_RETENTION_DAYS ?? 7),
    ollamaUrl: process.env.OLLAMA_URL || null,
    ollamaModel: process.env.OLLAMA_MODEL || 'llama3.1:8b',
  },
};
