import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Injectable, Logger, Module, OnModuleInit, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CLOSE_REASONS, LEAD_STAGES, LeadStage, leadImportOptionsSchema, listQuerySchema, StageStatus, SYSTEM_FIELDS } from '@leadsmatics/contracts';
import {
  accounts,
  callAttempts,
  campaignQuestions,
  campaigns,
  campaignSpecVersions,
  contacts,
  Database,
  importJobs,
  leads,
  leadVersions,
  qaReviews,
  suppressions,
  users,
  validationResults,
} from '@leadsmatics/db';
import { basicVerification, canMove, emailDomain, matchHeader, nextStage, normalizeDomain, normalizeEmail } from '@leadsmatics/rules';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import path from 'node:path';
import Papa from 'papaparse';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { loadCampaign } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, offset, paginate, ZodPipe } from '../common/http';
import { flattenLead } from '../common/lead-record';
import { leadScopeSql, maskEmail, maskPhone } from '../common/scope';
import { audit, campaignEvent, JobsService, leadEvent, randomCode, serverless, StorageService } from '../common/services';
import { uploadOptions } from './documents';
import { ScreeningService } from './data-intelligence/screening';
import { displayHint, matchKey } from './data-intelligence/shared';

const ALIASES = Object.fromEntries(SYSTEM_FIELDS.map((f) => [f.key, f.aliases ?? []]));
export const hashEmail = (e: string) => createHash('sha256').update(e.trim().toLowerCase()).digest('hex');

/** Parses CSV or XLSX into header + row objects without loading anything beyond the file itself. */
export async function parseTable(buf: Buffer, fileName: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return { headers: [], rows: [] };
    const headers: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => (headers[col - 1] = String(cell.text ?? '').trim()));
    const out: Record<string, string>[] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const o: Record<string, string> = {};
      headers.forEach((h, i) => (o[h] = String(row.getCell(i + 1).text ?? '').trim()));
      if (Object.values(o).some(Boolean)) out.push(o);
    });
    return { headers, rows: out };
  }
  const text = buf.toString('utf8').replace(/^﻿/, '');
  const r = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
  return { headers: r.meta.fields ?? [], rows: r.data };
}

export function autoMapping(headers: string[], provided?: Record<string, string>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers) {
    const key = provided?.[h] ?? matchHeader(h, ALIASES);
    if (key) map[h] = key;
  }
  return map;
}

/* ---------------- Import processing (runs in the worker, or inline without Redis) ---------------- */

