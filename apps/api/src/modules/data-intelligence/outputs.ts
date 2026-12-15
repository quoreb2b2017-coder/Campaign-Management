/** Screening jobs, QC decisions, campaign readiness, exports and promotion into contacts/campaigns. */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { QcDecision, SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { accounts, campaigns, contacts, dataCorrections, dataExports, dataProjects, dataQcReviews, dataRecords, Database, leads } from '@leadsmatics/db';
import { DiceRules, isFormulaLike } from '@leadsmatics/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { config } from '../../config';
import { DB, rows } from '../../common/db';
import { AppError } from '../../common/http';
import { audit, leadEvent, randomCode, StorageService } from '../../common/services';
import { DedupeService } from './dedupe';
import { EnrichmentService } from './enrichment';
import { DataJobService, JobCancelled, JobContext } from './jobs';
import { ScreeningService } from './screening';
import { rulesFor } from './shared';

type RecordRow = typeof dataRecords.$inferSelect;

/** Why a record is or is not campaign-ready. Eligibility gates come first; score alone never makes a record ready. */
export function readiness(r: Pick<RecordRow, 'state' | 'screeningStatus' | 'qcStatus' | 'qualityScore' | 'dupStatus' | 'current' | 'emailStatus' | 'errorIssueCount'>, rules: DiceRules) {
  const reasons: string[] = [];
  if (r.screeningStatus !== 'clear') reasons.push(r.screeningStatus === 'unscreened' ? 'not screened against suppression and DNC' : `compliance: ${r.screeningStatus}`);
  if (r.qcStatus !== 'approved') reasons.push('not QC-approved');
  if (['duplicate', 'merged'].includes(r.dupStatus)) reasons.push('duplicate of another record');
  if ((r.qualityScore ?? 0) < rules.scoring.campaignReadyMin) reasons.push(`quality score below ${rules.scoring.campaignReadyMin}`);
  const cur = (r.current ?? {}) as Record<string, unknown>;
  const missing = rules.requiredFields.filter((f) => !cur[f]);
  if (missing.length) reasons.push(`missing ${missing.join(', ')}`);
  if (['INVALID', 'DISPOSABLE', 'MISSING'].includes(r.emailStatus ?? 'MISSING') && rules.requiredFields.includes('business_email')) reasons.push(`email ${String(r.emailStatus ?? 'missing').toLowerCase()}`);
  return { ready: reasons.length === 0, reasons };
}

/** Exceptions shown before (batch) QC approval. */
export function exceptionsOf(r: Pick<RecordRow, 'screeningStatus' | 'errorIssueCount' | 'dupStatus' | 'enrichmentStatus' | 'qualityScore' | 'issueCount'>, rules: DiceRules): string[] {
  const out: string[] = [];
  if (r.screeningStatus !== 'clear') out.push(`screening ${r.screeningStatus}`);
  if (r.errorIssueCount > 0) out.push(`${r.errorIssueCount} error issue(s)`);
  if (r.dupStatus === 'candidate') out.push('unresolved duplicate candidate');
  if (['duplicate', 'merged'].includes(r.dupStatus)) out.push('marked as duplicate');
  if (r.enrichmentStatus === 'NEEDS_REVIEW') out.push('enrichment awaiting review');
  if ((r.qualityScore ?? 0) < rules.scoring.campaignReadyMin) out.push('low quality score');
  return out;
}

@Injectable()
export class OutputService {
  private log = new Logger('DataOutputs');
  constructor(
    @Inject(DB) private db: Database,
    private jobs: DataJobService,
    private screening: ScreeningService,
    private storage: StorageService,
    private enrichment: EnrichmentService,
    private dedupe: DedupeService,
  ) {
    jobs.register('screen', (ctx) => this.screenJob(ctx));
    jobs.register('export', (ctx) => this.exportJob(ctx));
    jobs.register('promote', (ctx) => this.promoteJob(ctx));
  }

  /* ---------------- Screening job ---------------- */

  async screenJob(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const opts = ctx.job.options as { recordIds?: string[]; stage?: string };
    const filter = sql`project_id = ${projectId} and state not in ('MERGED')${opts.recordIds?.length ? sql` and id in (${sql.join(opts.recordIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}`;
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select (${ctx.job.checkpoint ? ctx.job.processed ?? 0 : 0} + count(*))::int n from data_records where ${filter} and id > ${ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000'}::uuid`);
    const totals = { clear: 0, suppressed: 0, dnc: 0, error: 0 };
    let last = ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000';
    // On retry, progress continues from what the earlier attempt already processed.
    let done = ctx.job.checkpoint ? (ctx.job.processed ?? 0) : 0;
    await ctx.progress(0, n);
    while (true) {
      const ids = (await rows<{ id: string }>(this.db, sql`select id from data_records where ${filter} and id > ${last}::uuid order by id limit ${config.dice.batchSize}`)).map((r) => r.id);
      if (!ids.length) break;
      const c = await this.db.transaction((tx) => this.screening.screenRecords(tx, projectId, ids, (opts.stage as never) ?? 'cleansing', ctx.job.requestedBy, ctx.job.id));
      for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += c[k];
      done += ids.length;
      last = ids[ids.length - 1];
      await ctx.progress(done, n, last, totals.error);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    return { records: done, ...totals };
  }

  /* ---------------- QC ---------------- */

  async qcDecide(me: { id: string; tenantId: string }, projectId: string, decision: QcDecision, input: { recordIds: string[]; comment?: string; reason?: string; approveCorrectionIds?: string[]; rejectCorrectionIds?: string[]; acknowledgedExceptions?: number }) {
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules = await rulesFor(this.db, project.ruleVersionId);
    const recs = await this.db.select().from(dataRecords).where(and(inArray(dataRecords.id, input.recordIds), eq(dataRecords.projectId, projectId), eq(dataRecords.tenantId, me.tenantId)));
    if (recs.length !== input.recordIds.length) throw new AppError('NOT_FOUND', 'Some records are not in this project', 404);
    const locked = recs.filter((r) => ['EXPORTED', 'PROMOTED', 'MERGED'].includes(r.state));
    if (locked.length) throw new AppError('RECORD_LOCKED', `${locked.length} record(s) were already exported, promoted or merged`);
    if (decision === 'reject' && !input.reason) throw new AppError('REASON_REQUIRED', 'Give a rejection reason');

    // Field-level decisions first, so the approval below sees the corrected values.
    for (const [ids, approve] of [[input.approveCorrectionIds ?? [], true], [input.rejectCorrectionIds ?? [], false]] as const) {
      if (!ids.length) continue;
      const list = await this.db.select().from(dataCorrections).where(and(inArray(dataCorrections.id, [...ids]), eq(dataCorrections.projectId, projectId), eq(dataCorrections.status, 'proposed')));
      if (list.length !== ids.length) throw new AppError('NOT_FOUND', 'Some corrections were not found or already decided', 404);
      await this.db.transaction(async (tx) => {
        for (const c of list) {
          if (approve) await this.enrichment.applyValue(tx, me.tenantId, projectId, c.recordId, c.field, c.newValue, { origin: 'correction', ref: c.id, provider: c.source, confidence: null, actorId: me.id });
          await tx.update(dataCorrections).set({ status: approve ? 'approved' : 'rejected', decidedBy: me.id, decidedAt: new Date() }).where(eq(dataCorrections.id, c.id));
        }
      });
      if (approve) await this.dedupe.recleanse(projectId, [...new Set(list.map((c) => c.recordId))]);
    }

    let fresh = recs;
    let blocked: string[] = [];
    if (decision === 'approve') {
      // Compliance is re-checked now; a block cannot be overridden by QC.
      await this.db.transaction((tx) => this.screening.screenRecords(tx, projectId, input.recordIds, 'pre_qc', me.id, null));
      fresh = await this.db.select().from(dataRecords).where(inArray(dataRecords.id, input.recordIds));
      blocked = fresh.filter((r) => r.screeningStatus !== 'clear').map((r) => r.id);
      const dups = fresh.filter((r) => ['duplicate', 'merged'].includes(r.dupStatus)).map((r) => r.id);
      blocked.push(...dups);
      const exceptions = fresh.filter((r) => !blocked.includes(r.id)).reduce((n, r) => n + (exceptionsOf(r, rules).length ? 1 : 0), 0);
      if (input.recordIds.length > 1 && input.acknowledgedExceptions !== exceptions) {
        throw new AppError('ACKNOWLEDGE_EXCEPTIONS', `This batch has ${exceptions} record(s) with exceptions and ${blocked.length} that cannot be approved. Review them and confirm the count.`, 409, { exceptions, blocked: blocked.length });
      }
    }
    if (decision === 'approve' && blocked.length === input.recordIds.length) {
      throw new AppError('NOT_APPROVABLE', blocked.length === 1 ? 'This record is on a DNC or suppression list (or is a duplicate) and cannot be approved' : 'None of these records can be approved (compliance blocks or duplicates)', 409, { refusedIds: blocked });
    }
    const batchId = input.recordIds.length > 1 ? uuidv7() : null;
    const approvedIds = fresh.filter((r) => !blocked.includes(r.id)).map((r) => r.id);
    const target = decision === 'approve' ? approvedIds : input.recordIds;
    const result = { decided: 0, exportReady: 0, approvedNotReady: 0, refused: blocked.length };
    await this.db.transaction(async (tx) => {
      for (const r of fresh.filter((x) => target.includes(x.id))) {
        await tx.insert(dataQcReviews).values({ id: uuidv7(), tenantId: me.tenantId, projectId, recordId: r.id, decision, comment: input.comment ?? null, reason: input.reason ?? null, batchId, exceptionsAcknowledged: input.acknowledgedExceptions ?? null, reviewerId: me.id });
        let state = r.state;
        let qcStatus = r.qcStatus;
        if (decision === 'approve') {
          qcStatus = 'approved';
          const rd = readiness({ ...r, qcStatus }, rules);
          state = rd.ready ? 'EXPORT_READY' : 'APPROVED';
          rd.ready ? result.exportReady++ : result.approvedNotReady++;
        } else if (decision === 'reject') {
          qcStatus = 'rejected';
          state = 'REJECTED';
        } else if (decision === 'request_correction') qcStatus = 'correction_requested';
        else if (decision === 'escalate') qcStatus = 'escalated';
        else qcStatus = 'unresolved';
        await tx.update(dataRecords).set({ qcStatus, state, qcAt: new Date(), qcBy: me.id, updatedAt: new Date() }).where(eq(dataRecords.id, r.id));
        result.decided++;
      }
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: `data.qc.${decision}`, entityType: 'data_project', entityId: projectId, summary: `${result.decided} record(s): ${decision}${blocked.length ? `, ${blocked.length} refused (compliance or duplicate)` : ''}`, after: { batchId, ...result } });
    });
    return { ...result, refusedIds: blocked };
  }

  /* ---------------- Exports ---------------- */

  /** Deletes export files past their retention period. The export row (who, when, row count, SHA-256) is kept. */
  async purgeExpiredExports(): Promise<number> {
    const due = await rows<{ id: string; tenant_id: string; file_key: string }>(this.db, sql`select id, tenant_id, file_key from data_exports where file_key is not null and expires_at < now() limit 500`);
    for (const e of due) {
      try {
        await this.storage.remove(e.file_key);
      } catch (err) {
        this.log.warn(`could not delete expired export file ${e.file_key}: ${(err as Error).message}`);
        continue;
      }
      await this.db.update(dataExports).set({ fileKey: null, status: 'expired' }).where(eq(dataExports.id, e.id));
      await audit(this.db, { tenantId: e.tenant_id, actorId: null, action: 'data.export.purge', entityType: 'data_export', entityId: e.id, summary: 'file deleted after the retention period' });
    }
    return due.length;
  }

  async exportJob(ctx: JobContext) {
    const exp = (await this.db.select().from(dataExports).where(eq(dataExports.jobId, ctx.job.id)))[0];
    if (!exp) throw new Error('Export not found');
    await this.db.update(dataExports).set({ status: 'running' }).where(eq(dataExports.id, exp.id));
    const projectId = exp.projectId;
    const scopeCond = exp.scope === 'export_ready' ? sql`state in ('EXPORT_READY', 'EXPORTED')` : exp.scope === 'approved' ? sql`state in ('APPROVED', 'EXPORT_READY', 'EXPORTED')` : sql`state not in ('MERGED', 'REJECTED', 'BLOCKED', 'FAILED') and error_issue_count = 0 and dup_status not in ('duplicate', 'merged')`;
    const ids = (await rows<{ id: string }>(this.db, sql`select id from data_records where project_id = ${projectId} and ${scopeCond} order by import_id, row_no`)).map((r) => r.id);
    // Final compliance check right before data leaves the system.
    for (let i = 0; i < ids.length; i += config.dice.batchSize) {
      const chunk = ids.slice(i, i + config.dice.batchSize);
      await this.db.transaction((tx) => this.screening.screenRecords(tx, projectId, chunk, 'pre_delivery', exp.createdBy, ctx.job.id));
    }
    const present = await rows<{ k: string }>(this.db, sql`select distinct jsonb_object_keys(current) k from data_records where project_id = ${projectId}`);
    const keys = new Set(present.map((p) => p.k));
    const fields = [...SYSTEM_FIELDS.map((f) => f.key).filter((k) => keys.has(k)), ...['company_domain', 'country_code', 'state_code'].filter((k) => keys.has(k))];
    const rawHeaders = exp.includeRaw ? (await rows<{ k: string }>(this.db, sql`select distinct jsonb_object_keys(raw) k from data_records where project_id = ${projectId}`)).map((r) => r.k) : [];
    const header = [...fields, 'quality_score', 'quality_grade', 'email_status', 'phone_status', 'screening_status', 'enrichment_status', 'record_id', 'source_file', 'source_row', ...rawHeaders.map((h) => `raw: ${h}`)];
    const tmp = path.join(os.tmpdir(), `lm-export-${exp.id}.${exp.format}`);
    const cell = (v: unknown) => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return isFormulaLike(s) ? `'${s}` : s;
    };
    let count = 0;
    const exportedIds: string[] = [];
    const write = async (emit: (vals: string[]) => Promise<void> | void) => {
      await emit(header);
      for (let i = 0; i < ids.length; i += config.dice.batchSize) {
        const chunk = ids.slice(i, i + config.dice.batchSize);
        const list = await rows<{ id: string; current: Record<string, unknown>; raw: Record<string, unknown>; quality_score: number; grade: string; email_status: string; phone_status: string; screening_status: string; enrichment_status: string; row_no: number; file_name: string; state: string }>(
          this.db,
          sql`select r.id, r.current, r.raw, r.quality_score, r.grade, r.email_status, r.phone_status, r.screening_status, r.enrichment_status, r.row_no, i.file_name, r.state
              from data_records r join data_imports i on i.id = r.import_id where r.id in (${sql.join(chunk.map((x) => sql`${x}::uuid`), sql`, `)}) and r.screening_status = 'clear' order by r.import_id, r.row_no`,
        );
        for (const r of list) {
          await emit([...fields.map((f) => cell(r.current?.[f])), String(r.quality_score ?? ''), r.grade ?? '', r.email_status ?? '', r.phone_status ?? '', r.screening_status, r.enrichment_status, r.id, r.file_name, String(r.row_no), ...rawHeaders.map((h) => cell(r.raw?.[h]))]);
          count++;
          if (['APPROVED', 'EXPORT_READY'].includes(r.state)) exportedIds.push(r.id);
        }
        await ctx.progress(Math.min(i + chunk.length, ids.length), ids.length);
        if (await ctx.cancelled()) throw new JobCancelled();
      }
    };
    try {
      if (exp.format === 'xlsx') {
        const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: tmp, useStyles: false, useSharedStrings: false });
        const ws = wb.addWorksheet('Records');
        await write((vals) => ws.addRow(vals).commit());
        ws.commit();
        await wb.commit();
      } else {
        const out = createWriteStream(tmp);
        out.write('﻿');
        await write(
          (vals) =>
            new Promise<void>((res) => {
              const ok = out.write(vals.map((v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',') + '\r\n');
              ok ? res() : out.once('drain', () => res());
            }),
        );
        await new Promise<void>((res, rej) => out.end((e?: Error) => (e ? rej(e) : res())));
      }
      const buf = await fs.readFile(tmp);
      const sha = createHash('sha256').update(buf).digest('hex');
      const key = this.storage.newKey('data-exports', exp.format);
      await this.storage.putFile(key, tmp, exp.format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
      await this.db.update(dataExports).set({ status: 'completed', rowCount: count, fileKey: key, fileSha256: sha, completedAt: new Date(), expiresAt: new Date(Date.now() + config.dice.exportRetentionDays * 86_400_000) }).where(eq(dataExports.id, exp.id));
      for (let i = 0; i < exportedIds.length; i += 5000) await this.db.update(dataRecords).set({ state: 'EXPORTED', updatedAt: new Date() }).where(inArray(dataRecords.id, exportedIds.slice(i, i + 5000)));
      await audit(this.db, { tenantId: exp.tenantId, actorId: exp.createdBy, action: 'data.export', entityType: 'data_project', entityId: projectId, summary: `${count} records exported (${exp.format}, ${exp.scope})`, after: { exportId: exp.id, sha256: sha } });
      return { rows: count, excludedByScreening: ids.length - count };
    } catch (e) {
      await this.db.update(dataExports).set({ status: 'failed' }).where(eq(dataExports.id, exp.id));
      throw e;
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }

  /* ---------------- Promotion into contacts / campaign ---------------- */

  /**
   * Promotes campaign-ready records into contacts and accounts, and (campaign-linked) into the campaign as new
   * `sourced` leads. It never allocates: the campaign's own verification and allocation steps follow as usual.
   * Existing contacts are only filled where empty; their current values are never overwritten.
   */
  async promoteJob(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const opts = ctx.job.options as { campaignId?: string | null; recordIds?: string[] };
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules = await rulesFor(this.db, project.ruleVersionId);
    const campaignId = opts.campaignId ?? project.campaignId;
    const camp = campaignId ? (await this.db.select().from(campaigns).where(eq(campaigns.id, campaignId)))[0] : null;
    if (campaignId && (!camp || camp.tenantId !== project.tenantId)) throw new Error('Campaign not found');
    if (camp && ['reconciled', 'archived', 'cancelled', 'completed'].includes(camp.status)) throw new Error(`Campaign ${camp.code} no longer accepts leads (${camp.status})`);
    const filter = sql`project_id = ${projectId} and state in ('EXPORT_READY', 'APPROVED', 'EXPORTED')${opts.recordIds?.length ? sql` and id in (${sql.join(opts.recordIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}`;
    const ids = (await rows<{ id: string }>(this.db, sql`select id from data_records where ${filter} order by id`)).map((r) => r.id);
    const stats = { promoted: 0, contactsCreated: 0, contactsUpdated: 0, leadsCreated: 0, leadsExisting: 0, notReady: 0, blocked: 0 };
    await ctx.progress(0, ids.length);
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      // Final eligibility: fresh screening in the target campaign's scope.
      const scope = camp ? { clientId: project.clientId ?? camp.clientId, campaignId: camp.id } : undefined;
      await this.db.transaction((tx) => this.screening.screenRecords(tx, projectId, chunk, 'pre_allocation', ctx.job.requestedBy, ctx.job.id, scope));
      const recs = await this.db.select().from(dataRecords).where(inArray(dataRecords.id, chunk));
      await this.db.transaction(async (tx) => {
        for (const r of recs) {
          const rd = readiness(r, rules);
          if (r.screeningStatus !== 'clear') {
            stats.blocked++;
            continue;
          }
          if (!rd.ready || !r.emailNorm) {
            stats.notReady++;
            continue;
          }
          const v = r.current as Record<string, string | null>;
          let accountId: string | null = null;
          if (r.companyDomain) {
            const [acc] = await tx.insert(accounts).values({ id: uuidv7(), tenantId: r.tenantId, name: v.company_name || r.companyDomain, domain: r.companyDomain, industry: v.industry || null, employeeSize: v.employee_size || null, revenueRange: v.revenue_range || null, country: null, phone: v.company_phone || null, linkedinUrl: v.company_linkedin_url || null })
              .onConflictDoUpdate({ target: [accounts.tenantId, accounts.domain], set: { name: sql`coalesce(nullif(${accounts.name}, ${accounts.domain}), excluded.name)`, industry: sql`coalesce(${accounts.industry}, excluded.industry)`, employeeSize: sql`coalesce(${accounts.employeeSize}, excluded.employee_size)`, revenueRange: sql`coalesce(${accounts.revenueRange}, excluded.revenue_range)`, phone: sql`coalesce(${accounts.phone}, excluded.phone)`, linkedinUrl: sql`coalesce(${accounts.linkedinUrl}, excluded.linkedin_url)` } })
              .returning({ id: accounts.id });
            accountId = acc.id;
          }
          const values = {
            firstName: v.first_name || null, lastName: v.last_name || null, jobTitle: v.job_title || null, jobFunction: v.job_function || null, seniority: v.seniority || null, department: v.department || null,
            directPhone: v.direct_phone || null, mobilePhone: v.mobile_phone || null, companyAddress: v.company_address || null, city: v.city || null, state: v.state || null, postalCode: v.postal_code || null,
            country: v.country || null, timezone: v.timezone || null, linkedinUrl: v.linkedin_url || null,
          };
          const before = (await tx.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.tenantId, r.tenantId), eq(contacts.email, r.emailNorm))))[0];
          const fillEmpty = Object.fromEntries(Object.keys(values).map((k) => {
            const col = k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
            return [k, sql.raw(`coalesce(contacts.${col}, excluded.${col})`)];
          }));
          const [contact] = await tx.insert(contacts).values({ id: uuidv7(), tenantId: r.tenantId, accountId, email: r.emailNorm, emailHash: createHash('sha256').update(r.emailNorm).digest('hex'), source: 'quore_database', extra: { data_project: project.code }, lastVerifiedAt: new Date(), ...values })
            .onConflictDoUpdate({ target: [contacts.tenantId, contacts.email], set: { ...fillEmpty, accountId: sql`coalesce(contacts.account_id, excluded.account_id)`, lastVerifiedAt: sql`now()`, updatedAt: sql`now()` } })
            .returning();
          before ? stats.contactsUpdated++ : stats.contactsCreated++;
          if (contact.isDnc) {
            stats.blocked++;
            continue;
          }
          let leadId: string | null = null;
          if (camp) {
            const newId = uuidv7();
            const ins = await tx.insert(leads).values({ id: newId, tenantId: r.tenantId, code: randomCode('LD'), campaignId: camp.id, contactId: contact.id, accountId: accountId ?? contact.accountId, specVersionId: camp.activeSpecVersionId, source: 'quore_database', customData: { data_project: project.code, data_record: r.id } })
              .onConflictDoNothing({ target: [leads.campaignId, leads.contactId] }).returning({ id: leads.id });
            if (ins.length) {
              leadId = newId;
              stats.leadsCreated++;
              await leadEvent(tx, { tenantId: r.tenantId, leadId: newId, campaignId: camp.id, type: 'imported', actorId: ctx.job.requestedBy, to: { stage: 'sourced', status: 'pending' }, payload: { dataProjectId: projectId, dataRecordId: r.id, qualityScore: r.qualityScore } });
            } else stats.leadsExisting++;
          }
          await tx.update(dataRecords).set({ state: 'PROMOTED', contactId: contact.id, accountId, leadId, updatedAt: new Date() }).where(eq(dataRecords.id, r.id));
          stats.promoted++;
        }
      });
      await ctx.progress(Math.min(i + chunk.length, ids.length), ids.length, chunk[chunk.length - 1]);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    await audit(this.db, { tenantId: project.tenantId, actorId: ctx.job.requestedBy, action: 'data.promote', entityType: 'data_project', entityId: projectId, summary: `${stats.promoted} records promoted${camp ? ` into ${camp.code}` : ' into contacts'}`, after: stats });
    return stats;
  }
}
