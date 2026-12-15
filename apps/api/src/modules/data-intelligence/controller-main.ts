import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  correctionCreateSchema, dataImportMapSchema, dataJobCreateSchema, DataJobType, dataProjectCreateSchema, dataProjectUpdateSchema, dataRecordListSchema,
  PermissionKey, projectMemberSchema, ruleVersionCreateSchema, SYSTEM_FIELDS,
} from '@leadsmatics/contracts';
import {
  campaigns, clients, dataCorrections, dataEnrichmentResults, dataFieldProvenance, dataImports, dataJobEvents, dataJobs, dataMappingTemplates, dataProfiles,
  dataProjectMembers, dataProjects, dataQcReviews, dataRecords, dataRuleSets, dataRuleVersions, Database, users,
} from '@leadsmatics/db';
import { DEFAULT_DICE_RULES, matchHeader, resolveRules } from '@leadsmatics/rules';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { diskStorage } from 'multer';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { config } from '../../config';
import { can, CurrentUser, loadRequestUser, RequestUser, RequirePermissions } from '../../common/auth';
import { DB, num, rows } from '../../common/db';
import { AppError, notFound, offset, paginate, ZodPipe } from '../../common/http';
import { audit, nextCode, StorageService } from '../../common/services';
import { contentTypeFor, detectFile, Detection, localStream, openTable } from './ingest';
import { DataJobService } from './jobs';
import { exceptionsOf, readiness } from './outputs';
import { dataProcessors, loadProject, maskRaw, maskValues, projectScopeSql, rulesFor } from './shared';

const UPLOAD_DIR = path.join(os.tmpdir(), 'lm-dice-uploads');
mkdirSync(UPLOAD_DIR, { recursive: true });
export const diceUpload = {
  storage: diskStorage({ destination: UPLOAD_DIR, filename: (_req, _f, cb) => cb(null, uuidv7()) }),
  limits: { fileSize: config.dice.maxUploadMb * 1024 * 1024, files: 1 },
};

const ALIASES = Object.fromEntries(SYSTEM_FIELDS.map((f) => [f.key, f.aliases ?? []]));
const FIELD_KEYS = new Set(SYSTEM_FIELDS.map((f) => f.key));
const JOB_PERMS: Record<string, PermissionKey> = {
  profile: 'data_intelligence.cleanse.run', cleanse: 'data_intelligence.cleanse.run', score: 'data_intelligence.cleanse.run', validate: 'data_intelligence.validation.run',
  deduplicate: 'data_intelligence.deduplication.manage', enrich: 'data_intelligence.enrichment.run', screen: 'data_intelligence.screening.run',
};