@Injectable()
export class ImportService implements OnModuleInit {
  private log = new Logger('Import');
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
    private jobs: JobsService,
    private screening: ScreeningService,
  ) {}

  onModuleInit() {
    this.jobs.register('imports', {
      claim: async () => {
        const r = await rows<{ id: string }>(
          this.db,
          sql`update import_jobs set status = 'processing' where id = (select id from import_jobs where status = 'queued' order by created_at limit 1 for update skip locked) returning id`,
        );
        return r[0]?.id ?? null;
      },
      run: (id) => this.process(id),
    });
  }

  async process(importJobId: string) {
    const job = (await this.db.select().from(importJobs).where(eq(importJobs.id, importJobId)))[0];
    if (!job || job.status === 'completed') return;
    await this.db.update(importJobs).set({ status: 'processing' }).where(eq(importJobs.id, job.id));
    const camp = (await this.db.select().from(campaigns).where(eq(campaigns.id, job.campaignId)))[0];
    const errors: Array<{ row: number; message: string }> = [];
    let created = 0;
    let duplicates = 0;
    try {
      const { rows: data } = await parseTable(await this.storage.get(job.fileKey), job.fileName);
      const mapping = job.mapping as Record<string, string>;
      await this.db.update(importJobs).set({ totalRows: data.length }).where(eq(importJobs.id, job.id));

      const CHUNK = 500;
      for (let start = 0; start < data.length; start += CHUNK) {
        const chunk = data.slice(start, start + CHUNK);
        // Suppression and DNC vaults are checked per chunk (emails, phones, domains; global/client/campaign scope).
        const recsOf = chunk.map((row) => {
          const rec: Record<string, string> = {};
          for (const [h, key] of Object.entries(mapping)) if (row[h] !== undefined) rec[key] = String(row[h]).trim();
          return rec;
        });
        const vals = recsOf.map((rec) => {
          const v = this.screening.contactValues({ email: normalizeEmail(rec.business_email), directPhone: rec.direct_phone || null, mobilePhone: rec.mobile_phone || null, country: rec.country || null });
          const site = normalizeDomain(rec.company_website);
          return { ...v, domains: site ? [...v.domains, site] : v.domains };
        });
        const tags = await this.screening.matchTags(this.db, job.tenantId, { emails: vals.flatMap((v) => v.emails), phones: vals.flatMap((v) => v.phones), domains: vals.flatMap((v) => v.domains) }, { clientId: camp.clientId, campaignId: camp.id });
        await this.db.transaction(async (tx) => {
          for (let i = 0; i < chunk.length; i++) {
            const rowNo = start + i + 2;
            const rec = recsOf[i];
            const email = normalizeEmail(rec.business_email);
            if (!email) {
              errors.push({ row: rowNo, message: 'Missing or invalid email' });
              continue;
            }
            const domain = normalizeDomain(rec.company_website) ?? emailDomain(email);
            const h = hashEmail(email);
            const v = vals[i];
            const hits = [...v.emails.map((e) => `email:${e}`), ...v.phones.map((p) => `phone:${p}`), ...v.domains.map((d) => `domain:${d}`), ...(domain ? [`domain:${domain}`] : [])].flatMap((t) => tags.get(t) ?? []);
            if (hits.some((m) => m.vault === 'dnc')) {
              errors.push({ row: rowNo, message: `${email} is on a do-not-contact list` });
              continue;
            }
            if (hits.length) {
              errors.push({ row: rowNo, message: `${email} is on a suppression list` });
              continue;
            }
            const r = await this.upsertLead(tx, job, camp, rec, email, domain, h);
            if (r === 'duplicate') duplicates++;
            else if (r === 'dnc') errors.push({ row: rowNo, message: `${email} is marked do-not-contact` });
            else created++;
          }
        });
        await this.db.update(importJobs).set({ createdCount: created, duplicateCount: duplicates, errorCount: errors.length }).where(eq(importJobs.id, job.id));
      }
      await this.db.update(importJobs).set({ status: 'completed', createdCount: created, duplicateCount: duplicates, errorCount: errors.length, errors: errors.slice(0, 1000), finishedAt: new Date() }).where(eq(importJobs.id, job.id));
      await campaignEvent(this.db, { tenantId: job.tenantId, campaignId: camp.id, actorId: job.createdBy, type: 'leads_imported', note: `${created} new, ${duplicates} duplicates, ${errors.length} rejected from ${job.fileName}` });
    } catch (e) {
      this.log.error(e);
      await this.db.update(importJobs).set({ status: 'failed', errors: [{ row: 0, message: String((e as Error).message ?? e) }], finishedAt: new Date() }).where(eq(importJobs.id, job.id));
    }
  }

  private async upsertLead(tx: Executor, job: typeof importJobs.$inferSelect, camp: typeof campaigns.$inferSelect, rec: Record<string, string>, email: string, domain: string | null, h: string): Promise<'created' | 'duplicate' | 'dnc'> {
    let accountId: string | null = null;
    if (domain) {
      const [acc] = await tx
        .insert(accounts)
        .values({ id: uuidv7(), tenantId: job.tenantId, name: rec.company_name || domain, domain, industry: rec.industry || null, employeeSize: rec.employee_size || null, revenueRange: rec.revenue_range || null, country: rec.country || null, phone: rec.company_phone || null, linkedinUrl: rec.company_linkedin_url || null })
        .onConflictDoUpdate({ target: [accounts.tenantId, accounts.domain], set: { name: sql`coalesce(nullif(${accounts.name}, ${accounts.domain}), excluded.name)`, industry: sql`coalesce(${accounts.industry}, excluded.industry)`, employeeSize: sql`coalesce(${accounts.employeeSize}, excluded.employee_size)` } })
        .returning({ id: accounts.id });
      accountId = acc.id;
    }
    const contactValues = {
      firstName: rec.first_name || null, lastName: rec.last_name || null, jobTitle: rec.job_title || null, jobFunction: rec.job_function || null, seniority: rec.seniority || null,
      department: rec.department || null, directPhone: rec.direct_phone || null, mobilePhone: rec.mobile_phone || null, companyAddress: rec.company_address || null, city: rec.city || null,
      state: rec.state || null, postalCode: rec.postal_code || null, country: rec.country || null, linkedinUrl: rec.linkedin_url || null,
    };
    const [contact] = await tx
      .insert(contacts)
      .values({ id: uuidv7(), tenantId: job.tenantId, accountId, email, emailHash: h, source: job.source, extra: rec.company_name ? { company_name: rec.company_name } : {}, ...contactValues })
      .onConflictDoUpdate({
        target: [contacts.tenantId, contacts.email],
        // Newer file values update the contact; blank cells never erase existing values.
        set: Object.fromEntries(Object.entries(contactValues).map(([k]) => [k, sql.raw(`coalesce(excluded.${k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase())}, contacts.${k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase())})`)])),
      })
      .returning();
    if (contact.isDnc) return 'dnc';
    const custom: Record<string, string> = {};
    for (const k of ['lead_capture_date', 'asset_name', 'consent_text', 'verification_url']) if (rec[k]) custom[k] = rec[k];
    const leadId = uuidv7();
    const ins = await tx
      .insert(leads)
      .values({ id: leadId, tenantId: job.tenantId, code: randomCode('LD'), campaignId: camp.id, contactId: contact.id, accountId: accountId ?? contact.accountId, specVersionId: camp.activeSpecVersionId, source: job.source, customData: custom })
      .onConflictDoNothing({ target: [leads.campaignId, leads.contactId] })
      .returning({ id: leads.id });
    if (!ins.length) return 'duplicate';
    await leadEvent(tx, { tenantId: job.tenantId, leadId, campaignId: camp.id, type: 'imported', actorId: job.createdBy, to: { stage: 'sourced', status: 'pending' }, payload: { importJobId: job.id } });
    return 'created';
  }
}

