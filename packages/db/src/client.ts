import fs from 'node:fs';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, PoolConfig } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/**
 * Leadsmatics runs only on Supabase (managed PostgreSQL). Any other database host is refused.
 *
 * Accepted hosts:
 *   aws-0-REGION.pooler.supabase.com   (transaction pooler :6543 for the app, session pooler :5432 for migrations)
 *   db.PROJECT_REF.supabase.co         (direct connection :5432)
 *
 * DATABASE_SSL picks the TLS mode (blank = require):
 *   require  TLS, certificate not checked (what `sslmode=require` means in psql)
 *   verify   TLS and the server certificate is checked against DATABASE_SSL_CA (path to the CA .crt file)
 */
export function assertSupabaseUrl(url: string, name = 'DATABASE_URL'): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${name} is not a valid connection string`);
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error(`${name} must start with postgresql://`);
  if (!/\.supabase\.(co|com)$/i.test(parsed.hostname)) {
    throw new Error(`${name} must point to Supabase (*.supabase.com or *.supabase.co); got host "${parsed.hostname}". Copy it from Supabase dashboard > Connect.`);
  }
  if (!parsed.password) throw new Error(`${name} has no password. Put the Supabase database password in it (URL-encoded).`);
  return parsed;
}

export function poolConfig(url: string, max: number): PoolConfig {
  const parsed = assertSupabaseUrl(url);
  const mode = (process.env.DATABASE_SSL || 'require').toLowerCase();
  // node-postgres lets ssl settings in the URL override the ones passed here, so the URL keeps none of them.
  for (const k of ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) parsed.searchParams.delete(k);

  let ssl: PoolConfig['ssl'];
  if (mode === 'require') ssl = { rejectUnauthorized: false };
  else if (mode === 'verify') {
    const ca = process.env.DATABASE_SSL_CA;
    if (!ca) throw new Error('DATABASE_SSL=verify needs DATABASE_SSL_CA (path to the server CA certificate)');
    ssl = { rejectUnauthorized: true, ca: fs.readFileSync(ca, 'utf8') };
  } else throw new Error(`DATABASE_SSL must be require or verify (got "${mode}")`);

  return { connectionString: parsed.toString(), max, ssl };
}

// A serverless function serves one request at a time, so a small pool is enough there;
// a long-running server handles many requests in parallel and wants more connections.
const defaultPoolMax = process.env.VERCEL === '1' ? 3 : 10;

export function createDb(url = process.env.DATABASE_URL, max = Number(process.env.DATABASE_POOL_MAX ?? defaultPoolMax)) {
  if (!url) throw new Error('DATABASE_URL is not set');
  // Every new connection to Supabase costs a TLS handshake (hundreds of ms), so keep connections warm:
  // TCP keep-alive stops the network dropping them silently, and idle ones live for 2 minutes before closing.
  const pool = new Pool({
    ...poolConfig(url, max),
    idleTimeoutMillis: 120_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  pool.on('error', (e) => console.error('Postgres pool error:', e.message));
  const db = drizzle(pool, { schema });
  return { db, pool };
}

/**
 * A URL whose connections are real, dedicated Postgres sessions, for session state such as advisory locks.
 * Supabase's transaction pooler (port 6543) hands the same server connection to different clients, so a lock taken
 * there can stay behind after the unlock runs elsewhere. Its session pooler (port 5432) keeps one server connection
 * per client connection, and closing that connection releases the lock.
 */
export function sessionUrl(url = process.env.DATABASE_URL) {
  if (process.env.DATABASE_MIGRATION_URL) return process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const u = new URL(url);
  if (u.hostname.endsWith('.pooler.supabase.com') && u.port === '6543') u.port = '5432';
  return u.toString();
}

/** Migrations and seeding want a direct (non-pooled) connection; on Supabase that is a different URL. */
export function migrationUrl() {
  return process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
}
