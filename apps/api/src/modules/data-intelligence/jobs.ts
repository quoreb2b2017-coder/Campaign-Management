import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DATA_QUEUES, DataJobType } from '@leadsmatics/contracts';
import { dataJobEvents, dataJobs, Database, poolConfig, sessionUrl } from '@leadsmatics/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Client } from 'pg';
import { uuidv7 } from 'uuidv7';
import { config } from '../../config';
import { DB, rows } from '../../common/db';
import { AppError } from '../../common/http';
import { audit, JobsService } from '../../common/services';

type SlotClient = Client & { __slot?: number };
/**
 * Advisory-lock key of a tenant's processing slot. The "v2" keeps these apart from the older "dice:" keys, which
 * were taken through the transaction pooler and can still be held on its shared connections.
 */
const slotKey = (tenantId: string, slot: number) => `dice-slot-v2:${tenantId}:${slot}`;

export type DataJob = typeof dataJobs.$inferSelect;

export interface JobContext {
  job: DataJob;
  /** Saves progress and an optional checkpoint (resume point) in the same call. */
  progress(processed: number, total?: number, checkpoint?: string | null, failed?: number): Promise<void>;
  event(message: string, data?: Record<string, unknown>, level?: 'info' | 'warn' | 'error'): Promise<void>;
  /** True once a cancel was requested; processors stop at the next batch boundary. */
  cancelled(): Promise<boolean>;
}
export type Processor = (ctx: JobContext) => Promise<Record<string, unknown>>;

export class JobCancelled extends Error {}

@Injectable()
export class DataJobService implements OnModuleInit {
  private log = new Logger('DataJobs');
  private processors = new Map<string, Processor>();

  constructor(
    @Inject(DB) private db: Database,
    private jobs: JobsService,
  ) {}

  onModuleInit() {
    // One database queue per Bull queue name. The row in data_jobs is the job; the poller claims it.
    const typesByQueue = new Map<string, DataJobType[]>();
    for (const [type, queue] of Object.entries(DATA_QUEUES) as Array<[DataJobType, string]>) {
      const list = typesByQueue.get(queue) ?? [];
      list.push(type);
      typesByQueue.set(queue, list);
    }
    for (const [queue, types] of typesByQueue) {
      this.jobs.register(queue, { claim: () => this.claim(types), run: (id) => this.run(id) });
    }
  }

  /** Takes the oldest queued job of these types. SKIP LOCKED lets several processes share the table. */
  private async claim(types: DataJobType[]): Promise<string | null> {
    const r = await rows<{ id: string }>(
      this.db,
      sql`update data_jobs set status = 'running', started_at = coalesce(started_at, now()), attempts = attempts + 1
          where id = (
            select id from data_jobs
            where status = 'queued' and type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
            order by created_at
            for update skip locked
            limit 1
          )
          returning id`,
    );
    return r[0]?.id ?? null;
  }

  register(type: DataJobType, p: Processor) {
    this.processors.set(type, p);
  }

  /**
   * Creates (or returns the existing) job for an idempotency key and queues it. Re-submitting the same request while
   * the job is queued or running returns that job instead of starting a second one.
   */
  async create(input: { tenantId: string; projectId?: string | null; importId?: string | null; type: DataJobType; options?: Record<string, unknown>; requestedBy: string | null; idempotencyKey?: string }) {
    const key = input.idempotencyKey ?? `${input.type}:${input.projectId ?? '-'}:${input.importId ?? '-'}:${Date.now()}`;
    const existing = (await this.db.select().from(dataJobs).where(and(eq(dataJobs.tenantId, input.tenantId), eq(dataJobs.idempotencyKey, key))))[0];
    if (existing && ['queued', 'running'].includes(existing.status)) return existing;
    const finalKey = existing ? `${key}:${uuidv7()}` : key;
    const [job] = await this.db
      .insert(dataJobs)
      .values({ id: uuidv7(), tenantId: input.tenantId, projectId: input.projectId ?? null, importId: input.importId ?? null, type: input.type, options: input.options ?? {}, requestedBy: input.requestedBy, idempotencyKey: finalKey })
      .returning();
    await this.event(job, 'queued', { type: job.type });
    await this.jobs.enqueue(DATA_QUEUES[input.type]);
    return job;
  }