/* ---------------- Controllers ---------------- */

const leadListSchema = listQuerySchema.extend({
  campaignId: z.string().uuid().optional(),
  stage: z.string().optional(),
  status: z.string().optional(),
  assignedTo: z.string().optional(),
});

@Controller()
export class LeadsController {
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
    private jobs: JobsService,
    private screening: ScreeningService,
  ) {}

  @Get('leads')
  @RequirePermissions('leads.view')
  async list(@CurrentUser() me: RequestUser, @Query(new ZodPipe(leadListSchema)) q: z.infer<typeof leadListSchema>) {
    const conds = [leadScopeSql(me)];
    if (q.campaignId) conds.push(sql`l.campaign_id = ${q.campaignId}`);
    if (q.stage) conds.push(sql`l.stage in (${sql.join(q.stage.split(',').map((s) => sql`${s}`), sql`, `)})`);
    if (q.status) conds.push(sql`l.stage_status = ${q.status}`);
    if (q.assignedTo === 'me') conds.push(sql`l.assigned_user_id = ${me.id}`);
    else if (q.assignedTo === 'none') conds.push(sql`l.assigned_user_id is null`);
    else if (q.assignedTo) conds.push(sql`l.assigned_user_id = ${q.assignedTo}`);
    if (q.q) conds.push(sql`(l.code ilike ${'%' + q.q + '%'} or ct.email ilike ${'%' + q.q + '%'} or ct.last_name ilike ${'%' + q.q + '%'} or a.name ilike ${'%' + q.q + '%'})`);
    const where = sql.join(conds, sql` and `);
    const from = sql`from leads l join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id join campaigns c on c.id = l.campaign_id left join users u on u.id = l.assigned_user_id`;
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total ${from} where ${where}`);
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select l.id, l.code, l.stage, l.stage_status, l.close_reason, l.attempts, l.last_disposition, l.updated_at, l.created_at, l.source, l.client_decision,
            ct.first_name, ct.last_name, ct.email, ct.job_title, ct.country, a.name company, c.id campaign_id, c.code campaign_code, c.name campaign_name, u.full_name assignee
          ${from} where ${where} order by l.updated_at desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`,
    );
    return paginate(
      list.map((r) => ({
        id: r.id, code: r.code, stage: r.stage, stageStatus: r.stage_status, closeReason: r.close_reason, attempts: r.attempts, lastDisposition: r.last_disposition,
        updatedAt: r.updated_at, createdAt: r.created_at, source: r.source, clientDecision: r.client_decision,
        name: [r.first_name, r.last_name].filter(Boolean).join(' '), email: maskEmail(me, r.email as string), jobTitle: r.job_title, country: r.country, company: r.company,
        campaignId: r.campaign_id, campaignCode: r.campaign_code, campaignName: r.campaign_name, assignee: r.assignee,
      })),
      total, q.page, q.pageSize,
    );
  }

  @Get('leads/stage-counts')
  @RequirePermissions('leads.view')
  async stageCounts(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    const cond = campaignId ? sql` and l.campaign_id = ${campaignId}` : sql``;
    const list = await rows<{ stage: string; n: number }>(this.db, sql`select l.stage, count(*)::int n from leads l where ${leadScopeSql(me)}${cond} group by l.stage`);
    return Object.fromEntries(LEAD_STAGES.map((s) => [s, list.find((x) => x.stage === s)?.n ?? 0]));
  }

  @Get('leads/:id')
  @RequirePermissions('leads.view')
  async get(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const l = await loadLead(this.db, me, id);
    const c = (await this.db.select().from(contacts).where(eq(contacts.id, l.contactId)))[0];
    const a = l.accountId ? (await this.db.select().from(accounts).where(eq(accounts.id, l.accountId)))[0] : null;
    const camp = (await this.db.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
    const versions = await this.db.select({ versionNo: leadVersions.versionNo, data: leadVersions.data, answers: leadVersions.answers, reason: leadVersions.reason, createdAt: leadVersions.createdAt, createdBy: users.fullName }).from(leadVersions).leftJoin(users, eq(users.id, leadVersions.createdBy)).where(eq(leadVersions.leadId, id)).orderBy(desc(leadVersions.versionNo));
    const events = await rows(this.db, sql`select e.id, e.event_type "type", e.from_stage "fromStage", e.to_stage "toStage", e.from_status "fromStatus", e.to_status "toStatus", e.payload, e.occurred_at "occurredAt", u.full_name actor from lead_events e left join users u on u.id = e.actor_id where e.lead_id = ${id} order by e.occurred_at desc limit 200`);
    const calls = await this.db.select({ id: callAttempts.id, disposition: callAttempts.disposition, notes: callAttempts.notes, durationSeconds: callAttempts.durationSeconds, followUpAt: callAttempts.followUpAt, recordingRef: callAttempts.recordingRef, answers: callAttempts.answers, createdAt: callAttempts.createdAt, agent: users.fullName }).from(callAttempts).leftJoin(users, eq(users.id, callAttempts.agentId)).where(eq(callAttempts.leadId, id)).orderBy(desc(callAttempts.createdAt));
    const qa = await this.db.select({ id: qaReviews.id, decision: qaReviews.decision, checklist: qaReviews.checklist, comment: qaReviews.comment, leadVersionNo: qaReviews.leadVersionNo, createdAt: qaReviews.createdAt, reviewer: users.fullName }).from(qaReviews).leftJoin(users, eq(users.id, qaReviews.reviewerId)).where(eq(qaReviews.leadId, id)).orderBy(desc(qaReviews.createdAt));
    const vals = await this.db.select({ id: validationResults.id, decision: validationResults.decision, checks: validationResults.checks, comment: validationResults.comment, createdAt: validationResults.createdAt, validator: users.fullName }).from(validationResults).leftJoin(users, eq(users.id, validationResults.validatorId)).where(eq(validationResults.leadId, id)).orderBy(desc(validationResults.createdAt));
    const questions = await this.db.select().from(campaignQuestions).where(and(eq(campaignQuestions.campaignId, l.campaignId), eq(campaignQuestions.isActive, true))).orderBy(asc(campaignQuestions.touchpointNumber), asc(campaignQuestions.displayOrder));
    const spec = l.specVersionId ? (await this.db.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, l.specVersionId)))[0] : null;
    const assignee = l.assignedUserId ? (await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, l.assignedUserId)))[0] : null;
    const record = flattenLead(l, c, a, camp);
    if (!can(me, 'leads.pii')) {
      record.business_email = maskEmail(me, record.business_email as string);
      record.direct_phone = maskPhone(me, record.direct_phone as string);
      record.mobile_phone = maskPhone(me, record.mobile_phone as string);
    }
    return {
      id: l.id, code: l.code, stage: l.stage, stageStatus: l.stageStatus, closeReason: l.closeReason, attempts: l.attempts, lastDisposition: l.lastDisposition,
      nextFollowUpAt: l.nextFollowUpAt, deliveredAt: l.deliveredAt, clientDecision: l.clientDecision, clientReasonCode: l.clientReasonCode, source: l.source,
      qualificationScore: l.qualificationScore === null ? null : num(l.qualificationScore), currentVersionNo: l.currentVersionNo, submittedBy: l.submittedBy,
      assignedUserId: l.assignedUserId, assignee: assignee?.fullName ?? null, createdAt: l.createdAt, updatedAt: l.updatedAt,
      record, contactIsDnc: c.isDnc, contactTimezone: c.timezone,
      campaign: { id: camp.id, code: camp.code, name: camp.name, status: camp.status, type: camp.type, workflow: camp.workflow, targeting: camp.targeting },
      spec: spec ? { versionNo: spec.versionNo, qualification: spec.qualification, validation: spec.validation, leadFields: spec.leadFields } : null,
      versions, events, calls, qaReviews: qa, validations: vals,
      questions: questions.map((qq) => ({ ...qq, weight: num(qq.weight) })),
    };
  }

  /** Manual moves for the early stages, and closing a lead with a reason. QA, validation and delivery have their own endpoints. */
  @Post('leads/:id/transition')
  @HttpCode(200)
  @RequirePermissions('leads.view')
  async transition(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ to: z.enum(LEAD_STAGES), reason: z.enum(CLOSE_REASONS).optional(), note: z.string().max(500).optional() }))) body: { to: LeadStage; reason?: string; note?: string }) {
    if (!can(me, 'leads.import') && !can(me, 'allocation.manage') && !can(me, 'leads.work')) throw new ForbiddenException('You cannot move leads');
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      const early: LeadStage[] = ['sourced', 'enriched', 'verified', 'assigned'];
      if (body.to === 'closed' && !body.reason) throw new AppError('REASON_REQUIRED', 'Choose a close reason');
      if (body.to !== 'closed' && !early.includes(l.stage as LeadStage)) throw new AppError('USE_WORKFLOW', 'Use the QA, validation or delivery screens to move this lead');
      if (!canMove(camp.workflow as LeadStage[], { stage: l.stage as LeadStage, status: l.stageStatus as StageStatus }, body.to)) {
        throw new AppError('INVALID_MOVE', `A lead cannot move from ${l.stage} to ${body.to}`);
      }
      const to = { stage: body.to, status: body.to === 'closed' ? 'failed' : 'pending' };
      await tx.update(leads).set({ stage: to.stage, stageStatus: to.status, closeReason: body.to === 'closed' ? body.reason : null, version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, id));
      await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: 'stage_changed', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to, payload: { reason: body.reason, note: body.note } });
      return to;
    });
  }

  /* ---------------- Imports ---------------- */

  @Post('campaigns/:id/imports')
  @RequirePermissions('leads.import')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  async import(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @Body() raw: Record<string, string>) {
    const opts = leadImportOptionsSchema.parse({ source: raw.source || undefined, mapping: raw.mapping ? JSON.parse(raw.mapping) : undefined });
    if (!file) throw new AppError('NO_FILE', 'Attach a CSV or XLSX file');
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.csv', '.xlsx'].includes(ext)) throw new AppError('FILE_TYPE', 'Upload a .csv or .xlsx file');
    const camp = await loadCampaign(this.db, me, id);
    if (['reconciled', 'archived', 'cancelled'].includes(camp.status)) throw new AppError('CAMPAIGN_CLOSED', 'This campaign no longer accepts leads');
    const { headers, rows: data } = await parseTable(file.buffer, file.originalname);
    const mapping = autoMapping(headers, opts.mapping);
    if (!Object.values(mapping).includes('business_email')) throw new AppError('NO_EMAIL_COLUMN', 'No column maps to Business Email. Rename the header or send a mapping.', 422, { headers, mapping });
    const key = this.storage.newKey(me, 'imports', ext.slice(1));
    await this.storage.put(key, file.buffer, file.mimetype);
    const jobId = uuidv7();
    await this.db.insert(importJobs).values({ id: jobId, tenantId: me.tenantId, campaignId: id, fileName: file.originalname.slice(0, 200), fileKey: key, source: opts.source, mapping, totalRows: data.length, createdBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'leads.import', entityType: 'campaign', entityId: id, summary: `${file.originalname}: ${data.length} rows queued for ${camp.code}` });
    await this.jobs.enqueue('imports');
    return { id: jobId, totalRows: data.length, mapping, unmappedHeaders: headers.filter((h) => !mapping[h]) };
  }

  @Post('imports/preview')
  @RequirePermissions('leads.import')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  async preview(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new AppError('NO_FILE', 'Attach a file');
    const { headers, rows: data } = await parseTable(file.buffer, file.originalname);
    return { headers, mapping: autoMapping(headers), sample: data.slice(0, 5), totalRows: data.length, fields: SYSTEM_FIELDS.map((f) => ({ key: f.key, label: f.label })) };
  }

  @Get('imports')
  @RequirePermissions('leads.import')
  async imports(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    const conds = [eq(importJobs.tenantId, me.tenantId)];
    if (campaignId) conds.push(eq(importJobs.campaignId, campaignId));
    return this.db
      .select({ id: importJobs.id, fileName: importJobs.fileName, status: importJobs.status, totalRows: importJobs.totalRows, createdCount: importJobs.createdCount, duplicateCount: importJobs.duplicateCount, errorCount: importJobs.errorCount, createdAt: importJobs.createdAt, finishedAt: importJobs.finishedAt, campaignId: importJobs.campaignId, campaignCode: campaigns.code, by: users.fullName })
      .from(importJobs)
      .innerJoin(campaigns, eq(campaigns.id, importJobs.campaignId))
      .leftJoin(users, eq(users.id, importJobs.createdBy))
      .where(and(...conds))
      .orderBy(desc(importJobs.createdAt))
      .limit(100);
  }

  @Get('imports/:id')
  @RequirePermissions('leads.import')
  async importJob(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = (await this.db.select().from(importJobs).where(and(eq(importJobs.id, id), eq(importJobs.tenantId, me.tenantId))))[0];
    if (!j) throw notFound('Import');
    if (serverless && j.status === 'queued') await this.jobs.enqueue('imports');
    return j;
  }

  /* ---------------- Verification ---------------- */

  /** Runs the built-in checks on sourced/enriched leads. External email/phone providers plug in here. */
  @Post('campaigns/:id/leads/verify')
  @HttpCode(200)
  @RequirePermissions('leads.import')
  async verify(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const camp = await loadCampaign(this.db, me, id);
    const spec = camp.activeSpecVersionId ? (await this.db.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, camp.activeSpecVersionId)))[0] : null;
    const businessEmail = ((spec?.validation as Record<string, boolean>) ?? {}).businessEmail ?? true;
    const geo = ((spec?.validation as Record<string, boolean>) ?? {}).geographyValidation ?? true;
    const targetCountries = geo ? (((camp.targeting as Record<string, string[]>) ?? {}).countries ?? []) : [];
    const workflow = camp.workflow as LeadStage[];
    const verifiedStage: LeadStage = workflow.includes('verified') ? 'verified' : (nextStage(workflow, 'enriched') ?? 'engaged');
    const pending = await this.db
      .select({ l: leads, c: contacts, a: accounts })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .leftJoin(accounts, eq(accounts.id, leads.accountId))
      .where(and(eq(leads.campaignId, id), inArray(leads.stage, ['sourced', 'enriched']), eq(leads.stageStatus, 'pending')))
      .limit(20000);
    let passed = 0;
    let failed = 0;
    for (let i = 0; i < pending.length; i += 500) {
      await this.db.transaction(async (tx) => {
        for (const r of pending.slice(i, i + 500)) {
          const res = basicVerification({ email: r.c.email, firstName: r.c.firstName, lastName: r.c.lastName, company: r.a?.name ?? null, country: r.c.country }, { businessEmail, targetCountries });
          const to = res.passed ? { stage: verifiedStage, status: 'pending' } : { stage: 'closed', status: 'failed' };
          await tx.update(leads).set({ stage: to.stage, stageStatus: to.status, closeReason: res.passed ? null : 'failed_verification', updatedAt: new Date() }).where(eq(leads.id, r.l.id));
          if (res.passed) await tx.update(contacts).set({ lastVerifiedAt: new Date() }).where(eq(contacts.id, r.c.id));
          await leadEvent(tx, { tenantId: me.tenantId, leadId: r.l.id, campaignId: id, type: 'verified', actorId: me.id, from: { stage: r.l.stage, status: r.l.stageStatus }, to, payload: { reasons: res.reasons } });
          res.passed ? passed++ : failed++;
        }
      });
    }
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'leads_verified', note: `${passed} passed, ${failed} failed` });
    return { checked: pending.length, passed, failed };
  }

  /* ---------------- Suppression vault ---------------- */

  @Get('suppressions')
  @RequirePermissions('leads.import')
  async listSuppressions(@CurrentUser() me: RequestUser, @Query('clientId') clientId?: string, @Query('campaignId') campaignId?: string, @Query('status') status?: string) {
    const cond = sql`${clientId ? sql` and s.client_id = ${clientId}` : sql``}${campaignId ? sql` and s.campaign_id = ${campaignId}` : sql``} and s.status = ${status === 'inactive' ? 'inactive' : 'active'}`;
    const list = await rows(this.db, sql`select s.id, s.kind, case when s.kind = 'domain' then s.value else coalesce(s.display_hint, '(hashed ' || s.kind || ')') end as value, s.reason, s.source, s.jurisdiction, s.status,
      s.created_at "createdAt", cl.name client, c.code campaign, u.full_name "createdBy", s.deactivated_at "deactivatedAt", s.deactivation_reason "deactivationReason"
      from suppressions s left join clients cl on cl.id = s.client_id left join campaigns c on c.id = s.campaign_id left join users u on u.id = s.created_by where s.tenant_id = ${me.tenantId}${cond} order by s.created_at desc limit 1000`);
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from suppressions s where s.tenant_id = ${me.tenantId}${cond}`);
    return { items: list, total: n };
  }

  @Post('suppressions')
  @RequirePermissions('leads.import')
  async addSuppression(@CurrentUser() me: RequestUser, @Body(new ZodPipe(z.object({ value: z.string().trim().min(3), clientId: z.string().uuid().optional().nullable(), campaignId: z.string().uuid().optional().nullable(), country: z.string().max(60).optional().nullable(), reason: z.string().max(200).optional(), source: z.string().max(60).optional(), jurisdiction: z.string().max(60).optional().nullable() }))) body: { value: string; clientId?: string | null; campaignId?: string | null; country?: string | null; reason?: string; source?: string; jurisdiction?: string | null }) {
    const entries = this.suppressionEntries([body.value], body.country ?? null);
    if (!entries.length) throw new AppError('INVALID', 'Enter an email address, a domain, or a phone number in international format (+…)');
    const scope = await this.suppressionScope(me, body.clientId ?? null, body.campaignId ?? null);
    await this.saveSuppressions(me, entries, scope, body.reason, body.source, body.jurisdiction);
    return { added: entries.length };
  }

  @Post('suppressions/import')
  @RequirePermissions('leads.import')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  async importSuppressions(@CurrentUser() me: RequestUser, @UploadedFile() file: Express.Multer.File, @Body() raw: Record<string, string>) {
    if (!file) throw new AppError('NO_FILE', 'Attach a CSV or XLSX file');
    const { rows: data } = await parseTable(file.buffer, file.originalname);
    const values = data.flatMap((r) => Object.values(r));
    const entries = this.suppressionEntries(values, raw.country || null);
    const scope = await this.suppressionScope(me, raw.clientId || null, raw.campaignId || null);
    await this.saveSuppressions(me, entries, scope, raw.reason || file.originalname, raw.source || 'client_list', raw.jurisdiction || null);
    // Leads already in flight for affected contacts are closed so nothing suppressed can be delivered.
    const affected = await rows<{ id: string; contact_id: string; client_id: string; campaign_id: string }>(this.db, sql`select l.id, l.contact_id, c.client_id, l.campaign_id from leads l join campaigns c on c.id = l.campaign_id
      where l.tenant_id = ${me.tenantId} and l.stage not in ('closed','client_review')${scope.campaignId ? sql` and l.campaign_id = ${scope.campaignId}` : scope.clientId ? sql` and c.client_id = ${scope.clientId}` : sql``} limit 200000`);
    const byCampaign = new Map<string, typeof affected>();
    for (const a of affected) byCampaign.set(a.campaign_id, [...(byCampaign.get(a.campaign_id) ?? []), a]);
    const toClose: string[] = [];
    for (const [cid, group] of byCampaign) {
      for (let i = 0; i < group.length; i += 2000) {
        const part = group.slice(i, i + 2000);
        const res = await this.screening.screenLeadContacts(this.db, { tenantId: me.tenantId, scope: { clientId: part[0].client_id, campaignId: cid }, items: part.map((p) => ({ contactId: p.contact_id, leadId: p.id })), stage: 'manual', actorId: me.id, record: false });
        for (const p of part) if (res.get(p.contact_id)?.result === 'suppressed') toClose.push(p.id);
      }
    }
    for (let i = 0; i < toClose.length; i += 1000) await this.db.update(leads).set({ stage: 'closed', stageStatus: 'failed', closeReason: 'suppressed', updatedAt: new Date() }).where(inArray(leads.id, toClose.slice(i, i + 1000)));
    return { added: entries.length, leadsClosed: toClose.length };
  }

  /** Entries are never deleted: removal deactivates the entry and keeps who, when and why. */
  @Delete('suppressions/:id')
  @RequirePermissions('leads.import', 'admin.settings.manage')
  async removeSuppression(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('reason') reason?: string) {
    const r = await this.db.update(suppressions).set({ status: 'inactive', deactivatedBy: me.id, deactivatedAt: new Date(), deactivationReason: (reason ?? 'Removed from suppression list').slice(0, 500) })
      .where(and(eq(suppressions.id, id), eq(suppressions.tenantId, me.tenantId), eq(suppressions.status, 'active'))).returning({ id: suppressions.id });
    if (!r.length) throw notFound('Active suppression entry');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'suppression.remove', entityType: 'suppression', entityId: id, summary: reason ?? 'deactivated' });
    return { ok: true };
  }

  private async suppressionScope(me: RequestUser, clientId: string | null, campaignId: string | null) {
    if (campaignId) {
      const c = await rows<{ client_id: string }>(this.db, sql`select client_id from campaigns where id = ${campaignId} and tenant_id = ${me.tenantId}`);
      if (!c.length) throw notFound('Campaign');
      return { clientId: null, campaignId };
    }
    if (clientId && !(await rows(this.db, sql`select 1 from clients where id = ${clientId} and tenant_id = ${me.tenantId}`)).length) throw notFound('Client');
    return { clientId, campaignId: null };
  }

  private suppressionEntries(values: string[], country: string | null) {
    const out: Array<{ kind: 'email' | 'domain' | 'phone'; value: string; matchKey: string | null; displayHint: string | null; email?: string }> = [];
    const seen = new Set<string>();
    for (const raw of values) {
      const v = String(raw ?? '').trim();
      if (!v) continue;
      const e = normalizeEmail(v);
      let entry: (typeof out)[number] | null = null;
      if (e) entry = { kind: 'email', value: hashEmail(e), matchKey: matchKey('email', e), displayHint: displayHint('email', e), email: e };
      else if (/^[+(]?[\d\s().-]{7,}$/.test(v)) {
        const p = this.phoneOf(v, country);
        if (p) entry = { kind: 'phone', value: displayHint('phone', p), matchKey: matchKey('phone', p), displayHint: displayHint('phone', p) };
      } else {
        const d = normalizeDomain(v);
        if (d) entry = { kind: 'domain', value: d, matchKey: null, displayHint: d };
      }
      if (entry && !seen.has(entry.kind + entry.value + entry.matchKey)) {
        seen.add(entry.kind + entry.value + entry.matchKey);
        out.push(entry);
      }
    }
    return out;
  }

  private phoneOf(v: string, country: string | null): string | null {
    const r = this.screening.contactValues({ email: null, directPhone: v, mobilePhone: null, country });
    return r.phones[0] ?? null;
  }

  private async saveSuppressions(me: RequestUser, entries: ReturnType<LeadsController['suppressionEntries']>, scope: { clientId: string | null; campaignId: string | null }, reason?: string, source?: string, jurisdiction?: string | null) {
    for (let i = 0; i < entries.length; i += 1000) {
      await this.db.insert(suppressions).values(entries.slice(i, i + 1000).map((e) => ({ id: uuidv7(), tenantId: me.tenantId, clientId: scope.clientId, campaignId: scope.campaignId, kind: e.kind, value: e.value, matchKey: e.matchKey, displayHint: e.displayHint, source: source ?? 'manual', jurisdiction: jurisdiction ?? null, reason: reason ?? null, createdBy: me.id })));
    }
    // Emails are stored only as hashes; contacts that match are flagged as DNC when global.
    if (!scope.clientId && !scope.campaignId) {
      const hashes = entries.filter((e) => e.kind === 'email').map((e) => e.value);
      for (let i = 0; i < hashes.length; i += 1000) await this.db.update(contacts).set({ isDnc: true }).where(and(eq(contacts.tenantId, me.tenantId), inArray(contacts.emailHash, hashes.slice(i, i + 1000))));
    }
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'suppression.add', entityType: 'suppression', summary: `${entries.length} entries (${scope.campaignId ? 'campaign' : scope.clientId ? 'client' : 'global'})` });
  }
}

/** Loads a lead the user may see (by scope), optionally locking it. */
export async function loadLead(ex: Executor, me: RequestUser, id: string, lock = false) {
  const visible = await rows<{ id: string }>(ex, sql`select l.id from leads l where l.id = ${id} and ${leadScopeSql(me)}${lock ? sql` for update` : sql``}`);
  if (!visible.length) {
    const exists = await rows(ex, sql`select 1 from leads where id = ${id} and tenant_id = ${me.tenantId}`);
    if (exists.length) throw new ForbiddenException('This lead is outside your access');
    throw notFound('Lead');
  }
  return (await (ex as Database).select().from(leads).where(eq(leads.id, id)))[0];
}

@Module({ controllers: [LeadsController], providers: [ImportService], exports: [ImportService] })
export class LeadsModule {}