async function sha256File(p: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(p)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** Default rule version for a tenant, created on first use from the built-in defaults. */
export async function defaultRuleVersion(db: Database, tenantId: string, actorId: string | null): Promise<string> {
  const existing = await rows<{ id: string }>(db, sql`select v.id from data_rule_versions v join data_rule_sets s on s.id = v.rule_set_id where s.tenant_id = ${tenantId} and s.is_default order by v.version_no desc limit 1`);
  if (existing.length) return existing[0].id;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'dice-rules:' + tenantId}))`);
    const again = await rows<{ id: string }>(tx, sql`select v.id from data_rule_versions v join data_rule_sets s on s.id = v.rule_set_id where s.tenant_id = ${tenantId} and s.is_default order by v.version_no desc limit 1`);
    if (again.length) return again[0].id;
    const setId = uuidv7();
    await tx.insert(dataRuleSets).values({ id: setId, tenantId, name: 'Default rules', description: 'Built-in checks, thresholds, weights and dictionaries', isDefault: true, createdBy: actorId });
    const vId = uuidv7();
    await tx.insert(dataRuleVersions).values({ id: vId, tenantId, ruleSetId: setId, versionNo: 1, content: DEFAULT_DICE_RULES as unknown as Record<string, unknown>, note: 'Initial defaults', createdBy: actorId });
    return vId;
  });
}

@Controller('data-intelligence')
export class DataIntelligenceController {
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
    private jobs: DataJobService,
  ) {}

  /* ---------------- Overview ---------------- */

  @Get('overview')
  @RequirePermissions('data_intelligence.view')
  async overview(@CurrentUser() me: RequestUser) {
    await this.jobs.recoverOrphans(me.tenantId);
    const scope = sql`r.project_id in (select p.id from data_projects p where ${projectScopeSql(me)})`;
    const [t] = await rows<Record<string, number>>(this.db, sql`
      select count(*)::int total,
        count(*) filter (where r.screening_status = 'clear' and r.error_issue_count = 0 and r.dup_status not in ('duplicate','merged'))::int clean,
        count(*) filter (where r.email_status in ('INVALID','DISPOSABLE') or r.error_issue_count > 0)::int invalid,
        count(*) filter (where r.dup_status in ('duplicate','merged','candidate'))::int duplicates,
        count(*) filter (where r.screening_status = 'suppressed')::int suppressed,
        count(*) filter (where r.screening_status = 'dnc')::int dnc,
        count(*) filter (where r.enrichment_status in ('ENRICHED','PARTIALLY_ENRICHED'))::int enriched,
        count(*) filter (where r.state = 'NEEDS_QC')::int pending_qc,
        count(*) filter (where r.state in ('EXPORT_READY','EXPORTED','PROMOTED'))::int ready,
        round(avg(r.quality_score))::int avg_score
      from data_records r where ${scope}`);
    const [tp] = await rows<{ records: number; seconds: number }>(this.db, sql`
      select coalesce(sum(j.processed), 0)::int records, coalesce(sum(extract(epoch from (j.finished_at - j.started_at))), 0)::float seconds
      from data_jobs j where j.tenant_id = ${me.tenantId} and j.status = 'completed' and j.type in ('import','cleanse','validate','screen') and j.finished_at > now() - interval '7 days'
        and j.project_id in (select p.id from data_projects p where ${projectScopeSql(me)})`);
    const grades = await rows<{ grade: string; n: number }>(this.db, sql`select coalesce(r.grade, 'Not scored') grade, count(*)::int n from data_records r where ${scope} group by 1`);
    const states = await rows<{ state: string; n: number }>(this.db, sql`select r.state, count(*)::int n from data_records r where ${scope} group by 1 order by 2 desc`);
    const recentJobs = await rows(this.db, sql`select j.id, j.type, j.status, j.processed, j.total, j.created_at "createdAt", p.name project, p.id "projectId" from data_jobs j join data_projects p on p.id = j.project_id where ${projectScopeSql(me)} order by j.created_at desc limit 8`);
    const [projectsCount] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from data_projects p where ${projectScopeSql(me)} and p.status = 'active'`);
    return {
      totals: { ...t, activeProjects: projectsCount.n },
      throughput: { recordsPerSecond: tp.seconds > 0 ? Math.round((tp.records / tp.seconds) * 10) / 10 : null, recordsLast7Days: tp.records },
      grades, states, recentJobs,
    };
  }

  /* ---------------- Projects ---------------- */

  @Get('projects')
  @RequirePermissions('data_intelligence.view')
  async projects(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ q: z.string().max(100).optional(), status: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }))) q: { q?: string; status?: string; page: number; pageSize: number }) {
    const conds = [projectScopeSql(me)];
    if (q.q) conds.push(sql`(p.name ilike ${'%' + q.q + '%'} or p.code ilike ${'%' + q.q + '%'})`);
    conds.push(q.status ? sql`p.status = ${q.status}` : sql`p.status = 'active'`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_projects p where ${where}`);
    const list = await rows(this.db, sql`
      select p.id, p.code, p.name, p.workflow, p.status, p.created_at "createdAt", p.updated_at "updatedAt", u.full_name owner, cl.name client, c.code "campaignCode", c.name "campaignName",
        (select count(*)::int from data_records r where r.project_id = p.id) records,
        (select count(*)::int from data_records r where r.project_id = p.id and r.state = 'NEEDS_QC') "pendingQc",
        (select count(*)::int from data_records r where r.project_id = p.id and r.state in ('EXPORT_READY','EXPORTED','PROMOTED')) ready,
        (select round(avg(quality_score))::int from data_records r where r.project_id = p.id) "avgScore"
      from data_projects p join users u on u.id = p.created_by left join clients cl on cl.id = p.client_id left join campaigns c on c.id = p.campaign_id
      where ${where} order by p.updated_at desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list, total, q.page, q.pageSize);
  }

  @Post('projects')
  @RequirePermissions('data_intelligence.projects.create')
  async createProject(@CurrentUser() me: RequestUser, @Body(new ZodPipe(dataProjectCreateSchema)) b: z.infer<typeof dataProjectCreateSchema>) {
    let clientId = b.clientId ?? null;
    if (b.workflow === 'campaign' && !b.campaignId) throw new AppError('CAMPAIGN_REQUIRED', 'Choose the campaign this project feeds');
    if (b.campaignId) {
      const c = await rows<{ id: string; client_id: string; status: string }>(this.db, sql`select c.id, c.client_id, c.status from campaigns c where c.id = ${b.campaignId} and c.tenant_id = ${me.tenantId}`);
      if (!c.length) throw notFound('Campaign');
      if (['reconciled', 'archived', 'cancelled'].includes(c[0].status)) throw new AppError('CAMPAIGN_CLOSED', 'This campaign no longer accepts data');
      clientId = clientId ?? c[0].client_id;
    }
    if (clientId && !(await rows(this.db, sql`select 1 from clients where id = ${clientId} and tenant_id = ${me.tenantId}`)).length) throw notFound('Client');
    const ruleVersionId = b.ruleVersionId ?? (await defaultRuleVersion(this.db, me.tenantId, me.id));
    if (b.ruleVersionId && !(await rows(this.db, sql`select 1 from data_rule_versions where id = ${b.ruleVersionId} and tenant_id = ${me.tenantId}`)).length) throw notFound('Rule version');
    const id = uuidv7();
    const code = await nextCode(this.db, me.tenantId, 'data_project', 'DP');
    const [p] = await this.db.insert(dataProjects).values({ id, tenantId: me.tenantId, code, name: b.name, description: b.description ?? null, workflow: b.workflow, clientId, campaignId: b.campaignId ?? null, ruleVersionId, createdBy: me.id }).returning();
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.project.create', entityType: 'data_project', entityId: id, summary: `${code} ${b.name}` });
    return p;
  }

  /* ---------------- Data-QC assignment ---------------- */

  @Get('projects/:id/members')
  @RequirePermissions('data_intelligence.view')
  async projectMembers(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadProject(this.db, me, id);
    const processors = await dataProcessors(this.db, id);
    const list = await rows<Record<string, unknown> & { user_id: string }>(this.db, sql`select m.id, m.user_id, u.full_name "fullName", m.function, m.added_at "addedAt", a.full_name "addedBy", m.removed_at "removedAt"
      from data_project_members m join users u on u.id = m.user_id join users a on a.id = m.added_by where m.project_id = ${id} order by m.removed_at nulls first, u.full_name`);
    return list.map(({ user_id, ...m }) => ({ ...m, userId: user_id, processedData: processors.has(user_id) }));
  }

  /** Assigns a data-QC reviewer. The reviewer must hold QC review rights and must not have uploaded or processed the data. */
  @Post('projects/:id/members')
  @RequirePermissions('data_intelligence.qc.assign')
  async addProjectMember(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(projectMemberSchema)) b: z.infer<typeof projectMemberSchema>) {
    const p = await loadProject(this.db, me, id);
    const target = await loadRequestUser(this.db, b.userId);
    if (!target || target.tenantId !== me.tenantId || !target.permissions['data_intelligence.qc.review']) throw new AppError('NOT_A_REVIEWER', 'That person is not an active data-QC reviewer', 422);
    if ((await dataProcessors(this.db, id)).has(b.userId)) throw new AppError('SEPARATION_OF_DUTIES', `${target.fullName} uploaded or processed this project's data and cannot review it`, 422);
    const mid = uuidv7();
    const r = await this.db.insert(dataProjectMembers).values({ id: mid, tenantId: me.tenantId, projectId: id, userId: b.userId, function: 'qc', addedBy: me.id }).onConflictDoNothing().returning({ id: dataProjectMembers.id });
    if (!r.length) throw new AppError('ALREADY_ASSIGNED', `${target.fullName} already reviews ${p.code}`, 409);
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.qc.assign', entityType: 'data_project', entityId: id, summary: `${target.email} assigned to QC ${p.code}`, after: { userId: b.userId } });
    return { id: mid };
  }

  @Post('projects/:id/members/:memberId/remove')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.qc.assign')
  async removeProjectMember(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string) {
    const p = await loadProject(this.db, me, id);
    const r = await this.db.update(dataProjectMembers).set({ removedAt: new Date(), removedBy: me.id }).where(and(eq(dataProjectMembers.id, memberId), eq(dataProjectMembers.projectId, id), sql`${dataProjectMembers.removedAt} is null`)).returning({ userId: dataProjectMembers.userId });
    if (!r.length) throw notFound('Assignment');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.qc.unassign', entityType: 'data_project', entityId: id, summary: `QC assignment on ${p.code} ended`, before: { userId: r[0].userId } });
    return { ok: true };
  }

  @Get('projects/:id')
  @RequirePermissions('data_intelligence.view')
  async project(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const p = await loadProject(this.db, me, id);
    const rules = await rulesFor(this.db, p.ruleVersionId);
    const [stats] = await rows<Record<string, number>>(this.db, sql`
      select count(*)::int records, count(*) filter (where state = 'IMPORTED')::int imported, count(*) filter (where state = 'NEEDS_QC')::int "needsQc",
        count(*) filter (where state = 'BLOCKED')::int blocked, count(*) filter (where state in ('APPROVED','EXPORT_READY'))::int approved, count(*) filter (where state = 'EXPORT_READY')::int "exportReady",
        count(*) filter (where state = 'EXPORTED')::int exported, count(*) filter (where state = 'PROMOTED')::int promoted, count(*) filter (where state = 'REJECTED')::int rejected,
        count(*) filter (where state = 'MERGED')::int merged, count(*) filter (where screening_status = 'unscreened')::int unscreened,
        count(*) filter (where quality_score is null)::int "notCleansed", round(avg(quality_score))::int "avgScore",
        (select count(*)::int from data_duplicate_groups g where g.project_id = ${id} and g.status = 'open') "openDuplicateGroups",
        (select count(*)::int from data_enrichment_results e where e.project_id = ${id} and e.status in ('pending','unresolved')) "pendingEnrichment"
      from data_records where project_id = ${id}`);
    const imports = await this.db.select({ id: dataImports.id, fileName: dataImports.fileName, status: dataImports.status, format: dataImports.format, totalRows: dataImports.totalRows, parsedRows: dataImports.parsedRows, errorRows: dataImports.errorRows, createdAt: dataImports.createdAt, fileSize: dataImports.fileSize }).from(dataImports).where(eq(dataImports.projectId, id)).orderBy(desc(dataImports.createdAt));
    const jobs = await this.db.select().from(dataJobs).where(eq(dataJobs.projectId, id)).orderBy(desc(dataJobs.createdAt)).limit(30);
    const profile = (await this.db.select().from(dataProfiles).where(eq(dataProfiles.projectId, id)).orderBy(desc(dataProfiles.createdAt)).limit(1))[0] ?? null;
    const client = p.clientId ? (await this.db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.id, p.clientId)))[0] : null;
    const campaign = p.campaignId ? (await this.db.select({ id: campaigns.id, code: campaigns.code, name: campaigns.name, status: campaigns.status }).from(campaigns).where(eq(campaigns.id, p.campaignId)))[0] : null;
    const rv = (await this.db.select({ id: dataRuleVersions.id, versionNo: dataRuleVersions.versionNo, ruleSet: dataRuleSets.name }).from(dataRuleVersions).innerJoin(dataRuleSets, eq(dataRuleSets.id, dataRuleVersions.ruleSetId)).where(eq(dataRuleVersions.id, p.ruleVersionId)))[0];
    const owner = (await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, p.createdBy)))[0];
    return { ...p, owner: owner?.fullName, client, campaign, ruleVersion: rv, rules: { checks: rules.checks, scoring: rules.scoring, dedupe: rules.dedupe, requiredFields: rules.requiredFields, enrichment: rules.enrichment }, stats, imports, jobs, profile, canManage: p.createdBy === me.id || can(me, 'data_intelligence.projects.manage') };
  }

  @Patch('projects/:id')
  @RequirePermissions('data_intelligence.view')
  async updateProject(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dataProjectUpdateSchema)) b: z.infer<typeof dataProjectUpdateSchema>) {
    const p = await loadProject(this.db, me, id, { manage: true });
    if (b.ruleVersionId && !(await rows(this.db, sql`select 1 from data_rule_versions where id = ${b.ruleVersionId} and tenant_id = ${me.tenantId}`)).length) throw notFound('Rule version');
    const [u] = await this.db.update(dataProjects).set({ ...(b.name ? { name: b.name } : {}), ...(b.description !== undefined ? { description: b.description } : {}), ...(b.ruleVersionId ? { ruleVersionId: b.ruleVersionId } : {}), ...(b.clientId !== undefined ? { clientId: b.clientId } : {}), updatedAt: new Date() }).where(eq(dataProjects.id, id)).returning();
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.project.update', entityType: 'data_project', entityId: id, before: { name: p.name, ruleVersionId: p.ruleVersionId }, after: b });
    return u;
  }

  @Post('projects/:id/archive')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.view')
  async archive(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadProject(this.db, me, id, { manage: true });
    const running = await rows(this.db, sql`select 1 from data_jobs where project_id = ${id} and status in ('queued','running')`);
    if (running.length) throw new AppError('JOBS_RUNNING', 'Wait for running jobs to finish or cancel them first');
    await this.db.update(dataProjects).set({ status: 'archived', archivedAt: new Date(), updatedAt: new Date() }).where(eq(dataProjects.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.project.archive', entityType: 'data_project', entityId: id });
    return { ok: true };
  }

  /* ---------------- Imports ---------------- */

  @Post('imports')
  @RequirePermissions('data_intelligence.import')
  @UseInterceptors(FileInterceptor('file', diceUpload))
  async upload(@CurrentUser() me: RequestUser, @UploadedFile() file: Express.Multer.File, @Body() raw: Record<string, string>) {
    if (!file) throw new AppError('NO_FILE', 'Attach a CSV, XLSX or JSON file');
    try {
      const projectId = z.string().uuid().parse(raw.projectId);
      const p = await loadProject(this.db, me, projectId, { manage: false });
      if (p.status !== 'active') throw new AppError('PROJECT_ARCHIVED', 'This project is archived');
      const det = await detectFile(file.path, file.originalname);
      const sha = await sha256File(file.path);
      const dupe = await rows<{ id: string; file_name: string; created_at: Date }>(this.db, sql`select id, file_name, created_at from data_imports where project_id = ${projectId} and file_sha256 = ${sha} and status not in ('failed','cancelled')`);
      if (dupe.length) throw new AppError('DUPLICATE_IMPORT', `This exact file was already imported into this project as "${dupe[0].file_name}"`, 409, { importId: dupe[0].id });
      const sheet = det.format === 'xlsx' ? (raw.sheetName && det.sheetNames.includes(raw.sheetName) ? raw.sheetName : det.sheetNames[0] ?? null) : null;
      const reader = await openTable(() => localStream(file.path), det, sheet);
      const preview: Array<Record<string, string>> = [];
      for await (const r of reader.rows) {
        preview.push(r.cells);
        if (preview.length >= 100) break;
      }
      await reader.rows.return?.(undefined as never);
      if (!reader.headers.length) throw new AppError('FILE_EMPTY', 'No columns were found in the file');
      let mapping: Record<string, string> = {};
      let customFields: Record<string, string> = {};
      if (raw.templateId) {
        const t = (await this.db.select().from(dataMappingTemplates).where(and(eq(dataMappingTemplates.id, raw.templateId), eq(dataMappingTemplates.tenantId, me.tenantId))))[0];
        if (!t) throw notFound('Mapping template');
        for (const [h, f] of Object.entries(t.mapping as Record<string, string>)) if (reader.headers.includes(h)) mapping[h] = f;
        for (const [h, f] of Object.entries(t.customFields as Record<string, string>)) if (reader.headers.includes(h)) customFields[h] = f;
      }
      for (const h of reader.headers) if (!mapping[h] && !customFields[h]) {
        const k = matchHeader(h, ALIASES);
        if (k && !Object.values(mapping).includes(k)) mapping[h] = k;
      }
      const ext = det.format === 'ndjson' ? 'ndjson' : det.format;
      const key = this.storage.newKey('data-imports', ext);
      await this.storage.putFile(key, file.path, contentTypeFor(det.format));
      const id = uuidv7();
      const [imp] = await this.db.insert(dataImports).values({
        id, tenantId: me.tenantId, projectId, fileName: file.originalname.slice(0, 200), fileKey: key, fileSha256: sha, fileSize: file.size, format: det.format, encoding: det.encoding,
        delimiter: det.delimiter, sheetNames: det.sheetNames, sheetName: sheet, headers: reader.headers, preview, mapping, customFields, createdBy: me.id,
      }).returning();
      await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.import.upload', entityType: 'data_import', entityId: id, summary: `${file.originalname} (${det.format}, ${Math.round(file.size / 1024)} KB) into ${p.code}`, after: { sha256: sha } });
      return this.importView(me, imp);
    } finally {
      await fs.rm(file.path, { force: true });
    }
  }

  private importView(me: RequestUser, imp: typeof dataImports.$inferSelect) {
    const mapped = new Set(Object.values(imp.mapping as Record<string, string>));
    return {
      ...imp, fileKey: undefined, preview: (imp.preview as Array<Record<string, unknown>>).map((r) => maskRaw(me, r)),
      fields: SYSTEM_FIELDS.map((f) => ({ key: f.key, label: f.label, category: f.category, pii: !!f.pii })),
      mandatory: { hasIdentity: ['business_email', 'direct_phone', 'mobile_phone', 'linkedin_url'].some((k) => mapped.has(k)) || ((mapped.has('last_name') || mapped.has('full_name')) && mapped.has('company_name')), missingRecommended: ['first_name', 'last_name', 'business_email', 'company_name', 'job_title', 'country'].filter((k) => !mapped.has(k)) },
    };
  }

  @Get('imports')
  @RequirePermissions('data_intelligence.view')
  async imports(@CurrentUser() me: RequestUser, @Query('projectId') projectId?: string) {
    const cond = projectId ? sql` and i.project_id = ${projectId}` : sql``;
    return rows(this.db, sql`
      select i.id, i.file_name "fileName", i.format, i.status, i.total_rows "totalRows", i.parsed_rows "parsedRows", i.error_rows "errorRows", i.file_size "fileSize", i.created_at "createdAt", i.parsed_at "parsedAt",
        p.id "projectId", p.code "projectCode", p.name "projectName", u.full_name "by"
      from data_imports i join data_projects p on p.id = i.project_id join users u on u.id = i.created_by
      where ${projectScopeSql(me)}${cond} order by i.created_at desc limit 200`);
  }

  private async loadImport(me: RequestUser, id: string) {
    const imp = (await this.db.select().from(dataImports).where(and(eq(dataImports.id, id), eq(dataImports.tenantId, me.tenantId))))[0];
    if (!imp) throw notFound('Import');
    const p = await loadProject(this.db, me, imp.projectId);
    return { imp, p };
  }

  @Get('imports/:id')
  @RequirePermissions('data_intelligence.view')
  async importJob(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const { imp } = await this.loadImport(me, id);
    const jobs = await this.db.select().from(dataJobs).where(eq(dataJobs.importId, id)).orderBy(desc(dataJobs.createdAt));
    const templates = await this.db.select({ id: dataMappingTemplates.id, name: dataMappingTemplates.name, clientId: dataMappingTemplates.clientId }).from(dataMappingTemplates).where(eq(dataMappingTemplates.tenantId, me.tenantId)).orderBy(asc(dataMappingTemplates.name));
    return { ...this.importView(me, imp), jobs, templates };
  }

  @Post('imports/:id/sheet')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.mapping.manage')
  async chooseSheet(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ sheetName: z.string().max(100) }))) b: { sheetName: string }) {
    const { imp } = await this.loadImport(me, id);
    if (imp.status !== 'uploaded') throw new AppError('IMPORT_STARTED', 'The sheet can only be changed before processing');
    if (!(imp.sheetNames as string[]).includes(b.sheetName)) throw new AppError('UNKNOWN_SHEET', 'No sheet with that name');
    const det: Detection = { format: imp.format as Detection['format'], encoding: imp.encoding, delimiter: imp.delimiter, sheetNames: imp.sheetNames as string[] };
    const reader = await openTable(() => this.storage.getStream(imp.fileKey), det, b.sheetName);
    const preview: Array<Record<string, string>> = [];
    for await (const r of reader.rows) {
      preview.push(r.cells);
      if (preview.length >= 100) break;
    }
    const mapping: Record<string, string> = {};
    for (const h of reader.headers) {
      const k = matchHeader(h, ALIASES);
      if (k && !Object.values(mapping).includes(k)) mapping[h] = k;
    }
    const [u] = await this.db.update(dataImports).set({ sheetName: b.sheetName, headers: reader.headers, preview, mapping, customFields: {} }).where(eq(dataImports.id, id)).returning();
    return this.importView(me, u);
  }

  @Post('imports/:id/map')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.mapping.manage')
  async map(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dataImportMapSchema)) b: z.infer<typeof dataImportMapSchema>) {
    const { imp, p } = await this.loadImport(me, id);
    if (imp.status !== 'uploaded') throw new AppError('IMPORT_STARTED', 'Mapping can only change before processing');
    const headers = imp.headers as string[];
    for (const [h, f] of Object.entries(b.mapping)) {
      if (!headers.includes(h)) throw new AppError('UNKNOWN_HEADER', `Column "${h}" is not in the file`);
      if (!FIELD_KEYS.has(f)) throw new AppError('UNKNOWN_FIELD', `"${f}" is not a Leadsmatics field`);
    }
    for (const h of Object.keys(b.customFields ?? {})) {
      if (!headers.includes(h)) throw new AppError('UNKNOWN_HEADER', `Column "${h}" is not in the file`);
      if (b.mapping[h]) throw new AppError('DOUBLE_MAPPING', `Column "${h}" is mapped to a field and a custom field`);
    }
    const mapped = new Set(Object.values(b.mapping));
    const hasIdentity = ['business_email', 'direct_phone', 'mobile_phone', 'linkedin_url'].some((k) => mapped.has(k)) || ((mapped.has('last_name') || mapped.has('full_name')) && mapped.has('company_name'));
    if (!hasIdentity) throw new AppError('NO_IDENTITY', 'Map at least one identifying column: email, a phone, LinkedIn, or a name together with the company');
    const [u] = await this.db.update(dataImports).set({ mapping: b.mapping, customFields: b.customFields ?? {} }).where(eq(dataImports.id, id)).returning();
    if (b.saveTemplate) {
      await this.db.insert(dataMappingTemplates).values({ id: uuidv7(), tenantId: me.tenantId, clientId: b.saveTemplate.clientId ?? p.clientId ?? null, name: b.saveTemplate.name, mapping: b.mapping, customFields: b.customFields ?? {}, createdBy: me.id })
        .onConflictDoUpdate({ target: [dataMappingTemplates.tenantId, dataMappingTemplates.name], set: { mapping: b.mapping, customFields: b.customFields ?? {} } });
    }
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.import.map', entityType: 'data_import', entityId: id, summary: `${Object.keys(b.mapping).length} columns mapped${b.saveTemplate ? `, template "${b.saveTemplate.name}" saved` : ''}` });
    return this.importView(me, u);
  }

  @Post('imports/:id/process')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.import')
  async process(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const { imp } = await this.loadImport(me, id);
    if (!['uploaded', 'failed'].includes(imp.status)) throw new AppError('IMPORT_STARTED', `This import is ${imp.status}`);
    if (!Object.keys(imp.mapping as object).length) throw new AppError('NOT_MAPPED', 'Map the columns first');
    const job = await this.jobs.create({ tenantId: me.tenantId, projectId: imp.projectId, importId: id, type: 'import', requestedBy: me.id, idempotencyKey: `import:${id}` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.import.process', entityType: 'data_import', entityId: id, summary: imp.fileName });
    return job;
  }

  @Post('imports/:id/profile')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.cleanse.run')
  async profileImport(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const { imp } = await this.loadImport(me, id);
    if (imp.status !== 'parsed') throw new AppError('NOT_PARSED', 'Process the import before profiling it');
    return this.jobs.create({ tenantId: me.tenantId, projectId: imp.projectId, importId: id, type: 'profile', requestedBy: me.id, idempotencyKey: `profile:${id}:${Date.now()}` });
  }

  @Post('imports/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.import')
  async cancelImport(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const { imp } = await this.loadImport(me, id);
    if (!['uploaded', 'parsing', 'failed'].includes(imp.status)) throw new AppError('NOT_CANCELLABLE', 'Only imports that have not finished parsing can be cancelled');
    const running = await this.db.select().from(dataJobs).where(and(eq(dataJobs.importId, id), sql`${dataJobs.status} in ('queued','running')`));
    for (const j of running) await this.jobs.cancel(me.tenantId, j.id, me.id);
    // Rows parsed so far were never processed further; they are removed so a re-upload starts clean.
    await this.db.execute(sql`delete from data_records where import_id = ${id} and state = 'IMPORTED'`);
    await this.db.update(dataImports).set({ status: 'cancelled' }).where(eq(dataImports.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.import.cancel', entityType: 'data_import', entityId: id, summary: imp.fileName });
    return { ok: true };
  }

  @Get('mapping-templates')
  @RequirePermissions('data_intelligence.view')
  async templates(@CurrentUser() me: RequestUser) {
    return this.db.select().from(dataMappingTemplates).where(eq(dataMappingTemplates.tenantId, me.tenantId)).orderBy(asc(dataMappingTemplates.name));
  }

  /* ---------------- Jobs ---------------- */

  @Post('jobs')
  @RequirePermissions('data_intelligence.view')
  async createJob(@CurrentUser() me: RequestUser, @Body(new ZodPipe(dataJobCreateSchema)) b: z.infer<typeof dataJobCreateSchema>) {
    const perm = JOB_PERMS[b.type];
    if (!can(me, perm)) throw new ForbiddenException(`You need ${perm} to run ${b.type}`);
    const p = await loadProject(this.db, me, b.projectId);
    if (p.status !== 'active') throw new AppError('PROJECT_ARCHIVED', 'This project is archived');
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from data_records where project_id = ${p.id}`);
    if (!n) throw new AppError('NO_RECORDS', 'Import data into the project first');
    const busy = await rows<{ type: string }>(this.db, sql`select type from data_jobs where project_id = ${p.id} and status in ('queued','running') and type <> 'export'`);
    if (busy.length) throw new AppError('JOB_RUNNING', `A ${busy[0].type} job is already running for this project`, 409);
    const job = await this.jobs.create({ tenantId: me.tenantId, projectId: p.id, importId: b.importId ?? null, type: b.type as DataJobType, options: b.options ?? {}, requestedBy: me.id, idempotencyKey: `${b.type}:${p.id}:${Date.now()}` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: `data.job.${b.type}`, entityType: 'data_project', entityId: p.id, summary: `${b.type} queued for ${p.code}` });
    return job;
  }

  @Get('jobs')
  @RequirePermissions('data_intelligence.view')
  async listJobs(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid().optional(), status: z.string().optional(), type: z.string().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }))) q: { projectId?: string; status?: string; type?: string; page: number; pageSize: number }) {
    await this.jobs.recoverOrphans(me.tenantId);
    const conds = [projectScopeSql(me)];
    if (q.projectId) conds.push(sql`j.project_id = ${q.projectId}`);
    if (q.status) conds.push(sql`j.status = ${q.status}`);
    if (q.type) conds.push(sql`j.type = ${q.type}`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_jobs j join data_projects p on p.id = j.project_id where ${where}`);
    const list = await rows(this.db, sql`
      select j.id, j.type, j.status, j.processed, j.total, j.failed, j.attempts, j.error, j.result, j.created_at "createdAt", j.started_at "startedAt", j.finished_at "finishedAt",
        p.id "projectId", p.code "projectCode", p.name "projectName", u.full_name "requestedBy", i.file_name "fileName"
      from data_jobs j join data_projects p on p.id = j.project_id left join users u on u.id = j.requested_by left join data_imports i on i.id = j.import_id
      where ${where} order by j.created_at desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list, total, q.page, q.pageSize);
  }

  @Get('jobs/:id')
  @RequirePermissions('data_intelligence.view')
  async job(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = (await this.db.select().from(dataJobs).where(and(eq(dataJobs.id, id), eq(dataJobs.tenantId, me.tenantId))))[0];
    if (!j) throw notFound('Job');
    if (j.projectId) await loadProject(this.db, me, j.projectId);
    const events = await this.db.select().from(dataJobEvents).where(eq(dataJobEvents.jobId, id)).orderBy(asc(dataJobEvents.id)).limit(500);
    return { ...j, events };
  }

  @Get('jobs/:id/results')
  @RequirePermissions('data_intelligence.view')
  async jobResults(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = await this.job(me, id);
    return { id: j.id, type: j.type, status: j.status, result: j.result, processed: j.processed, total: j.total, failed: j.failed, error: j.error };
  }

  @Post('jobs/:id/retry')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.view')
  async retry(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = await this.job(me, id);
    const perm = j.type === 'import' ? 'data_intelligence.import' : j.type === 'export' ? 'data_intelligence.export' : j.type === 'promote' ? 'data_intelligence.qc.approve' : JOB_PERMS[j.type];
    if (!can(me, perm as PermissionKey)) throw new ForbiddenException('You cannot retry this job');
    await this.jobs.retry(me.tenantId, id, me.id);
    return { ok: true };
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('data_intelligence.view')
  async cancel(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const j = await this.job(me, id);
    if (j.requestedBy !== me.id && !can(me, 'data_intelligence.projects.manage')) throw new ForbiddenException('Only the requester or a project manager can cancel');
    await this.jobs.cancel(me.tenantId, id, me.id);
    return { ok: true };
  }

  /* ---------------- Records ---------------- */

  @Get('records')
  @RequirePermissions('data_intelligence.view')
  async records(@CurrentUser() me: RequestUser, @Query(new ZodPipe(dataRecordListSchema)) q: z.infer<typeof dataRecordListSchema>) {
    const conds = [sql`r.project_id in (select p.id from data_projects p where ${projectScopeSql(me)})`];
    if (q.projectId) conds.push(sql`r.project_id = ${q.projectId}`);
    if (q.importId) conds.push(sql`r.import_id = ${q.importId}`);
    if (q.state) conds.push(sql`r.state in (${sql.join(q.state.split(',').map((s) => sql`${s}`), sql`, `)})`);
    if (q.emailStatus) conds.push(sql`r.email_status = ${q.emailStatus}`);
    if (q.phoneStatus) conds.push(sql`r.phone_status = ${q.phoneStatus}`);
    if (q.screening) conds.push(sql`r.screening_status = ${q.screening}`);
    if (q.grade) conds.push(sql`r.grade = ${q.grade}`);
    if (q.issue) conds.push(sql`exists (select 1 from data_issues di where di.record_id = r.id and di.code = ${q.issue} and di.status = 'open')`);
    if (q.q) {
      const like = '%' + q.q.toLowerCase() + '%';
      conds.push(can(me, 'leads.pii')
        ? sql`(r.email_norm like ${like} or r.last_key like ${like.replace(/[^a-z0-9%]/g, '')} or r.company_key like ${like} or r.company_domain like ${like})`
        : sql`(r.last_key like ${like.replace(/[^a-z0-9%]/g, '')} or r.company_key like ${like} or r.company_domain like ${like})`);
    }
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from data_records r where ${where}`);
    const list = await rows<Record<string, unknown>>(this.db, sql`
      select r.id, r.project_id "projectId", r.row_no "rowNo", r.state, r.current, r.email_status "emailStatus", r.phone_status "phoneStatus", r.quality_score "qualityScore", r.grade,
        r.screening_status "screeningStatus", r.enrichment_status "enrichmentStatus", r.dup_status "dupStatus", r.qc_status "qcStatus", r.issue_count "issueCount",
        r.error_issue_count "errorIssueCount", r.updated_at "updatedAt", p.code "projectCode"
      from data_records r join data_projects p on p.id = r.project_id where ${where} order by r.import_id, r.row_no limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list.map((r) => ({ ...r, current: maskValues(me, r.current as Record<string, unknown>) })), total, q.page, q.pageSize);
  }

  @Get('records/:id')
  @RequirePermissions('data_intelligence.view')
  async record(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.db.select().from(dataRecords).where(and(eq(dataRecords.id, id), eq(dataRecords.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Record');
    const p = await loadProject(this.db, me, r.projectId);
    const rules = await rulesFor(this.db, p.ruleVersionId);
    const issues = await rows(this.db, sql`select id, field, code, severity, message, suggestion, status from data_issues where record_id = ${id} order by case severity when 'error' then 0 when 'warning' then 1 else 2 end, id`);
    const provenance = await rows(this.db, sql`select v.id, v.field, v.previous_value "previousValue", v.new_value "newValue", v.origin, v.ref_id "refId", v.provider, v.confidence, v.created_at "createdAt", u.full_name actor from data_field_provenance v left join users u on u.id = v.actor_id where v.record_id = ${id} order by v.id desc limit 200`);
    const screenings = await rows(this.db, sql`select id, stage, result, matches, created_at "createdAt" from data_screenings where record_id = ${id} order by id desc limit 50`);
    const qc = await rows(this.db, sql`select q.id, q.decision, q.comment, q.reason, q.created_at "createdAt", u.full_name reviewer from data_qc_reviews q join users u on u.id = q.reviewer_id where q.record_id = ${id} order by q.created_at desc`);
    const enrichment = await this.db.select().from(dataEnrichmentResults).where(eq(dataEnrichmentResults.recordId, id)).orderBy(desc(dataEnrichmentResults.createdAt));
    const corrections = await rows(this.db, sql`select c.id, c.field, c.old_value "oldValue", c.new_value "newValue", c.source, c.reason, c.status, c.ai_model "aiModel", c.created_at "createdAt", u.full_name "proposedBy" from data_corrections c left join users u on u.id = c.proposed_by where c.record_id = ${id} order by c.created_at desc`);
    const groups = await rows(this.db, sql`select g.id, g.level, g.band, g.confidence, g.status, g.resolution from data_duplicate_groups g join data_duplicate_members m on m.group_id = g.id where m.record_id = ${id}`);
    const imp = (await this.db.select({ fileName: dataImports.fileName, createdAt: dataImports.createdAt, sha256: dataImports.fileSha256 }).from(dataImports).where(eq(dataImports.id, r.importId)))[0];
    const mask = (v: unknown) => maskValues(me, v as Record<string, unknown>);
    return {
      id: r.id, projectId: r.projectId, projectCode: p.code, rowNo: r.rowNo, state: r.state, import: imp,
      raw: maskRaw(me, r.raw as Record<string, unknown>), source: mask(r.source), std: mask(r.std), current: mask(r.current), extra: r.extra, overrides: r.overrides,
      checks: r.checks, emailStatus: r.emailStatus, phoneStatus: r.phoneStatus, qualityScore: r.qualityScore, grade: r.grade, scoreBreakdown: r.scoreBreakdown,
      verificationConfidence: r.verificationConfidence === null ? null : num(r.verificationConfidence), enrichmentCompleteness: r.enrichmentCompleteness === null ? null : num(r.enrichmentCompleteness),
      enrichmentStatus: r.enrichmentStatus, screeningStatus: r.screeningStatus, screenedAt: r.screenedAt, dupStatus: r.dupStatus, duplicateOfId: r.duplicateOfId, qcStatus: r.qcStatus,
      contactId: r.contactId, leadId: r.leadId, readiness: readiness(r, rules), exceptions: exceptionsOf(r, rules),
      issues, provenance, screenings, qcReviews: qc, enrichment: enrichment.map((e) => ({ ...e, confidence: num(e.confidence), candidateValue: e.candidateValue, previousValue: e.previousValue })), corrections, duplicateGroups: groups,
    };
  }

  @Post('corrections')
  @RequirePermissions('data_intelligence.view')
  async proposeCorrection(@CurrentUser() me: RequestUser, @Body(new ZodPipe(correctionCreateSchema)) b: z.infer<typeof correctionCreateSchema>) {
    if (!can(me, 'data_intelligence.qc.review') && !can(me, 'data_intelligence.cleanse.run')) throw new ForbiddenException('You cannot propose corrections');
    const r = (await this.db.select().from(dataRecords).where(and(eq(dataRecords.id, b.recordId), eq(dataRecords.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Record');
    await loadProject(this.db, me, r.projectId);
    if (['EXPORTED', 'PROMOTED', 'MERGED'].includes(r.state)) throw new AppError('RECORD_LOCKED', 'Exported, promoted or merged records cannot change');
    if (!FIELD_KEYS.has(b.field) && !['company_domain'].includes(b.field)) throw new AppError('UNKNOWN_FIELD', `"${b.field}" is not a Leadsmatics field`);
    const old = (r.current as Record<string, unknown>)[b.field];
    const id = uuidv7();
    await this.db.insert(dataCorrections).values({ id, tenantId: me.tenantId, projectId: r.projectId, recordId: r.id, field: b.field, oldValue: old === null || old === undefined ? null : String(old), newValue: b.value, source: 'manual', reason: b.reason ?? null, proposedBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.correction.propose', entityType: 'data_record', entityId: r.id, summary: `${b.field} correction proposed` });
    return { id };
  }

  /* ---------------- Rules ---------------- */

  @Get('rules')
  @RequirePermissions('data_intelligence.view')
  async rules(@CurrentUser() me: RequestUser) {
    await defaultRuleVersion(this.db, me.tenantId, me.id);
    const sets = await this.db.select().from(dataRuleSets).where(eq(dataRuleSets.tenantId, me.tenantId)).orderBy(desc(dataRuleSets.isDefault), asc(dataRuleSets.name));
    const versions = await rows(this.db, sql`select v.id, v.rule_set_id "ruleSetId", v.version_no "versionNo", v.note, v.created_at "createdAt", u.full_name "createdBy",
      (select count(*)::int from data_projects p where p.rule_version_id = v.id) projects from data_rule_versions v left join users u on u.id = v.created_by where v.tenant_id = ${me.tenantId} order by v.version_no desc`);
    return { sets, versions };
  }

  @Get('rules/versions/:id')
  @RequirePermissions('data_intelligence.view')
  async ruleVersion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const v = (await this.db.select().from(dataRuleVersions).where(and(eq(dataRuleVersions.id, id), eq(dataRuleVersions.tenantId, me.tenantId))))[0];
    if (!v) throw notFound('Rule version');
    return { ...v, resolved: resolveRules(v.content) };
  }

  /** Rule versions are immutable: editing creates a new version; projects move to it explicitly. */
  @Post('rules/versions')
  @RequirePermissions('data_intelligence.rules.manage')
  async createRuleVersion(@CurrentUser() me: RequestUser, @Body(new ZodPipe(ruleVersionCreateSchema)) b: z.infer<typeof ruleVersionCreateSchema>) {
    const resolved = resolveRules(b.content);
    const s = resolved.scoring;
    if (Object.values(s.weights).some((w) => typeof w !== 'number' || w < 0 || w > 100)) throw new AppError('INVALID_RULES', 'Weights must be between 0 and 100');
    if (!(s.grades.excellent > s.grades.good && s.grades.good > s.grades.needsImprovement)) throw new AppError('INVALID_RULES', 'Grade thresholds must decrease: excellent > good > needs improvement');
    if (!(resolved.dedupe.strongMin > resolved.dedupe.reviewMin && resolved.dedupe.reviewMin >= 0.5 && resolved.dedupe.strongMin <= 1)) throw new AppError('INVALID_RULES', 'Duplicate thresholds must satisfy 0.5 ≤ review < strong ≤ 1');
    for (const list of [resolved.dictionaries.titles.seniority, resolved.dictionaries.titles.department, resolved.dictionaries.titles.jobFunction]) {
      for (const r of list) {
        try {
          new RegExp(r.pattern, 'i');
        } catch {
          throw new AppError('INVALID_RULES', `Invalid pattern: ${r.pattern}`);
        }
      }
    }
    const setId = b.ruleSetId ?? (await rows<{ id: string }>(this.db, sql`select id from data_rule_sets where tenant_id = ${me.tenantId} and is_default`))[0]?.id ?? null;
    let ruleSetId = setId;
    if (b.name) {
      ruleSetId = uuidv7();
      await this.db.insert(dataRuleSets).values({ id: ruleSetId, tenantId: me.tenantId, name: b.name, createdBy: me.id });
    } else if (!ruleSetId || !(await rows(this.db, sql`select 1 from data_rule_sets where id = ${ruleSetId} and tenant_id = ${me.tenantId}`)).length) throw notFound('Rule set');
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select coalesce(max(version_no), 0)::int n from data_rule_versions where rule_set_id = ${ruleSetId}`);
    const id = uuidv7();
    await this.db.insert(dataRuleVersions).values({ id, tenantId: me.tenantId, ruleSetId: ruleSetId!, versionNo: n + 1, content: resolved as unknown as Record<string, unknown>, note: b.note ?? null, createdBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'data.rules.version', entityType: 'data_rule_version', entityId: id, summary: `version ${n + 1}${b.note ? `: ${b.note}` : ''}` });
    return { id, versionNo: n + 1 };
  }

  /* ---------------- Reports ---------------- */

  @Get('reports')
  @RequirePermissions('data_intelligence.view')
  async reports(@CurrentUser() me: RequestUser, @Query('projectId', ParseUUIDPipe) projectId: string) {
    const p = await loadProject(this.db, me, projectId);
    const rules = await rulesFor(this.db, p.ruleVersionId);
    const fields = ['first_name', 'last_name', 'business_email', 'direct_phone', 'mobile_phone', 'job_title', 'seniority', 'department', 'company_name', 'company_domain', 'industry', 'employee_size', 'revenue_range', 'country', 'state', 'city'];
    const completeness = [];
    for (const f of fields) {
      const [c] = await rows<{ before: number; after: number; total: number }>(this.db, sql`select count(*) filter (where coalesce(source->>${f}, '') <> '')::int before, count(*) filter (where coalesce(current->>${f}, '') <> '')::int after, count(*)::int total from data_records where project_id = ${projectId} and state <> 'MERGED'`);
      completeness.push({ field: f, label: SYSTEM_FIELDS.find((x) => x.key === f)?.label ?? f, before: c.total ? c.before / c.total : 0, after: c.total ? c.after / c.total : 0 });
    }
    const [q] = await rows<Record<string, number>>(this.db, sql`select count(*)::int total, count(*) filter (where state = 'MERGED')::int merged,
      count(*) filter (where dup_status = 'duplicate')::int duplicates, count(*) filter (where dup_status = 'candidate')::int candidates,
      count(*) filter (where email_status in ('INVALID','DISPOSABLE'))::int invalid_email, count(*) filter (where phone_status = 'INVALID')::int invalid_phone,
      count(*) filter (where error_issue_count > 0)::int with_errors, count(*) filter (where screening_status = 'suppressed')::int suppressed, count(*) filter (where screening_status = 'dnc')::int dnc,
      count(*) filter (where screening_status = 'unscreened')::int unscreened, count(*) filter (where state in ('EXPORT_READY','EXPORTED','PROMOTED'))::int ready,
      round(avg(quality_score))::int avg_score from data_records where project_id = ${projectId}`);
    const emailStatus = await rows(this.db, sql`select coalesce(email_status, 'NOT_CHECKED') status, count(*)::int n from data_records where project_id = ${projectId} group by 1 order by 2 desc`);
    const phoneStatus = await rows(this.db, sql`select coalesce(phone_status, 'NOT_CHECKED') status, count(*)::int n from data_records where project_id = ${projectId} group by 1 order by 2 desc`);
    const grades = await rows(this.db, sql`select coalesce(grade, 'Not scored') grade, count(*)::int n from data_records where project_id = ${projectId} group by 1`);
    const issues = await rows(this.db, sql`select code, severity, count(*)::int n from data_issues where project_id = ${projectId} and status = 'open' group by 1, 2 order by 3 desc limit 20`);
    const enrichment = await rows(this.db, sql`select provider_key provider, status, count(*)::int n from data_enrichment_results where project_id = ${projectId} group by 1, 2 order by 1, 2`);
    const screening = await rows(this.db, sql`select stage, result, count(*)::int n from data_screenings where project_id = ${projectId} group by 1, 2 order by 1, 2`);
    const readinessReasons = await rows(this.db, sql`select reason, count(*)::int n from (
        select unnest(array_remove(array[
          case when screening_status <> 'clear' then 'compliance: ' || screening_status end,
          case when qc_status <> 'approved' then 'not QC-approved' end,
          case when dup_status in ('duplicate','merged') then 'duplicate' end,
          case when coalesce(quality_score, 0) < ${rules.scoring.campaignReadyMin} then 'quality score below minimum' end], null)) reason
        from data_records where project_id = ${projectId} and state not in ('MERGED','PROMOTED','EXPORTED','EXPORT_READY')) x group by 1 order by 2 desc`);
    const firstProfile = (await this.db.select().from(dataProfiles).where(eq(dataProfiles.projectId, projectId)).orderBy(asc(dataProfiles.createdAt)).limit(1))[0];
    return { project: { id: p.id, code: p.code, name: p.name }, summary: q, completeness, emailStatus, phoneStatus, grades, issues, enrichment, screening, readinessReasons, profileAtImport: firstProfile?.profile ?? null };
  }

  /* ---------------- Standardisation ---------------- */

  /** Per field: how many values standardisation changed, with masked before/after samples. Source values are never modified. */
  @Get('standardization')
  @RequirePermissions('data_intelligence.view')
  async standardization(@CurrentUser() me: RequestUser, @Query('projectId', ParseUUIDPipe) projectId: string) {
    await loadProject(this.db, me, projectId);
    const fields = ['first_name', 'last_name', 'business_email', 'direct_phone', 'mobile_phone', 'job_title', 'seniority', 'department', 'job_function', 'company_name', 'company_website', 'company_domain', 'industry', 'employee_size', 'revenue_range', 'country', 'state', 'city', 'postal_code', 'linkedin_url'];
    const out = [];
    for (const f of fields) {
      const [c] = await rows<{ present: number; changed: number; derived: number }>(this.db, sql`select
          count(*) filter (where coalesce(source->>${f}, '') <> '')::int present,
          count(*) filter (where coalesce(source->>${f}, '') <> '' and coalesce(std->>${f}, '') <> '' and source->>${f} <> std->>${f})::int changed,
          count(*) filter (where coalesce(source->>${f}, '') = '' and coalesce(std->>${f}, '') <> '')::int derived
        from data_records where project_id = ${projectId} and state <> 'MERGED'`);
      if (!c.present && !c.derived) continue;
      const samples = await rows<{ id: string; before: string | null; after: string | null }>(this.db, sql`select id, source->>${f} before, std->>${f} after from data_records
        where project_id = ${projectId} and state <> 'MERGED' and coalesce(std->>${f}, '') <> '' and coalesce(source->>${f}, '') is distinct from std->>${f} order by row_no limit 6`);
      const pii = ['business_email', 'direct_phone', 'mobile_phone', 'linkedin_url'].includes(f) && !can(me, 'leads.pii');
      const mask = (v: string | null) => (v && pii ? maskValues(me, { [f]: v })[f] as string : v);
      out.push({ field: f, label: SYSTEM_FIELDS.find((x) => x.key === f)?.label ?? f, ...c, samples: samples.map((x) => ({ recordId: x.id, before: mask(x.before), after: mask(x.after) })) });
    }
    return out;
  }

  /* ---------------- Audit ---------------- */

  @Get('audit')
  @RequirePermissions('data_intelligence.audit.view')
  async auditTrail(@CurrentUser() me: RequestUser, @Query(new ZodPipe(z.object({ projectId: z.string().uuid().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }))) q: { projectId?: string; page: number; pageSize: number }) {
    if (q.projectId) await loadProject(this.db, me, q.projectId);
    const cond = q.projectId
      ? sql` and (a.entity_id = ${q.projectId} or a.entity_id in (select id::text from data_imports where project_id = ${q.projectId}) or a.entity_id in (select id::text from data_duplicate_groups where project_id = ${q.projectId}) or a.entity_id in (select id::text from data_records where project_id = ${q.projectId}))`
      : sql``;
    const where = sql`a.tenant_id = ${me.tenantId} and (a.action like 'data.%' or a.action like 'dnc.%' or a.action like 'suppression.%')${cond}`;
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from audit_logs a where ${where}`);
    const list = await rows(this.db, sql`select a.id, a.action, a.entity_type "entityType", a.entity_id "entityId", a.summary, a.occurred_at "occurredAt", u.full_name actor from audit_logs a left join users u on u.id = a.actor_id where ${where} order by a.id desc limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list, total, q.page, q.pageSize);
  }

  /* ---------------- Health ---------------- */

  @Get('health')
  @RequirePermissions('data_intelligence.view')
  async health(@CurrentUser() me: RequestUser) {
    const jobs = await rows(this.db, sql`select status, count(*)::int n from data_jobs where tenant_id = ${me.tenantId} group by 1`);
    const [oldest] = await rows<{ t: Date | null }>(this.db, sql`select min(created_at) t from data_jobs where tenant_id = ${me.tenantId} and status = 'queued'`);
    return { queueMode: config.redisUrl ? 'redis' : 'inline', jobs, oldestQueuedAt: oldest?.t ?? null, ai: { configured: !!config.dice.ollamaUrl, model: config.dice.ollamaUrl ? config.dice.ollamaModel : null } };
  }
}

