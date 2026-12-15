import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { auditLogs, campaignEvents, counters, leadEvents, notifications, type Database } from '@leadsmatics/db';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { desc, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { waitUntil } from '@vercel/functions';
import { config } from '../config';
import type { Executor } from './db';

/* ---------------- Audit (hash-chained) ---------------- */

export interface AuditEntry {
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  userAgent?: string;
}

/** Writes an audit row whose hash covers the previous row, so tampering breaks the chain. */
export async function audit(ex: Executor, e: AuditEntry) {
  await ex.execute(sql`select pg_advisory_xact_lock(hashtext(${'audit:' + e.tenantId}))`);
  const prev = (await ex.select({ h: auditLogs.rowHash }).from(auditLogs).where(eq(auditLogs.tenantId, e.tenantId)).orderBy(desc(auditLogs.id)).limit(1))[0];
  const prevHash = prev?.h ?? 'GENESIS';
  const occurredAt = new Date();
  const rowHash = auditHash(prevHash, { ...e, occurredAt: occurredAt.toISOString() });
  await ex.insert(auditLogs).values({
    tenantId: e.tenantId,
    actorId: e.actorId,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    summary: e.summary ?? null,
    before: (e.before as object) ?? null,
    after: (e.after as object) ?? null,
    ip: e.ip ?? null,
    userAgent: e.userAgent ?? null,
    occurredAt,
    prevHash,
    rowHash,
  });
}

export function auditHash(prevHash: string, e: { action: string; entityType: string; entityId?: string | null; actorId: string | null; occurredAt: string; summary?: string | null }) {
  const canonical = JSON.stringify([prevHash, e.action, e.entityType, e.entityId ?? null, e.actorId, e.occurredAt, e.summary ?? null]);
  return createHash('sha256').update(canonical).digest('hex');
}

/* ---------------- Events and notifications ---------------- */

export async function leadEvent(
  ex: Executor,
  e: { tenantId: string; leadId: string; campaignId: string; type: string; actorId: string | null; from?: { stage: string; status: string }; to?: { stage: string; status: string }; payload?: Record<string, unknown> },
) {
  await ex.insert(leadEvents).values({
    id: uuidv7(),
    tenantId: e.tenantId,
    leadId: e.leadId,
    campaignId: e.campaignId,
    eventType: e.type,
    fromStage: e.from?.stage ?? null,
    fromStatus: e.from?.status ?? null,
    toStage: e.to?.stage ?? null,
    toStatus: e.to?.status ?? null,
    actorId: e.actorId,
    payload: e.payload ?? {},
  });
}

export async function campaignEvent(ex: Executor, e: { tenantId: string; campaignId: string; actorId: string | null; type: string; from?: string; to?: string; note?: string | null }) {
  await ex.insert(campaignEvents).values({
    id: uuidv7(),
    tenantId: e.tenantId,
    campaignId: e.campaignId,
    actorId: e.actorId,
    eventType: e.type,
    fromStatus: e.from ?? null,
    toStatus: e.to ?? null,
    note: e.note ?? null,
  });
}

export async function notify(ex: Executor, tenantId: string, userIds: Array<string | null | undefined>, n: { title: string; body?: string; link?: string }) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  await ex.insert(notifications).values(ids.map((userId) => ({ id: uuidv7(), tenantId, userId, title: n.title, body: n.body ?? null, link: n.link ?? null })));
}

/* ---------------- Human-readable codes ---------------- */

