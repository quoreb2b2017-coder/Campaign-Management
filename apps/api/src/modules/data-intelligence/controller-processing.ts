import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  dncDeactivateSchema, dncEntrySchema, duplicateMergeSchema, duplicateResolveSchema, enrichmentDecisionSchema, enrichmentRunSchema, exportCreateSchema, manualEnrichmentSchema,
  promoteSchema, providerUpsertSchema, qcDecisionSchema, screeningRunSchema,
} from '@leadsmatics/contracts';
import { dataEnrichmentProviders, dataEnrichmentResults, dataExports, dataProjects, dataRecords, Database, dncEntries, dncImports } from '@leadsmatics/db';
import { checkEmail, checkPhone, ENRICHABLE_FIELDS, validateCandidate } from '@leadsmatics/rules';
import type { Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../../common/auth';
import { DB, num, rows } from '../../common/db';
import { AppError, notFound, offset, paginate, ZodPipe } from '../../common/http';
import { audit, StorageService } from '../../common/services';
import { diceUpload } from './controller-main';
import { assertNotProcessor, dataQcSeparation } from './shared';
import { DedupeService } from './dedupe';
import { EnrichmentService } from './enrichment';
import { detectFile, localStream, openTable } from './ingest';
import { DataJobService } from './jobs';
import { exceptionsOf, OutputService, readiness } from './outputs';
import { displayHint, encryptSecret, loadProject, maskValues, matchKey, projectScopeSql, rulesFor, signDownload, verifyDownload } from './shared';

@Controller('data-intelligence')
export class DataProcessingController {
  constructor(
    @Inject(DB) private db: Database,
    private jobs: DataJobService,
    private dedupe: DedupeService,
    private enrichment: EnrichmentService,
    private outputs: OutputService,
    private storage: StorageService,
  ) {}

  /* ---------------- Validation ---------------- */

  @Get('validation/:projectId')
  @RequirePermissions('data_intelligence.view')
  async validation(@CurrentUser() me: RequestUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    await loadProject(this.db, me, projectId);
    const email = await rows(this.db, sql`select coalesce(email_status, 'NOT_CHECKED') status, count(*)::int n from data_records where project_id = ${projectId} and state <> 'MERGED' group by 1 order by 2 desc`);
    const phone = await rows(this.db, sql`select coalesce(phone_status, 'NOT_CHECKED') status, count(*)::int n from data_records where project_id = ${projectId} and state <> 'MERGED' group by 1 order by 2 desc`);
    const issues = await rows(this.db, sql`select code, severity, field, count(*)::int n from data_issues where project_id = ${projectId} and status = 'open' group by 1, 2, 3 order by case severity when 'error' then 0 when 'warning' then 1 else 2 end, 4 desc`);
    const checks = await rows(this.db, sql`select c->>'field' field, c->>'check' "check", c->>'result' result, count(*)::int n from data_records r, jsonb_array_elements(r.checks) c where r.project_id = ${projectId} and r.state <> 'MERGED' group by 1, 2, 3 order by 1, 2, 3`);
    const [dns] = await rows<{ checked: number; unknown: number }>(this.db, sql`select count(distinct r.email_domain) filter (where c.domain is not null)::int checked, count(distinct r.email_domain) filter (where c.domain_exists is null and c.domain is not null)::int unknown from data_records r left join data_dns_cache c on c.domain = r.email_domain where r.project_id = ${projectId}`);
    return { email, phone, issues, checks, dns, limits: ['MX availability does not prove a mailbox exists', 'A valid numbering pattern does not prove a phone is active or belongs to the person'] };
  }

  @Get('validation/issues/list')
  @RequirePermissions('data_intelligence.view')
  async issues(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid(), code: z.string().optional(), severity: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }))) q: { projectId: string; code?: string; severity?: string; page: number; pageSize: number }) {
    await loadProject(this.db, me, q.projectId);
    const conds = [sql`i.project_id = ${q.projectId}`, sql`i.status = 'open'`];
    if (q.code) conds.push(sql`i.code = ${q.code}`);
    if (q.severity) conds.push(sql`i.severity = ${q.severity}`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_issues i where ${where}`);
    const list = await rows<Record<string, unknown>>(this.db, sql`select i.id, i.record_id "recordId", i.field, i.code, i.severity, i.message, i.suggestion, r.row_no "rowNo", r.current from data_issues i join data_records r on r.id = i.record_id where ${where} order by i.id limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list.map((l) => ({ ...l, current: maskValues(me, l.current as Record<string, unknown>), suggestion: can(me, 'leads.pii') ? l.suggestion : l.suggestion ? '(hidden)' : null })), total, q.page, q.pageSize);
  }

  /* ---------------- Deduplication ---------------- */

  @Post('deduplication/run')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.deduplication.manage')
  async runDedupe(@CurrentUser() me: RequestUser, @Body(new ZodPipe(z.object({ projectId: z.string().uuid() }))) b: { projectId: string }) {
    const p = await loadProject(this.db, me, b.projectId);
    const busy = await rows(this.db, sql`select 1 from data_jobs where project_id = ${p.id} and status in ('queued','running') and type <> 'export'`);
    if (busy.length) throw new AppError('JOB_RUNNING', 'Another job is running for this project', 409);
    return this.jobs.create({ tenantId: me.tenantId, projectId: p.id, type: 'deduplicate', requestedBy: me.id, idempotencyKey: `deduplicate:${p.id}:${Date.now()}` });
  }

  @Get('duplicates')
  @RequirePermissions('data_intelligence.view')
  async duplicates(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid(), status: z.string().default('open'), band: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }))) q: { projectId: string; status: string; band?: string; page: number; pageSize: number }) {
    await loadProject(this.db, me, q.projectId);
    const conds = [sql`g.project_id = ${q.projectId}`];
    if (q.status !== 'all') conds.push(sql`g.status = ${q.status}`);
    if (q.band) conds.push(sql`g.band = ${q.band}`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_duplicate_groups g where ${where}`);
    const groups = await rows<Record<string, unknown> & { id: string }>(this.db, sql`select g.id, g.level, g.band, g.confidence, g.status, g.resolution, g.survivor_record_id "survivorRecordId", g.note, g.created_at "createdAt", g.resolved_at "resolvedAt", u.full_name "resolvedBy",
      (select h.id from data_merge_history h where h.group_id = g.id and h.reversed_at is null order by h.created_at desc limit 1) "mergeId"
      from data_duplicate_groups g left join users u on u.id = g.resolved_by where ${where} order by g.confidence desc, g.created_at limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    const ids = groups.map((g) => g.id);
    const members = ids.length
      ? await rows<Record<string, unknown> & { group_id: string; current: Record<string, unknown> | null; contact: Record<string, unknown> | null }>(this.db, sql`
          select m.group_id, m.member_key "memberKey", m.record_id "recordId", m.contact_id "contactId", m.match_fields "matchFields", m.conflict_fields "conflictFields", m.score,
            r.row_no "rowNo", r.current, r.quality_score "qualityScore", r.state, r.dup_status "dupStatus", i.file_name "fileName",
            case when c.id is not null then jsonb_build_object('first_name', c.first_name, 'last_name', c.last_name, 'business_email', c.email, 'job_title', c.job_title, 'direct_phone', c.direct_phone, 'country', c.country, 'company_name', a.name) end contact
          from data_duplicate_members m left join data_records r on r.id = m.record_id left join data_imports i on i.id = r.import_id
            left join contacts c on c.id = m.contact_id left join accounts a on a.id = c.account_id
          where m.group_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) order by r.row_no nulls last`)
      : [];
    return paginate(groups.map((g) => ({ ...g, confidence: num(g.confidence), members: members.filter((m) => m.group_id === g.id).map(({ group_id, current, contact, ...m }) => ({ ...m, score: num(m.score), values: maskValues(me, (current ?? contact) as Record<string, unknown>), existingContact: !!contact })) })), total, q.page, q.pageSize);
  }

  @Post('duplicates/resolve')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.deduplication.manage')
  async resolve(@CurrentUser() me: RequestUser, @Body(new ZodPipe(duplicateResolveSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof duplicateResolveSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    return this.dedupe.resolve(me, b.projectId, b);
  }

  @Post('duplicates/merge')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.deduplication.manage')
  async merge(@CurrentUser() me: RequestUser, @Body(new ZodPipe(duplicateMergeSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof duplicateMergeSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    return this.dedupe.merge(me, b.projectId, b);
  }

  @Post('duplicates/unmerge')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.deduplication.manage')
  async unmerge(@CurrentUser() me: RequestUser, @Body(new ZodPipe(z.object({ projectId: z.string().uuid(), mergeId: z.string().uuid(), note: z.string().max(500).optional() }))) b: { projectId: string; mergeId: string; note?: string }) {
    await loadProject(this.db, me, b.projectId);
    return this.dedupe.unmerge(me, b.projectId, b.mergeId, b.note);
  }

  /* ---------------- Enrichment ---------------- */

  @Get('enrichment/providers')
  @RequirePermissions('data_intelligence.view')
  async providers(@CurrentUser() me: RequestUser) {
    const list = await this.enrichment.providers(me.tenantId);
    const usage = await rows(this.db, sql`select provider_key "providerKey", sum(lookups)::int lookups, sum(cache_hits)::int "cacheHits", sum(lookups) filter (where day = current_date)::int today from data_enrichment_usage where tenant_id = ${me.tenantId} group by 1`);
    return { providers: list.map((p) => ({ ...p, config: p.config })), usage, fields: ENRICHABLE_FIELDS };
  }

  @Put('enrichment/providers')
  @RequirePermissions('data_intelligence.providers.manage')
  async upsertProvider(@CurrentUser() me: RequestUser, @Body(new ZodPipe(providerUpsertSchema)) b: z.infer<typeof providerUpsertSchema>) {
    if (b.kind === 'http_adapter' && b.enabled) throw new AppError('ADAPTER_NOT_INSTALLED', 'No licensed adapter is installed for HTTP providers. It can be registered but not enabled until an adapter is implemented and integration-tested.');
    if (b.sendsPersonalData && b.enabled && !b.dataProcessingNote) throw new AppError('DISCLOSURE_REQUIRED', 'Record the data-processing basis before enabling a provider that receives personal data');
    const existing = (await this.db.select().from(dataEnrichmentProviders).where(and(eq(dataEnrichmentProviders.tenantId, me.tenantId), eq(dataEnrichmentProviders.key, b.key))))[0];
    const values = {
      name: b.name, kind: b.kind, enabled: b.enabled, priority: b.priority, dailyLimit: b.dailyLimit ?? null, perProjectLimit: b.perProjectLimit ?? null, sendsPersonalData: b.sendsPersonalData,
      dataProcessingNote: b.dataProcessingNote ?? null, config: b.config, updatedAt: new Date(), ...(b.credential ? { credentialEnc: encryptSecret(b.credential), credentialSetAt: new Date() } : {}),
    };
    if (existing) await this.db.update(dataEnrichmentProviders).set(values).where(eq(dataEnrichmentProviders.id, existing.id));
    else await this.db.insert(dataEnrichmentProviders).values({ id: uuidv7(), tenantId: me.tenantId, key: b.key, createdBy: me.id, ...values });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.provider.update', entityType: 'data_provider', entityId: b.key, summary: `${b.name} ${b.enabled ? 'enabled' : 'disabled'}${b.credential ? ', credential replaced' : ''}`, after: { ...b, credential: b.credential ? '(set)' : undefined } });
    return { ok: true };
  }

  @Post('enrichment/providers/:key/file')
  @RequirePermissions('data_intelligence.providers.manage')
  @UseInterceptors(FileInterceptor('file', diceUpload))
  async providerFile(@CurrentUser() me: RequestUser, @Param('key') key: string, @UploadedFile() file: Express.Multer.File, @Body() raw: Record<string, string>) {
    if (!file) throw new AppError('NO_FILE', 'Attach the enrichment file');
    try {
      const p = (await this.db.select().from(dataEnrichmentProviders).where(and(eq(dataEnrichmentProviders.tenantId, me.tenantId), eq(dataEnrichmentProviders.key, key))))[0];
      if (!p || p.kind !== 'customer_file') throw new AppError('NOT_A_FILE_PROVIDER', 'Create a customer-file provider first');
      const b = z.object({ keyColumn: z.string().min(1), keyType: z.enum(['email', 'domain']), mapping: z.string(), sourceDate: z.string().optional() }).parse(raw);
      const mapping = z.record(z.string(), z.string()).parse(JSON.parse(b.mapping));
      for (const f of Object.values(mapping)) if (!validateCandidate(f, 'x').ok && !(ENRICHABLE_FIELDS as readonly string[]).includes(f)) throw new AppError('FIELD_NOT_ENRICHABLE', `${f} cannot be enriched`);
      const det = await detectFile(file.path, file.originalname);
      const reader = await openTable(() => localStream(file.path), det, null);
      if (!reader.headers.includes(b.keyColumn)) throw new AppError('UNKNOWN_HEADER', `Column "${b.keyColumn}" is not in the file`);
      const r = await this.enrichment.loadCustomerFile(me.tenantId, key, reader.rows, b.keyColumn, b.keyType, mapping, b.sourceDate ?? null);
      await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.provider.file', entityType: 'data_provider', entityId: key, summary: `${file.originalname}: ${r.loaded} rows loaded, ${r.skipped} skipped` });
      return r;
    } finally {
      await fs.rm(file.path, { force: true });
    }
  }

  @Post('enrichment/run')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.enrichment.run')
  async runEnrichment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(enrichmentRunSchema)) b: z.infer<typeof enrichmentRunSchema>) {
    const p = await loadProject(this.db, me, b.projectId);
    const bad = b.fields.filter((f) => !(ENRICHABLE_FIELDS as readonly string[]).includes(f));
    if (bad.length) throw new AppError('FIELD_NOT_ENRICHABLE', `Not enrichable: ${bad.join(', ')} (emails and phones are never enriched)`);
    const list = await this.enrichment.providers(me.tenantId);
    const chosen = list.filter((x) => b.providers.includes(x.key));
    if (!chosen.length) throw new AppError('NO_PROVIDER', 'Choose at least one configured provider');
    const unusable = chosen.filter((x) => !x.enabled || !x.metadata.available);
    if (unusable.length === chosen.length) throw new AppError('PROVIDER_UNAVAILABLE', `Unavailable: ${unusable.map((u) => `${u.key} (${u.enabled ? u.metadata.unavailableReason : 'disabled'})`).join('; ')}`);
    const busy = await rows(this.db, sql`select 1 from data_jobs where project_id = ${p.id} and status in ('queued','running') and type <> 'export'`);
    if (busy.length) throw new AppError('JOB_RUNNING', 'Another job is running for this project', 409);
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from data_records where project_id = ${p.id} and state in ('ENRICHMENT_PENDING','NEEDS_QC','PROFILED','IMPORTED')`);
    const job = await this.jobs.create({ tenantId: me.tenantId, projectId: p.id, type: 'enrich', options: b, requestedBy: me.id, idempotencyKey: `enrich:${p.id}:${Date.now()}` });
    return { ...job, estimate: { records: n, credits: 0 } };
  }

  @Get('enrichment/jobs/:id')
  @RequirePermissions('data_intelligence.view')
  async enrichmentJob(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = await rows<Record<string, unknown> & { project_id: string }>(this.db, sql`select j.*, j.project_id from data_jobs j where j.id = ${id} and j.tenant_id = ${me.tenantId} and j.type = 'enrich'`);
    if (!j.length) throw notFound('Enrichment job');
    await loadProject(this.db, me, j[0].project_id);
    return j[0];
  }

  @Get('enrichment/results')
  @RequirePermissions('data_intelligence.view')
  async enrichmentResults(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid(), status: z.string().default('pending'), field: z.string().optional(), proposal: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }))) q: { projectId: string; status: string; field?: string; proposal?: string; page: number; pageSize: number }) {
    await loadProject(this.db, me, q.projectId);
    const conds = [sql`e.project_id = ${q.projectId}`];
    if (q.status !== 'all') conds.push(sql`e.status in (${sql.join(q.status.split(',').map((s) => sql`${s}`), sql`, `)})`);
    if (q.field) conds.push(sql`e.field = ${q.field}`);
    if (q.proposal) conds.push(sql`e.proposal = ${q.proposal}`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_enrichment_results e where ${where}`);
    const list = await rows<Record<string, unknown>>(this.db, sql`select e.id, e.record_id "recordId", e.field, e.previous_value "previousValue", e.candidate_value "candidateValue", e.provider_key provider, e.provider_version "providerVersion",
      e.source_ref "sourceRef", e.retrieved_at "retrievedAt", e.source_date "sourceDate", e.confidence, e.verification_status "verificationStatus", e.proposal, e.status, e.ai_generated "aiGenerated", e.ai_model "aiModel",
      e.decided_at "decidedAt", u.full_name "decidedBy", r.row_no "rowNo", r.current->>'first_name' first_name, r.current->>'last_name' last_name, r.current->>'company_name' company
      from data_enrichment_results e join data_records r on r.id = e.record_id left join users u on u.id = e.decided_by where ${where} order by r.row_no, e.field, e.confidence desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    const [usage] = await rows<{ lookups: number; cache: number }>(this.db, sql`select coalesce(sum(lookups), 0)::int lookups, coalesce(sum(cache_hits), 0)::int cache from data_enrichment_usage where project_id = ${q.projectId}`);
    const summary = await rows(this.db, sql`select status, proposal, count(*)::int n from data_enrichment_results where project_id = ${q.projectId} group by 1, 2`);
    return { ...paginate(list.map((l) => ({ ...l, confidence: num(l.confidence) })), total, q.page, q.pageSize), usage, summary };
  }

  @Post('enrichment/approve')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.enrichment.approve')
  async approveEnrichment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(enrichmentDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof enrichmentDecisionSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    await this.assertNotOwnEnrichment(me, b.resultIds);
    return this.enrichment.decide(me, b.projectId, b.resultIds, 'approve', b.note);
  }

  @Post('enrichment/reject')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.enrichment.approve')
  async rejectEnrichment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(enrichmentDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof enrichmentDecisionSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    await this.assertNotOwnEnrichment(me, b.resultIds);
    return this.enrichment.decide(me, b.projectId, b.resultIds, 'reject', b.note);
  }

  @Post('enrichment/unresolved')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.enrichment.approve')
  async unresolvedEnrichment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(enrichmentDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof enrichmentDecisionSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    return this.enrichment.decide(me, b.projectId, b.resultIds, 'unresolved', b.note);
  }

  /** Enrichment values are decided by someone other than the person who requested the run or typed the value. */
  private async assertNotOwnEnrichment(me: RequestUser, resultIds: string[]) {
    if (!(await dataQcSeparation(this.db, me.tenantId))) return;
    const own = await rows<{ id: string }>(this.db, sql`select e.id from data_enrichment_results e left join data_jobs j on j.id = e.job_id
      where e.id in (${sql.join(resultIds.map((i) => sql`${i}::uuid`), sql`, `)}) and (j.requested_by = ${me.id} or (e.provider_key = 'manual' and e.provider_version = ${`user:${me.id}`}))`);
    if (own.length) throw new ForbiddenException({ code: 'SEPARATION_OF_DUTIES', message: `You requested or entered ${own.length} of these enrichment value(s); another approver must decide them` });
  }

  /** Manual research entered by a person; it is a pending candidate like any other source. */
  @Post('enrichment/manual')
  @RequirePermissions('data_intelligence.enrichment.run')
  async manualEnrichment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(manualEnrichmentSchema)) b: z.infer<typeof manualEnrichmentSchema>) {
    const r = (await this.db.select().from(dataRecords).where(and(eq(dataRecords.id, b.recordId), eq(dataRecords.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Record');
    await loadProject(this.db, me, r.projectId);
    const v = validateCandidate(b.field, b.value);
    if (!v.ok || !v.value) throw new AppError('INVALID_VALUE', `Value rejected: ${v.reason}`);
    const prev = (r.current as Record<string, string | null>)[b.field] ?? null;
    const id = uuidv7();
    await this.db.insert(dataEnrichmentResults).values({ id, tenantId: me.tenantId, projectId: r.projectId, recordId: r.id, field: b.field, previousValue: prev, candidateValue: v.value, providerKey: 'manual', providerVersion: `user:${me.id}`, sourceRef: b.sourceRef ?? null, retrievedAt: new Date(), sourceDate: new Date(), confidence: '1', verificationStatus: 'validated', proposal: prev ? 'conflict' : 'fill_empty', status: 'pending' })
      .onConflictDoNothing();
    await this.db.update(dataRecords).set({ enrichmentStatus: 'NEEDS_REVIEW' }).where(eq(dataRecords.id, r.id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.enrichment.manual', entityType: 'data_record', entityId: r.id, summary: `${b.field} entered manually` });
    return { id };
  }

  /* ---------------- Screening ---------------- */

  @Post('screening/run')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.screening.run')
  async runScreening(@CurrentUser() me: RequestUser, @Body(new ZodPipe(screeningRunSchema)) b: z.infer<typeof screeningRunSchema>) {
    const p = await loadProject(this.db, me, b.projectId);
    const busy = await rows(this.db, sql`select 1 from data_jobs where project_id = ${p.id} and status in ('queued','running') and type <> 'export'`);
    if (busy.length) throw new AppError('JOB_RUNNING', 'Another job is running for this project', 409);
    return this.jobs.create({ tenantId: me.tenantId, projectId: p.id, type: 'screen', options: { recordIds: b.recordIds, stage: 'cleansing' }, requestedBy: me.id, idempotencyKey: `screen:${p.id}:${Date.now()}` });
  }

  @Get('screening/results')
  @RequirePermissions('data_intelligence.view')
  async screeningResults(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid(), result: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }))) q: { projectId: string; result?: string; page: number; pageSize: number }) {
    await loadProject(this.db, me, q.projectId);
    const summary = await rows(this.db, sql`select screening_status status, count(*)::int n from data_records where project_id = ${q.projectId} group by 1`);
    const cond = q.result ? sql` and r.screening_status = ${q.result}` : sql` and r.screening_status in ('suppressed','dnc','error')`;
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_records r where r.project_id = ${q.projectId}${cond}`);
    const list = await rows<Record<string, unknown>>(this.db, sql`select r.id, r.row_no "rowNo", r.screening_status "screeningStatus", r.screened_at "screenedAt", r.current,
      (select s.matches from data_screenings s where s.record_id = r.id order by s.id desc limit 1) matches,
      (select s.stage from data_screenings s where s.record_id = r.id order by s.id desc limit 1) stage
      from data_records r where r.project_id = ${q.projectId}${cond} order by r.row_no limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    const history = await rows(this.db, sql`select stage, result, count(*)::int n, max(created_at) "lastAt" from data_screenings where project_id = ${q.projectId} group by 1, 2 order by 4 desc`);
    return { summary, history, ...paginate(list.map((l) => ({ ...l, current: maskValues(me, l.current as Record<string, unknown>) })), total, q.page, q.pageSize) };
  }

  /* ---------------- DNC vault ---------------- */

  @Get('dnc')
  @RequirePermissions('dnc.view')
  async dncList(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ status: z.string().default('active'), scope: z.string().optional(), source: z.string().optional(), q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }))) q: { status: string; scope?: string; source?: string; q?: string; page: number; pageSize: number }) {
    const conds = [sql`d.tenant_id = ${me.tenantId}`];
    if (q.status !== 'all') conds.push(sql`d.status = ${q.status}`);
    if (q.scope) conds.push(sql`d.scope = ${q.scope}`);
    if (q.source) conds.push(sql`d.source = ${q.source}`);
    if (q.q) {
      // Exact lookup by value: the value is hashed the same way and never stored or logged.
      const e = checkEmail(q.q);
      const p = checkPhone(q.q, null);
      const keys = [e.normalized ? matchKey('email', e.normalized) : null, p.e164 ? matchKey('phone', p.e164) : null].filter((k): k is string => !!k);
      conds.push(keys.length ? sql`d.match_key in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})` : sql`false`);
    }
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from dnc_entries d where ${where}`);
    const list = await rows(this.db, sql`select d.id, d.kind, d.display_hint "displayHint", d.scope, d.country, d.source, d.jurisdiction, d.reason, d.status, d.created_at "createdAt", u.full_name "createdBy",
      cl.name client, c.code campaign, d.deactivation_requested_at "deactivationRequestedAt", r.full_name "deactivationRequestedBy", d.deactivation_reason "deactivationReason", d.deactivated_at "deactivatedAt", x.full_name "deactivatedBy"
      from dnc_entries d left join users u on u.id = d.created_by left join clients cl on cl.id = d.client_id left join campaigns c on c.id = d.campaign_id
      left join users r on r.id = d.deactivation_requested_by left join users x on x.id = d.deactivated_by where ${where} order by d.created_at desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    const stats = await rows(this.db, sql`select kind, scope, status, count(*)::int n from dnc_entries where tenant_id = ${me.tenantId} group by 1, 2, 3`);
    return { ...paginate(list, total, q.page, q.pageSize), stats };
  }

  private dncValue(value: string, kind?: 'phone' | 'email', country?: string | null): { kind: 'phone' | 'email'; normalized: string; country: string | null } | null {
    if (kind !== 'phone') {
      const e = checkEmail(value);
      if (e.syntaxValid && e.normalized) return { kind: 'email', normalized: e.normalized, country: country ?? null };
      if (kind === 'email') return null;
    }
    const p = checkPhone(value, country ?? null);
    if (p.e164 && (p.status === 'VALID' || p.status === 'POSSIBLE')) return { kind: 'phone', normalized: p.e164, country: p.numberCountry ?? country ?? null };
    return null;
  }

  private async scopeIds(me: RequestUser, scope: string, clientId?: string | null, campaignId?: string | null) {
    if (scope === 'client') {
      if (!clientId || !(await rows(this.db, sql`select 1 from clients where id = ${clientId} and tenant_id = ${me.tenantId}`)).length) throw new AppError('CLIENT_REQUIRED', 'Choose a client for a client-level entry');
      return { clientId, campaignId: null };
    }
    if (scope === 'campaign') {
      if (!campaignId || !(await rows(this.db, sql`select 1 from campaigns where id = ${campaignId} and tenant_id = ${me.tenantId}`)).length) throw new AppError('CAMPAIGN_REQUIRED', 'Choose a campaign for a campaign-level entry');
      return { clientId: null, campaignId };
    }
    return { clientId: null, campaignId: null };
  }

  @Post('dnc')
  @RequirePermissions('dnc.manage')
  async dncAdd(@CurrentUser() me: RequestUser, @Body(new ZodPipe(dncEntrySchema)) b: z.infer<typeof dncEntrySchema>) {
    const v = this.dncValue(b.value, b.kind, b.country);
    if (!v) throw new AppError('INVALID', b.kind === 'phone' || (!b.kind && /\d{6,}/.test(b.value)) ? 'Enter the phone in international format (+…) or give its country' : 'Enter a valid email address or phone number');
    const s = await this.scopeIds(me, b.scope, b.clientId, b.campaignId);
    const id = uuidv7();
    const inserted = await this.db.insert(dncEntries).values({ id, tenantId: me.tenantId, scope: b.scope, ...s, kind: v.kind, matchKey: matchKey(v.kind, v.normalized), displayHint: displayHint(v.kind, v.normalized), country: v.country, source: b.source, jurisdiction: b.jurisdiction ?? null, reason: b.reason ?? null, createdBy: me.id }).onConflictDoNothing().returning({ id: dncEntries.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'dnc.add', entityType: 'dnc_entry', entityId: inserted[0]?.id ?? null, summary: `${v.kind} ${displayHint(v.kind, v.normalized)} (${b.scope}, ${b.source})${inserted.length ? '' : ' already present'}` });
    if (v.kind === 'email') await this.db.execute(sql`update contacts set is_dnc = true, updated_at = now() where tenant_id = ${me.tenantId} and email = ${v.normalized} and ${b.scope === 'global'}`);
    return { added: inserted.length, duplicate: !inserted.length };
  }

  @Post('dnc/import')
  @RequirePermissions('dnc.manage')
  @UseInterceptors(FileInterceptor('file', diceUpload))
  async dncImport(@CurrentUser() me: RequestUser, @UploadedFile() file: Express.Multer.File, @Body() raw: Record<string, string>) {
    if (!file) throw new AppError('NO_FILE', 'Attach a CSV or XLSX file');
    try {
      const b = dncEntrySchema.omit({ value: true }).extend({ column: z.string().optional() }).parse({ ...raw, country: raw.country || null, clientId: raw.clientId || null, campaignId: raw.campaignId || null });
      const s = await this.scopeIds(me, b.scope, b.clientId, b.campaignId);
      const det = await detectFile(file.path, file.originalname);
      const reader = await openTable(() => localStream(file.path), det, null);
      const sha = createHash('sha256').update(await fs.readFile(file.path)).digest('hex');
      const importId = uuidv7();
      await this.db.insert(dncImports).values({ id: importId, tenantId: me.tenantId, fileName: file.originalname.slice(0, 200), fileSha256: sha, scope: b.scope, ...s, source: b.source, jurisdiction: b.jurisdiction ?? null, createdBy: me.id });
      let total = 0;
      let added = 0;
      let invalid = 0;
      let batch: Array<typeof dncEntries.$inferInsert> = [];
      const emails: string[] = [];
      const flush = async () => {
        if (!batch.length) return;
        const r = await this.db.insert(dncEntries).values(batch).onConflictDoNothing().returning({ id: dncEntries.id });
        added += r.length;
        batch = [];
      };
      for await (const row of reader.rows) {
        const cells = b.column ? [row.cells[b.column] ?? ''] : Object.values(row.cells);
        for (const c of cells) {
          if (!c.trim()) continue;
          total++;
          const v = this.dncValue(c, b.kind, b.country);
          if (!v) {
            invalid++;
            continue;
          }
          if (v.kind === 'email') emails.push(v.normalized);
          batch.push({ id: uuidv7(), tenantId: me.tenantId, scope: b.scope, ...s, kind: v.kind, matchKey: matchKey(v.kind, v.normalized), displayHint: displayHint(v.kind, v.normalized), country: v.country, source: b.source, jurisdiction: b.jurisdiction ?? null, reason: b.reason ?? file.originalname, importId, createdBy: me.id });
          if (batch.length >= 1000) await flush();
        }
      }
      await flush();
      if (b.scope === 'global') for (let i = 0; i < emails.length; i += 1000) await this.db.execute(sql`update contacts set is_dnc = true, updated_at = now() where tenant_id = ${me.tenantId} and email = any(array[${sql.join(emails.slice(i, i + 1000).map((e) => sql`${e}`), sql`, `)}]::text[])`);
      const duplicates = total - invalid - added;
      await this.db.update(dncImports).set({ totalRows: total, added, duplicates, invalid }).where(eq(dncImports.id, importId));
      await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'dnc.import', entityType: 'dnc_import', entityId: importId, summary: `${file.originalname}: ${added} added, ${duplicates} already present, ${invalid} invalid (${b.scope}, ${b.source})` });
      return { total, added, duplicates, invalid };
    } finally {
      await fs.rm(file.path, { force: true });
    }
  }

  @Get('dnc/imports')
  @RequirePermissions('dnc.view')
  async dncImports(@CurrentUser() me: RequestUser) {
    return rows(this.db, sql`select i.id, i.file_name "fileName", i.scope, i.source, i.jurisdiction, i.total_rows "totalRows", i.added, i.duplicates, i.invalid, i.created_at "createdAt", u.full_name "by" from dnc_imports i join users u on u.id = i.created_by where i.tenant_id = ${me.tenantId} order by i.created_at desc limit 100`);
  }

  /** Two-person rule: one holder requests deactivation, a different holder approves it. Entries are never deleted. */
  @Post('dnc/:id/deactivate-request')
  @HttpCode(200)
  @RequirePermissions('dnc.deactivate')
  async dncDeactivateRequest(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dncDeactivateSchema)) b: { reason: string }) {
    const d = (await this.db.select().from(dncEntries).where(and(eq(dncEntries.id, id), eq(dncEntries.tenantId, me.tenantId))))[0];
    if (!d) throw notFound('DNC entry');
    if (d.status !== 'active') throw new AppError('NOT_ACTIVE', 'This entry is not active');
    await this.db.update(dncEntries).set({ deactivationRequestedBy: me.id, deactivationRequestedAt: new Date(), deactivationReason: b.reason }).where(eq(dncEntries.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'dnc.deactivate.request', entityType: 'dnc_entry', entityId: id, summary: b.reason });
    return { ok: true };
  }

  @Post('dnc/:id/deactivate-approve')
  @HttpCode(200)
  @RequirePermissions('dnc.deactivate')
  async dncDeactivateApprove(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const d = (await this.db.select().from(dncEntries).where(and(eq(dncEntries.id, id), eq(dncEntries.tenantId, me.tenantId))))[0];
    if (!d) throw notFound('DNC entry');
    if (d.status !== 'active' || !d.deactivationRequestedBy) throw new AppError('NO_REQUEST', 'There is no pending deactivation request');
    if (d.deactivationRequestedBy === me.id) throw new ForbiddenException('A different person must approve the deactivation');
    await this.db.update(dncEntries).set({ status: 'inactive', deactivatedBy: me.id, deactivatedAt: new Date() }).where(eq(dncEntries.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'dnc.deactivate.approve', entityType: 'dnc_entry', entityId: id, summary: `requested by another user: ${d.deactivationReason}` });
    return { ok: true };
  }

  /* ---------------- QC ---------------- */

  @Get('qc/queue')
  @RequirePermissions('data_intelligence.qc.review')
  async qcQueue(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid(), view: z.enum(['all', 'exceptions', 'clean', 'blocked', 'correction_requested', 'escalated']).default('all'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(50) }))) q: { projectId: string; view: string; page: number; pageSize: number }) {
    const p = await loadProject(this.db, me, q.projectId);
    const rules = await rulesFor(this.db, p.ruleVersionId);
    const exc = sql`(r.screening_status <> 'clear' or r.error_issue_count > 0 or r.dup_status in ('candidate','duplicate','merged') or r.enrichment_status = 'NEEDS_REVIEW' or coalesce(r.quality_score, 0) < ${rules.scoring.campaignReadyMin})`;
    const base = q.view === 'blocked' ? sql`r.state = 'BLOCKED'` : sql`r.state in ('NEEDS_QC', 'BLOCKED')`;
    const viewCond = q.view === 'exceptions' ? sql` and ${exc}` : q.view === 'clean' ? sql` and not ${exc}` : ['correction_requested', 'escalated'].includes(q.view) ? sql` and r.qc_status = ${q.view}` : sql``;
    const where = sql`r.project_id = ${q.projectId} and ${base}${viewCond}`;
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_records r where ${where}`);
    const list = await this.db.execute(sql`select r.* from data_records r where ${where} order by (${exc}) desc, r.quality_score nulls first, r.row_no limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    const [counts] = await rows<Record<string, number>>(this.db, sql`select count(*) filter (where r.state = 'NEEDS_QC')::int "needsQc", count(*) filter (where r.state = 'BLOCKED')::int blocked,
      count(*) filter (where r.state = 'NEEDS_QC' and ${exc})::int exceptions, count(*) filter (where r.state = 'NEEDS_QC' and not ${exc})::int clean,
      count(*) filter (where r.qc_status = 'correction_requested')::int "correctionRequested", count(*) filter (where r.qc_status = 'escalated')::int escalated,
      (select count(*)::int from data_corrections c where c.project_id = ${q.projectId} and c.status = 'proposed') "proposedCorrections"
      from data_records r where r.project_id = ${q.projectId}`);
    const camel = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()), v]));
    const items = (list.rows as Array<Record<string, unknown>>).map((x) => camel(x) as unknown as typeof dataRecords.$inferSelect).map((r) => ({
      id: r.id, rowNo: r.rowNo, state: r.state, qcStatus: r.qcStatus, qualityScore: r.qualityScore, grade: r.grade, emailStatus: r.emailStatus, phoneStatus: r.phoneStatus,
      screeningStatus: r.screeningStatus, enrichmentStatus: r.enrichmentStatus, dupStatus: r.dupStatus, issueCount: r.issueCount, errorIssueCount: r.errorIssueCount,
      current: maskValues(me, r.current as Record<string, unknown>), exceptions: exceptionsOf(r, rules), readiness: readiness({ ...r, qcStatus: 'approved' }, rules),
    }));
    return { ...paginate(items, total, q.page, q.pageSize), counts };
  }

  private async qc(me: RequestUser, decision: 'approve' | 'reject' | 'request_correction' | 'escalate' | 'unresolved', b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    await loadProject(this.db, me, b.projectId);
    if (decision === 'approve' || decision === 'reject') await assertNotProcessor(this.db, me, b.projectId, `${decision} its records`);
    if (b.approveCorrectionIds?.length && (await dataQcSeparation(this.db, me.tenantId))) {
      const own = await rows(this.db, sql`select 1 from data_corrections where id in (${sql.join(b.approveCorrectionIds.map((i) => sql`${i}::uuid`), sql`, `)}) and proposed_by = ${me.id}`);
      if (own.length) throw new ForbiddenException({ code: 'SEPARATION_OF_DUTIES', message: 'You proposed some of these corrections; another approver must accept them' });
    }
    return this.outputs.qcDecide(me, b.projectId, decision, b);
  }

  @Post('qc/approve')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.approve')
  async qcApprove(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qcDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    return this.qc(me, 'approve', b);
  }

  @Post('qc/reject')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.approve')
  async qcReject(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qcDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    return this.qc(me, 'reject', b);
  }

  @Post('qc/request-correction')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.review')
  async qcCorrection(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qcDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    if (b.approveCorrectionIds?.length || b.rejectCorrectionIds?.length) throw new ForbiddenException('Approving field changes needs QC approval rights');
    return this.qc(me, 'request_correction', b);
  }

  @Post('qc/escalate')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.review')
  async qcEscalate(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qcDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    if (b.approveCorrectionIds?.length || b.rejectCorrectionIds?.length) throw new ForbiddenException('Approving field changes needs QC approval rights');
    return this.qc(me, 'escalate', b);
  }

  @Post('qc/unresolved')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.review')
  async qcUnresolved(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qcDecisionSchema.extend({ projectId: z.string().uuid() }))) b: z.infer<typeof qcDecisionSchema> & { projectId: string }) {
    if (b.approveCorrectionIds?.length || b.rejectCorrectionIds?.length) throw new ForbiddenException('Approving field changes needs QC approval rights');
    return this.qc(me, 'unresolved', b);
  }

  /* ---------------- Exports ---------------- */

  @Post('exports')
  @RequirePermissions('data_intelligence.export')
  async createExport(@CurrentUser() me: RequestUser, @Body(new ZodPipe(exportCreateSchema)) b: z.infer<typeof exportCreateSchema>) {
    const p = await loadProject(this.db, me, b.projectId);
    if (b.includeRaw && !can(me, 'leads.pii')) throw new ForbiddenException('Exports with raw source columns need access to personal data');
    if (!can(me, 'leads.pii')) throw new ForbiddenException('Exporting contact records needs access to personal data (leads.pii)');
    const job = await this.jobs.create({ tenantId: me.tenantId, projectId: p.id, type: 'export', options: b, requestedBy: me.id, idempotencyKey: `export:${p.id}:${Date.now()}` });
    const id = uuidv7();
    await this.db.insert(dataExports).values({ id, tenantId: me.tenantId, projectId: p.id, jobId: job.id, format: b.format, scope: b.scope, includeRaw: b.includeRaw, createdBy: me.id });
    return { id, jobId: job.id };
  }

  @Get('exports')
  @RequirePermissions('data_intelligence.view')
  async exportsList(@CurrentUser() me: RequestUser, @Query('projectId') projectId?: string) {
    const cond = projectId ? sql` and e.project_id = ${projectId}` : sql``;
    const list = await rows<Record<string, unknown> & { id: string; status: string; created_by_id: string; expires_at: Date | null }>(this.db, sql`select e.id, e.project_id "projectId", p.code "projectCode", e.format, e.scope, e.include_raw "includeRaw", e.status, e.row_count "rowCount", e.file_sha256 sha256, e.created_at "createdAt",
      e.completed_at "completedAt", e.expires_at expires_at, e.download_count "downloadCount", e.created_by created_by_id, u.full_name "createdBy", j.status "jobStatus", j.error "jobError"
      from data_exports e join data_projects p on p.id = e.project_id join users u on u.id = e.created_by left join data_jobs j on j.id = e.job_id where ${projectScopeSql(me)}${cond} order by e.created_at desc limit 100`);
    return list.map(({ created_by_id, expires_at, ...e }) => ({ ...e, expiresAt: expires_at, expired: !!expires_at && expires_at < new Date() }));
  }

  @Get('exports/:id')
  @RequirePermissions('data_intelligence.view')
  async exportOne(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const e = (await this.db.select().from(dataExports).where(and(eq(dataExports.id, id), eq(dataExports.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('Export');
    await loadProject(this.db, me, e.projectId);
    const downloadable = e.status === 'completed' && !!e.fileKey && (!e.expiresAt || e.expiresAt > new Date()) && can(me, 'data_intelligence.export') && can(me, 'leads.pii');
    return { ...e, fileKey: undefined, downloadUrl: downloadable ? `/api/v1/data-intelligence/exports/${id}/download?token=${signDownload(id, me.id)}` : null };
  }

  /** Requires the session, the export permission, PII access and a short-lived token issued to this user. */
  @Get('exports/:id/download')
  @RequirePermissions('data_intelligence.export', 'leads.pii')
  async download(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('token') token: string, @Res() res: Response) {
    if (!token || !verifyDownload(token, id, me.id)) throw new ForbiddenException('This download link has expired; open the export again');
    const e = (await this.db.select().from(dataExports).where(and(eq(dataExports.id, id), eq(dataExports.tenantId, me.tenantId))))[0];
    if (!e || !e.fileKey) throw notFound('Export file');
    if (e.expiresAt && e.expiresAt < new Date()) throw new AppError('EXPIRED', 'This export has passed its retention period', 410);
    const p = await loadProject(this.db, me, e.projectId);
    await this.db.update(dataExports).set({ downloadCount: sql`${dataExports.downloadCount} + 1` }).where(eq(dataExports.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.export.download', entityType: 'data_export', entityId: id, summary: `${e.rowCount} rows from ${p.code}` });
    const name = `${p.code}-${e.scope}-${e.createdAt.toISOString().slice(0, 10)}.${e.format}`;
    res.setHeader('Content-Type', e.format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (e.fileSha256) res.setHeader('X-Content-SHA256', e.fileSha256);
    const stream = await this.storage.getStream(e.fileKey);
    stream.pipe(res);
  }

  /* ---------------- Promotion ---------------- */

  @Post('promote')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.approve')
  async promote(@CurrentUser() me: RequestUser, @Body(new ZodPipe(promoteSchema)) b: z.infer<typeof promoteSchema>) {
    const p = await loadProject(this.db, me, b.projectId);
    await assertNotProcessor(this.db, me, p.id, 'promote its records');
    const campaignId = b.campaignId ?? p.campaignId;
    if (campaignId) {
      if (!can(me, 'leads.import')) throw new ForbiddenException('Adding records to a campaign needs leads.import');
      const ok = await rows(this.db, sql`select 1 from campaigns c where c.id = ${campaignId} and c.tenant_id = ${me.tenantId} and c.status not in ('reconciled','archived','cancelled','completed')`);
      if (!ok.length) throw new AppError('CAMPAIGN_CLOSED', 'The campaign does not exist or no longer accepts leads');
    }
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from data_records where project_id = ${p.id} and state in ('EXPORT_READY', 'EXPORTED') and qc_status = 'approved'`);
    if (!n && !b.recordIds?.length) throw new AppError('NOTHING_READY', 'No records are campaign-ready: approve records in QC first');
    return this.jobs.create({ tenantId: me.tenantId, projectId: p.id, type: 'promote', options: { campaignId, recordIds: b.recordIds }, requestedBy: me.id, idempotencyKey: `promote:${p.id}:${Date.now()}` });
  }
}