  async cancel(tenantId: string, jobId: string, actorId: string) {
    const job = (await this.db.select().from(dataJobs).where(and(eq(dataJobs.id, jobId), eq(dataJobs.tenantId, tenantId))))[0];
    if (!job) throw new AppError('NOT_FOUND', 'Job not found', 404);
    if (!['queued', 'running'].includes(job.status)) throw new AppError('NOT_CANCELLABLE', `A ${job.status} job cannot be cancelled`);
    await this.db.update(dataJobs).set({ cancelRequested: true, ...(job.status === 'queued' ? { status: 'cancelled', finishedAt: new Date() } : {}) }).where(eq(dataJobs.id, jobId));
    await this.event(job, 'cancel requested', { by: actorId }, 'warn');
    await audit(this.db, { tenantId, actorId, action: 'data.job.cancel', entityType: 'data_job', entityId: jobId, summary: `${job.type} job cancel requested` });
  }

  /** Re-queues a failed, dead-lettered or cancelled job; it resumes from its checkpoint. */
  async retry(tenantId: string, jobId: string, actorId: string) {
    const job = (await this.db.select().from(dataJobs).where(and(eq(dataJobs.id, jobId), eq(dataJobs.tenantId, tenantId))))[0];
    if (!job) throw new AppError('NOT_FOUND', 'Job not found', 404);
    if (!['failed', 'dead', 'cancelled'].includes(job.status)) throw new AppError('NOT_RETRYABLE', `A ${job.status} job cannot be retried`);
    await this.db.update(dataJobs).set({ status: 'queued', error: null, cancelRequested: false, finishedAt: null }).where(eq(dataJobs.id, jobId));
    await this.event(job, 'retry requested', { by: actorId, resumeFrom: job.checkpoint });
    await audit(this.db, { tenantId, actorId, action: 'data.job.retry', entityType: 'data_job', entityId: jobId, summary: `${job.type} job re-queued from checkpoint ${job.checkpoint ?? 'start'}` });
    await this.jobs.enqueue(DATA_QUEUES[job.type as DataJobType]);
  }

  private async event(job: { id: string; tenantId: string }, message: string, data?: Record<string, unknown>, level: 'info' | 'warn' | 'error' = 'info') {
    await this.db.insert(dataJobEvents).values({ tenantId: job.tenantId, jobId: job.id, level, message: message.slice(0, 1000), data: data ?? null });
  }