export async function nextCode(ex: Executor, tenantId: string, name: string, prefix: string, digits = 5): Promise<string> {
  const year = new Date().getUTCFullYear();
  const r = await ex
    .insert(counters)
    .values({ tenantId, name, year, value: 1 })
    .onConflictDoUpdate({ target: [counters.tenantId, counters.name, counters.year], set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return `${prefix}-${year}-${String(r[0].value).padStart(digits, '0')}`;
}

/** `QB-0142 - Asha Khan`. Strips characters Windows cannot put in a folder name. */
export function employeeFolderName(employeeCode: string, fullName: string): string {
  const clean = (value: string) =>
    value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
      .replace(/\.\./g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 60);
  return `${clean(employeeCode) || 'NO-ID'} - ${clean(fullName) || 'Unknown'}`;
}

const B32 = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomCode(prefix: string, len = 8): string {
  const bytes = randomBytes(len);
  return `${prefix}-${Array.from(bytes, (b) => B32[b % B32.length]).join('')}`;
}

/* ---------------- File storage (Supabase Storage) ---------------- */

/**
 * Files live in one private Supabase Storage bucket, reached with the service-role key from the API only.
 * The browser never talks to Supabase: downloads go through the API, which checks permissions first.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private log = new Logger('Storage');
  private base = `${config.supabase.url}/storage/v1`;
  private bucketReady: Promise<void> | null = null;

  async onModuleInit() {
    await this.ensureBucket();
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const key = config.supabase.serviceRoleKey;
    // Legacy service_role keys are JWTs and go in Authorization; new sb_secret_ keys go only in apikey.
    return { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}), ...extra };
  }

  private objectUrl(key: string) {
    return `${this.base}/object/${encodeURIComponent(config.supabase.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  private async fail(what: string, res: Response): Promise<never> {
    const body = await res.text().catch(() => '');
    throw new Error(`Supabase Storage ${what} failed: ${res.status} ${body.slice(0, 300)}`);
  }

  /** Creates the private bucket on first use. Safe to call repeatedly. */
  ensureBucket(): Promise<void> {
    if (!this.bucketReady) {
      this.bucketReady = (async () => {
        const bucket = config.supabase.bucket;
        const got = await fetch(`${this.base}/bucket/${encodeURIComponent(bucket)}`, { headers: this.headers() });
        if (got.ok) {
          const info = (await got.json()) as { public?: boolean };
          if (info.public) this.log.warn(`Bucket "${bucket}" is PUBLIC. Make it private in Supabase > Storage.`);
          return;
        }
        if (got.status === 401 || got.status === 403) await this.fail('authentication (check SUPABASE_SERVICE_ROLE_KEY)', got);
        const made = await fetch(`${this.base}/bucket`, {
          method: 'POST',
          headers: this.headers({ 'content-type': 'application/json' }),
          body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: config.maxUploadMb * 1024 * 1024 }),
        });
        if (!made.ok) {
          const text = await made.text();
          if (!/already exists|Duplicate/i.test(text)) throw new Error(`Supabase Storage create bucket failed: ${made.status} ${text.slice(0, 300)}`);
        }
        this.log.log(`Created private bucket "${bucket}"`);
      })().catch((e) => {
        this.bucketReady = null;
        throw e;
      });
    }
    return this.bucketReady;
  }

  /** Files land in `{employee id} - {name}/{area}/...`. The original file name is never used as a path. */
  newKey(owner: { employeeCode: string; fullName: string }, area: string, ext: string): string;
  /** System files (data-intelligence imports and exports) with no employee owner. */
  newKey(area: string, ext: string): string;
  newKey(ownerOrArea: { employeeCode: string; fullName: string } | string, areaOrExt: string, ext?: string) {
    if (typeof ownerOrArea === 'string') return this.datedKey(`system/${ownerOrArea}`, areaOrExt);
    return this.datedKey(`${employeeFolderName(ownerOrArea.employeeCode, ownerOrArea.fullName)}/${areaOrExt}`, ext ?? '');
  }

  private datedKey(folder: string, ext: string) {
    const safeExt = ext.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
    const d = new Date();
    return `${folder}/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${uuidv7()}${safeExt ? '.' + safeExt : ''}`;
  }

  /** Object storage has no empty folders: an employee's folder appears with their first file. */
  async ensureEmployees(_people: Array<{ employeeCode: string; fullName: string }>) {}

  async put(key: string, body: Buffer, contentType: string) {
    this.checkKey(key);
    await this.ensureBucket();
    const res = await fetch(this.objectUrl(key), {
      method: 'POST',
      headers: this.headers({ 'content-type': contentType || 'application/octet-stream', 'x-upsert': 'true', 'cache-control': 'no-store' }),
      body: new Uint8Array(body),
    });
    if (!res.ok) await this.fail(`upload of ${key}`, res);
  }

  /** Uploads a file that was first written to disk (data-intelligence imports and exports). */
  async putFile(key: string, filePath: string, contentType: string) {
    await this.put(key, await readFile(filePath), contentType);
  }

  /** Readable stream of a stored object, for parsers and downloads. */
  async getStream(key: string): Promise<Readable> {
    return Readable.from(await this.get(key));
  }

  async get(key: string): Promise<Buffer> {
    this.checkKey(key);
    const res = await fetch(this.objectUrl(key), { headers: this.headers() });
    if (!res.ok) await this.fail(`download of ${key}`, res);
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(key: string) {
    this.checkKey(key);
    const res = await fetch(`${this.base}/object/${encodeURIComponent(config.supabase.bucket)}`, {
      method: 'DELETE',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefixes: [key] }),
    });
    if (!res.ok) await this.fail(`delete of ${key}`, res);
  }

  /** Used by /health: true when the bucket answers with our key. */
  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.base}/bucket/${encodeURIComponent(config.supabase.bucket)}`, { headers: this.headers() });
      return res.ok;
    } catch {
      return false;
    }
  }

  private checkKey(key: string) {
    if (!key || key.startsWith('/') || key.split('/').some((p) => p === '' || p === '.' || p === '..')) throw new Error('Invalid storage key');
  }
}

/** Kept for callers; with Supabase Storage there is nothing to create up front. */
export async function syncEmployeeFolders(_db: Database, _storage: StorageService) {}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/* ---------------- Background jobs (queue in the Supabase database) ---------------- */

/**
 * A queue is a table with a status column. `claim` atomically takes one queued row
 * (UPDATE ... FOR UPDATE SKIP LOCKED) and returns its id, so any number of API or worker
 * processes can poll the same table without running a job twice.
 */
export interface JobQueue {
  claim: () => Promise<string | null>;
  run: (id: string) => Promise<void>;
}

/** True inside a Vercel function: no background timers, work after the response must go through waitUntil. */
export const serverless = process.env.VERCEL === '1';

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('Jobs');
  private queues = new Map<string, JobQueue>();
  private timer: NodeJS.Timeout | null = null;
  private draining = false;
  private stopped = false;

  register(name: string, queue: JobQueue) {
    this.queues.set(name, queue);
  }

  onApplicationBootstrap() {
    // A long-running server polls the queue. On Vercel there is no process between requests:
    // jobs start from enqueue() (kept alive with waitUntil) and from the cron route /api/v1/jobs/run.
    if (serverless || process.env.JOBS_DISABLED === 'true') return;
    this.timer = setInterval(() => this.kick(), config.jobs.pollMs);
    this.timer.unref();
    this.kick();
  }

  /** The row is already in the table; this only starts processing right away. */
  async enqueue(name: string, _data?: Record<string, unknown>, _jobId?: string, _opts?: unknown) {
    if (!this.queues.has(name)) throw new Error(`No queue registered for ${name}`);
    if (serverless) {
      waitUntil(this.runUntilEmpty().catch((e) => this.log.error(`Job run failed: ${e?.message ?? e}`)));
      return;
    }
    setImmediate(() => this.kick());
  }

  private kick() {
    if (this.draining || this.stopped) return;
    this.draining = true;
    this.runUntilEmpty()
      .catch((e) => this.log.error(`Job poll failed: ${e?.message ?? e}`))
      .finally(() => (this.draining = false));
  }

  private async claimAny(): Promise<{ name: string; q: JobQueue; id: string } | null> {
    for (const [name, q] of this.queues) {
      const id = await q.claim();
      if (id) return { name, q, id };
    }
    return null;
  }

  /** Runs queued jobs (JOBS_CONCURRENCY at a time) until none are left. Resolves with how many ran. */
  async runUntilEmpty(): Promise<number> {
    let done = 0;
    const lane = async () => {
      while (!this.stopped) {
        const job = await this.claimAny();
        if (!job) return;
        await job.q.run(job.id).catch((e) => this.log.error(`${job.name} job ${job.id} failed: ${e?.stack ?? e}`));
        done++;
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, config.jobs.concurrency) }, lane));
    return done;
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }
}