  /**
   * Per-tenant concurrency: a job holds one of N advisory-lock slots for its tenant on a dedicated connection.
   * Locks are released when the connection ends, so a crashed worker never leaves a slot taken. The connection
   * goes through the session pooler (see sessionUrl), because behind Supabase's transaction pooler the lock could be
   * left on a shared server connection and the slot would stay taken. If the process dies, the connection closes and
   * Postgres releases the lock.
   */
  private async acquireSlot(tenantId: string): Promise<SlotClient | null> {
    const deadline = Date.now() + 30 * 60_000;
    const { connectionString, ssl } = poolConfig(sessionUrl(), 1);
    while (Date.now() < deadline) {
      const client: SlotClient = new Client({ connectionString, ssl, connectionTimeoutMillis: 15_000, keepAlive: true });
      client.on('error', (e) => this.log.warn(`Slot connection error: ${e.message}`));
      await client.connect();
      for (let i = 0; i < config.dice.tenantConcurrency; i++) {
        const r = await client.query('select pg_try_advisory_lock(hashtext($1)) ok', [slotKey(tenantId, i)]);
        if (r.rows[0].ok) {
          client.__slot = i;
          return client;
        }
      }
      await client.end().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 2000));
    }
    return null;
  }

  private async releaseSlot(client: SlotClient | null, tenantId: string) {
    if (!client) return;
    try {
      await client.query('select pg_advisory_unlock(hashtext($1))', [slotKey(tenantId, client.__slot ?? 0)]);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private stopping = false;
  /** Called on worker shutdown: running jobs stop at their next batch boundary and are retried from the checkpoint. */
  interruptAll() {
    this.stopping = true;
  }

  async run(jobId: string) {
    const maxAttempts = 3;
    let job = (await this.db.select().from(dataJobs).where(eq(dataJobs.id, jobId)))[0];
    if (!job || ['completed', 'cancelled'].includes(job.status)) return;
    const proc = this.processors.get(job.type);
    if (!proc) throw new Error(`No processor for data job type ${job.type}`);
    const attempt = job.attempts;
    let slot: SlotClient | null = null;
    try {
      slot = await this.acquireSlot(job.tenantId);
      if (!slot) throw new Error('Timed out waiting for a processing slot for this tenant');
      [job] = await this.db.update(dataJobs).set({ status: 'running', startedAt: job.startedAt ?? new Date(), error: null }).where(eq(dataJobs.id, jobId)).returning();
      await this.event(job, `started (attempt ${attempt} of ${maxAttempts})`, job.checkpoint ? { resumeFrom: job.checkpoint } : undefined);
      const ctx: JobContext = {
        job,
        progress: async (processed, total, checkpoint, failed) => {
          await this.db
            .update(dataJobs)
            .set({ processed, ...(total !== undefined ? { total } : {}), ...(checkpoint !== undefined ? { checkpoint } : {}), ...(failed !== undefined ? { failed } : {}) })
            .where(eq(dataJobs.id, jobId));
        },
        event: (m, d, l) => this.event(job, m, d, l),
        cancelled: async () => {
          if (this.stopping) throw new Error('Interrupted because the worker is stopping; the retry resumes from the last checkpoint');
          return (await this.db.select({ c: dataJobs.cancelRequested }).from(dataJobs).where(eq(dataJobs.id, jobId)))[0]?.c ?? false;
        },
      };
      const started = Date.now();
      const result = await proc(ctx);
      const seconds = Math.max(0.001, (Date.now() - started) / 1000);
      await this.db.update(dataJobs).set({ status: 'completed', result: { ...result, seconds: Math.round(seconds * 10) / 10 }, finishedAt: new Date() }).where(eq(dataJobs.id, jobId));
      await this.event(job, 'completed', { ...result, seconds });
    } catch (e) {
      const err = e as Error;
      if (err instanceof JobCancelled) {
        await this.db.update(dataJobs).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(dataJobs.id, jobId));
        await this.event(job, 'cancelled at a batch boundary', undefined, 'warn');
        return;
      }
      const last = attempt >= maxAttempts;
      const status = last ? 'failed' : 'queued';
      await this.db.update(dataJobs).set({ status, error: String(err.message ?? err).slice(0, 2000), ...(last ? { finishedAt: new Date() } : {}) }).where(eq(dataJobs.id, jobId));
      await this.event(job, `failed: ${err.message}`, { attempt, willRetry: !last }, 'error');
      this.log.error(`data job ${job.type} ${jobId} failed: ${err.stack ?? err}`);
    } finally {
      await this.releaseSlot(slot, job.tenantId);
    }
  }

  /** Jobs still marked running after a crash are re-queued by the next request that lists jobs. */
  async recoverOrphans(tenantId: string) {
    await this.db
      .update(dataJobs)
      .set({ status: 'failed', error: 'Interrupted (worker stopped); retry resumes from the last checkpoint', finishedAt: new Date() })
      .where(and(eq(dataJobs.tenantId, tenantId), inArray(dataJobs.status, ['running']), sql`${dataJobs.startedAt} < now() - interval '2 hours'`, sql`not exists (select 1 from data_job_events e where e.job_id = ${dataJobs.id} and e.created_at > now() - interval '10 minutes')`));
  }
}
