import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import {
  assetSchema,
  attachSchemaSchema,
  CampaignStatus,
  campaignCreateSchema,
  campaignUpdateSchema,
  CampaignType,
  DEFAULT_REQUIRED_FIELDS,
  lifecycleActionSchema,
  listQuerySchema,
  questionSchema,
  specSchema,
  SYSTEM_FIELDS,
} from '@leadsmatics/contracts';
import {
  campaignAssets,
  campaignEvents,
  campaignQuestions,
  campaigns,
  campaignSpecVersions,
  clients,
  Database,
  deliverySchemas,
  deliverySchemaVersions,
  fieldMappings,
  specAcknowledgments,
  users,
} from '@leadsmatics/db';
import {
  availableCampaignActions,
  CAMPAIGN_ACTIONS,
  CampaignAction,
  campaignMetrics,
  goLiveChecklist,
  healthScore,
  pacing,
  resolveCampaignTransition,
  unmappedMandatory,
  workflowForType,
} from '@leadsmatics/rules';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { allocatedUserIds, campaignCounts, CampaignRow, last7Approved, loadCampaign, usersWithPermission } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, clientIp, notFound, offset, paginate, today, ZodPipe } from '../common/http';
import { campaignScopeSql, maskCommercial } from '../common/scope';
import { audit, campaignEvent, nextCode, notify } from '../common/services';

const GROUPS: Record<string, CampaignStatus[]> = {
  active: ['live'],
  pending: ['pending_approval'],
  scheduled: ['approved', 'scheduled'],
  paused: ['paused'],
  completed: ['delivery_complete', 'reconciled'],
  archived: ['archived', 'cancelled'],
  draft: ['draft'],
};

const listSchema = listQuerySchema.extend({
  group: z.string().optional(),
  status: z.string().optional(),
  clientId: z.string().uuid().optional(),
  type: z.string().optional(),
});

const COMMERCIAL_FIELDS = ['cpl', 'budget', 'currency', 'billingModel', 'paymentTerms', 'contractedQuantity'] as const;
const EDITABLE: CampaignStatus[] = ['draft', 'pending_approval', 'approved', 'scheduled', 'live', 'paused'];

function toNumberFields<T extends Record<string, unknown>>(c: T) {
  return { ...c, cpl: num(c.cpl), budget: c.budget === null ? null : num(c.budget) };
}

@Controller('campaigns')
export class CampaignsController {
  constructor(@Inject(DB) private db: Database) {}

  @Get()
  @RequirePermissions('campaigns.view')
  async list(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const conds = [campaignScopeSql(me)];
    const statuses = q.status ? q.status.split(',') : q.group && GROUPS[q.group] ? GROUPS[q.group] : null;
    if (statuses) conds.push(sql`c.status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})`);
    else conds.push(sql`c.status not in ('archived','cancelled')`);
    if (q.clientId) conds.push(sql`c.client_id = ${q.clientId}`);
    if (q.type) conds.push(sql`c.type = ${q.type}`);
    if (q.q) conds.push(sql`(c.name ilike ${'%' + q.q + '%'} or c.code ilike ${'%' + q.q + '%'} or c.external_campaign_id ilike ${'%' + q.q + '%'})`);
    const where = sql.join(conds, sql` and `);
    const sortMap: Record<string, string> = { name: 'c.name', endsOn: 'c.ends_on', startsOn: 'c.starts_on', status: 'c.status', priority: 'c.priority', created: 'c.created_at' };
    const sortKey = q.sort?.replace(/^-/, '') ?? 'created';
    const orderBy = sql.raw(`${sortMap[sortKey] ?? 'c.created_at'} ${q.sort?.startsWith('-') || !q.sort ? 'desc' : 'asc'}`);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from campaigns c where ${where}`);
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select c.id, c.code, c.name, c.type, c.status, c.priority, c.starts_on, c.ends_on, c.target_quantity, c.cpl, c.currency,
            cl.name client_name, cl.id client_id, o.full_name owner_name, cm.full_name campaign_manager_name
          from campaigns c join clients cl on cl.id = c.client_id
          left join users o on o.id = c.owner_id left join users cm on cm.id = c.campaign_manager_id
          where ${where} order by ${orderBy} limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`,
    );
    const counts = await campaignCounts(this.db, list.map((r) => r.id as string));
    const items = list.map((r) => {
      const c = counts[r.id as string];
      const m = campaignMetrics({ targetQuantity: num(r.target_quantity), cpl: num(r.cpl), ...c });
      return maskCommercial(me, {
        id: r.id, code: r.code, name: r.name, type: r.type, status: r.status, priority: r.priority, startsOn: r.starts_on, endsOn: r.ends_on,
        clientId: r.client_id, clientName: r.client_name, ownerName: r.owner_name, campaignManagerName: r.campaign_manager_name,
        targetQuantity: num(r.target_quantity), cpl: num(r.cpl), currency: r.currency, counts: c,
        completionPct: m.completionPct, remaining: m.remaining, campaignValue: m.campaignValue, acceptedValue: m.acceptedValue,
      });
    });
    const groupCounts = await rows<{ status: string; n: number }>(this.db, sql`select c.status, count(*)::int n from campaigns c where ${campaignScopeSql(me)} group by c.status`);
    return { ...paginate(items, total, q.page, q.pageSize), statusCounts: Object.fromEntries(groupCounts.map((g) => [g.status, g.n])) };
  }

  @Get(':id')
  @RequirePermissions('campaigns.view')
  async get(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await loadCampaign(this.db, me, id);
    const client = (await this.db.select({ id: clients.id, name: clients.name, code: clients.code }).from(clients).where(eq(clients.id, c.clientId)))[0];
    const people = await rows<{ id: string; full_name: string }>(
      this.db,
      sql`select id, full_name from users where id in (${sql.join([c.ownerId, c.accountManagerId, c.campaignManagerId, c.operationsManagerId, c.createdBy].filter(Boolean).map((x) => sql`${x}::uuid`), sql`, `)})`,
    );
    const name = (uid: string | null) => people.find((p) => p.id === uid)?.full_name ?? null;
    const counts = (await campaignCounts(this.db, [id]))[id];
    const metrics = campaignMetrics({ targetQuantity: c.targetQuantity, cpl: num(c.cpl), ...counts });
    const pace = pacing({ remaining: metrics.remaining, today: today(), endsOn: c.endsOn, last7Days: await last7Approved(this.db, id), weekendDelivery: c.weekendDelivery });
    const [qa] = await rows<{ total: number; approved: number }>(this.db, sql`select count(*)::int total, count(*) filter (where q.decision = 'approved')::int approved from qa_reviews q join leads l on l.id = q.lead_id where l.campaign_id = ${id}`);
    const qaPassRatePct = qa.total ? Math.round((qa.approved / qa.total) * 1000) / 10 : null;
    const checklist = await this.checklist(this.db, c);
    const schema = c.deliverySchemaVersionId
      ? (
          await rows<{ schema_id: string; name: string; version_no: number; status: string }>(
            this.db,
            sql`select s.id schema_id, s.name, v.version_no, v.status from delivery_schema_versions v join delivery_schemas s on s.id = v.schema_id where v.id = ${c.deliverySchemaVersionId}`,
          )
        )[0]
      : null;
    const ack = c.activeSpecVersionId
      ? (await this.db.select().from(specAcknowledgments).where(and(eq(specAcknowledgments.specVersionId, c.activeSpecVersionId), eq(specAcknowledgments.userId, me.id))))[0]
      : null;
    const actions = availableCampaignActions(c.status as CampaignStatus).filter((a) => can(me, CAMPAIGN_ACTIONS[a].permission));
    return maskCommercial(me, {
      ...toNumberFields(c),
      client,
      ownerName: name(c.ownerId),
      accountManagerName: name(c.accountManagerId),
      campaignManagerName: name(c.campaignManagerId),
      operationsManagerName: name(c.operationsManagerId),
      createdByName: name(c.createdBy),
      counts,
      ...metrics,
      pacing: pace,
      qaPassRatePct,
      healthScore: healthScore({ pacing: pace.status, qaPassRatePct, rejectionRatePct: metrics.rejectionRatePct }),
      checklist,
      deliverySchema: schema ? { schemaId: schema.schema_id, name: schema.name, versionNo: schema.version_no, status: schema.status, versionId: c.deliverySchemaVersionId } : null,
      specAcknowledged: !!ack,
      actions: actions.map((a) => ({ action: a, label: CAMPAIGN_ACTIONS[a].label, reasonRequired: !!CAMPAIGN_ACTIONS[a].reasonRequired })),
    });
  }

  private async checklist(ex: Executor, c: CampaignRow) {
    const [stats] = await rows<{ allocs: number; assets: number }>(
      ex,
      sql`select (select count(*)::int from allocations where campaign_id = ${c.id} and status = 'active') allocs,
                 (select count(*)::int from campaign_assets where campaign_id = ${c.id} and approval_status = 'approved') assets`,
    );
    let unmapped = 0;
    if (c.deliverySchemaVersionId) {
      const maps = await (ex as Database).select().from(fieldMappings).where(eq(fieldMappings.schemaVersionId, c.deliverySchemaVersionId));
      unmapped = unmappedMandatory(maps).length;
    }
    return goLiveChecklist({
      hasLockedSpec: !!c.activeSpecVersionId,
      deliverySchema: { attached: !!c.deliverySchemaVersionId, unmappedMandatory: unmapped },
      allocationCount: stats.allocs,
      approvedAssetCount: stats.assets,
      needsAsset: ['content_syndication', 'multi_touch'].includes(c.type),
      endsOn: c.endsOn,
      today: today(),
    });
  }

  @Post()
  @RequirePermissions('campaigns.create')
  async create(@CurrentUser() me: RequestUser, @Body(new ZodPipe(campaignCreateSchema)) body: z.infer<typeof campaignCreateSchema>, @Req() req: Request) {
    const client = (await this.db.select().from(clients).where(and(eq(clients.id, body.clientId), eq(clients.tenantId, me.tenantId))))[0];
    if (!client) throw notFound('Client');
    if (client.status !== 'active') throw new AppError('CLIENT_INACTIVE', 'Campaigns can only be created for active clients');
    const id = uuidv7();
    const specId = uuidv7();
    return this.db.transaction(async (tx) => {
      const code = await nextCode(tx, me.tenantId, 'campaign', 'LM');
      const { targetCountries, targetRegions, targetIndustries, targetJobFunctions, targetSeniority, targetCompanySizes, targetJobTitles, ...rest } = body;
      await tx.insert(campaigns).values({
        ...rest,
        id,
        tenantId: me.tenantId,
        code,
        cpl: String(can(me, 'commercial.edit') ? body.cpl : 0),
        budget: body.budget != null && can(me, 'commercial.edit') ? String(body.budget) : null,
        ownerId: body.ownerId ?? me.id,
        targeting: { countries: targetCountries, regions: targetRegions, industries: targetIndustries, jobFunctions: targetJobFunctions, seniority: targetSeniority, companySizes: targetCompanySizes, jobTitles: targetJobTitles },
        workflow: workflowForType(body.type),
        activeSpecVersionId: specId,
        status: 'draft',
        createdBy: me.id,
      });
      const spec = specSchema.parse({
        leadFields: Object.fromEntries(SYSTEM_FIELDS.filter((f) => ['contact', 'company', 'professional', 'geographic'].includes(f.category)).map((f) => [f.key, DEFAULT_REQUIRED_FIELDS.includes(f.key) ? 'required' : 'optional'])),
        qualification: { requiredIndustries: targetIndustries, requiredJobFunctions: targetJobFunctions, requiredJobTitles: targetJobTitles },
        validation: {},
        operational: {},
      });
      await tx.insert(campaignSpecVersions).values({ id: specId, tenantId: me.tenantId, campaignId: id, versionNo: 1, leadFields: spec.leadFields, qualification: spec.qualification, validation: spec.validation, operational: spec.operational, changeNote: 'Initial specification', createdBy: me.id });
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'created', to: 'draft' });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.create', entityType: 'campaign', entityId: id, summary: `Created ${code} ${body.name}`, ip: clientIp(req) });
      return { id, code };
    });
  }

  @Patch(':id')
  @RequirePermissions('campaigns.edit')
  async update(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(campaignUpdateSchema)) body: z.infer<typeof campaignUpdateSchema>, @Headers('if-match') ifMatch: string | undefined, @Req() req: Request) {
    const c = await loadCampaign(this.db, me, id);
    if (!EDITABLE.includes(c.status as CampaignStatus)) throw new AppError('NOT_EDITABLE', `A ${c.status.replace(/_/g, ' ')} campaign cannot be edited`);
    if (ifMatch && Number(ifMatch) !== c.version) throw new AppError('STALE', 'Someone else changed this campaign. Reload and try again.', 409);
    const touchesCommercial = COMMERCIAL_FIELDS.some((f) => body[f] !== undefined && String(body[f]) !== String((c as Record<string, unknown>)[f] ?? ''));
    if (touchesCommercial && !can(me, 'commercial.edit')) throw new ForbiddenException('You cannot change commercial terms');
    const { targetCountries, targetRegions, targetIndustries, targetJobFunctions, targetSeniority, targetCompanySizes, targetJobTitles, cpl, budget, ...rest } = body;
    const t = (c.targeting ?? {}) as Record<string, string[]>;
    const targeting = {
      countries: targetCountries ?? t.countries ?? [], regions: targetRegions ?? t.regions ?? [], industries: targetIndustries ?? t.industries ?? [],
      jobFunctions: targetJobFunctions ?? t.jobFunctions ?? [], seniority: targetSeniority ?? t.seniority ?? [], companySizes: targetCompanySizes ?? t.companySizes ?? [], jobTitles: targetJobTitles ?? t.jobTitles ?? [],
    };
    const startsOn = body.startsOn ?? c.startsOn;
    const endsOn = body.endsOn ?? c.endsOn;
    if (endsOn < startsOn) throw new AppError('DATES', 'End date must be on or after the start date');
    if (body.type && body.type !== c.type && c.status !== 'draft') throw new AppError('TYPE_LOCKED', 'Campaign type can only change while in draft');
    await this.db.transaction(async (tx) => {
      await tx
        .update(campaigns)
        .set({
          ...rest,
          ...(cpl !== undefined ? { cpl: String(cpl) } : {}),
          ...(budget !== undefined ? { budget: budget === null ? null : String(budget) } : {}),
          ...(body.type && body.type !== c.type ? { workflow: workflowForType(body.type as CampaignType) } : {}),
          targeting,
          version: c.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'updated', note: Object.keys(body).join(', ') });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.update', entityType: 'campaign', entityId: id, summary: `Updated ${c.code}`, after: body, ip: clientIp(req) });
    });
    return { ok: true, version: c.version + 1 };
  }

  @Post(':id/actions/:action')
  @HttpCode(200)
  @RequirePermissions('campaigns.view')
  async action(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('action') action: string, @Body(new ZodPipe(lifecycleActionSchema)) body: { reason?: string }, @Req() req: Request) {
    const def = CAMPAIGN_ACTIONS[action as CampaignAction];
    if (!def) throw notFound('Action');
    if (!can(me, def.permission)) throw new ForbiddenException(`You need ${def.permission} to ${def.label.toLowerCase()}`);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select id from campaigns where id = ${id} for update`);
      const c = await loadCampaign(tx, me, id);
      const r = resolveCampaignTransition(action as CampaignAction, c.status as CampaignStatus, { startsOn: c.startsOn, today: today(), reason: body.reason });
      if (!r.ok || !r.to) throw new AppError('INVALID_TRANSITION', r.error ?? 'Not allowed');
      if (action === 'go_live') {
        const failed = (await this.checklist(tx, c)).filter((i) => !i.passed);
        if (failed.length) throw new AppError('GO_LIVE_BLOCKED', `Go-live checklist not complete: ${failed.map((f) => f.detail ?? f.label).join('; ')}`, 422, failed);
      }
      if (action === 'approve' && c.createdBy === me.id && c.ownerId === me.id) {
        // Four-eyes: the person who built and owns a campaign does not approve it alone.
        const approvers = await usersWithPermission(tx, me.tenantId, 'campaigns.approve');
        if (approvers.some((u) => u !== me.id)) throw new AppError('FOUR_EYES', 'Another approver must approve a campaign you created');
      }
      await tx.update(campaigns).set({ status: r.to, statusReason: body.reason ?? null, version: c.version + 1, updatedAt: new Date() }).where(eq(campaigns.id, id));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: action, from: c.status, to: r.to, note: body.reason });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: `campaign.${action}`, entityType: 'campaign', entityId: id, summary: `${c.code}: ${c.status} → ${r.to}${body.reason ? ` (${body.reason})` : ''}`, ip: clientIp(req) });
      const link = `/campaigns/${id}`;
      if (action === 'submit') await notify(tx, me.tenantId, await usersWithPermission(tx, me.tenantId, 'campaigns.approve'), { title: `Approval needed: ${c.code}`, body: c.name, link });
      if (['approve', 'reject', 'cancel'].includes(action)) await notify(tx, me.tenantId, [c.ownerId, c.campaignManagerId, c.accountManagerId, c.createdBy], { title: `${c.code} ${r.to.replace(/_/g, ' ')}`, body: body.reason ?? c.name, link });
      if (['go_live', 'pause', 'resume', 'complete'].includes(action)) await notify(tx, me.tenantId, [...(await allocatedUserIds(tx, id)), c.operationsManagerId], { title: `${c.code} is now ${r.to.replace(/_/g, ' ')}`, body: body.reason ?? c.name, link });
      return { status: r.to };
    });
  }

  @Post(':id/clone')
  @RequirePermissions('campaigns.create')
  async clone(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await loadCampaign(this.db, me, id);
    const newId = uuidv7();
    const specId = uuidv7();
    return this.db.transaction(async (tx) => {
      const code = await nextCode(tx, me.tenantId, 'campaign', 'LM');
      const { id: _i, code: _c, createdAt: _a, updatedAt: _u, version: _v, status: _s, statusReason: _r, ...copy } = c;
      await tx.insert(campaigns).values({ ...copy, id: newId, code, name: `${c.name} (copy)`, status: 'draft', createdBy: me.id, ownerId: me.id, activeSpecVersionId: specId });
      const spec = c.activeSpecVersionId ? (await tx.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, c.activeSpecVersionId)))[0] : null;
      await tx.insert(campaignSpecVersions).values({
        id: specId, tenantId: me.tenantId, campaignId: newId, versionNo: 1, leadFields: spec?.leadFields ?? {}, qualification: spec?.qualification ?? {}, validation: spec?.validation ?? {}, operational: spec?.operational ?? {}, changeNote: `Cloned from ${c.code}`, createdBy: me.id,
      });
      const assets = await tx.select().from(campaignAssets).where(eq(campaignAssets.campaignId, id));
      if (assets.length) await tx.insert(campaignAssets).values(assets.map((a) => ({ ...a, id: uuidv7(), campaignId: newId, approvalStatus: 'pending', createdAt: new Date() })));
      const qs = await tx.select().from(campaignQuestions).where(eq(campaignQuestions.campaignId, id));
      if (qs.length) await tx.insert(campaignQuestions).values(qs.map((q) => ({ ...q, id: uuidv7(), campaignId: newId, createdAt: new Date() })));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: newId, actorId: me.id, type: 'created', to: 'draft', note: `Cloned from ${c.code}` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.clone', entityType: 'campaign', entityId: newId, summary: `${code} cloned from ${c.code}` });
      return { id: newId, code };
    });
  }

  /* ---------------- Specification ---------------- */

  @Get(':id/spec')
  @RequirePermissions('campaigns.view')
  async spec(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await loadCampaign(this.db, me, id);
    const versions = await this.db
      .select({ id: campaignSpecVersions.id, versionNo: campaignSpecVersions.versionNo, changeNote: campaignSpecVersions.changeNote, createdAt: campaignSpecVersions.createdAt, createdBy: users.fullName })
      .from(campaignSpecVersions)
      .leftJoin(users, eq(users.id, campaignSpecVersions.createdBy))
      .where(eq(campaignSpecVersions.campaignId, id))
      .orderBy(desc(campaignSpecVersions.versionNo));
    const current = c.activeSpecVersionId ? (await this.db.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, c.activeSpecVersionId)))[0] : null;
    const acks = c.activeSpecVersionId
      ? await this.db.select({ userId: specAcknowledgments.userId, name: users.fullName, at: specAcknowledgments.acknowledgedAt }).from(specAcknowledgments).innerJoin(users, eq(users.id, specAcknowledgments.userId)).where(eq(specAcknowledgments.specVersionId, c.activeSpecVersionId))
      : [];
    return { current, versions, acknowledgments: acks };
  }

  @Post(':id/spec')
  @RequirePermissions('campaigns.edit')
  async saveSpec(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(specSchema)) body: z.infer<typeof specSchema>) {
    const c = await loadCampaign(this.db, me, id);
    if (!EDITABLE.includes(c.status as CampaignStatus)) throw new AppError('NOT_EDITABLE', 'Specification is locked for this campaign');
    const specId = uuidv7();
    return this.db.transaction(async (tx) => {
      const [{ n }] = await rows<{ n: number }>(tx, sql`select coalesce(max(version_no),0)::int n from campaign_spec_versions where campaign_id = ${id}`);
      await tx.insert(campaignSpecVersions).values({ id: specId, tenantId: me.tenantId, campaignId: id, versionNo: n + 1, leadFields: body.leadFields, qualification: body.qualification, validation: body.validation, operational: body.operational, changeNote: body.changeNote ?? null, createdBy: me.id });
      await tx.update(campaigns).set({ activeSpecVersionId: specId, updatedAt: new Date() }).where(eq(campaigns.id, id));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'spec_version', note: `Specification v${n + 1}${body.changeNote ? `: ${body.changeNote}` : ''}` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.spec_version', entityType: 'campaign', entityId: id, summary: `${c.code} spec v${n + 1}` });
      if (n > 0) await notify(tx, me.tenantId, await allocatedUserIds(tx, id), { title: `Spec changed: ${c.code}`, body: 'Read and acknowledge the new version before continuing', link: `/campaigns/${id}?tab=specifications` });
      return { id: specId, versionNo: n + 1 };
    });
  }

  @Post(':id/spec/acknowledge')
  @HttpCode(200)
  @RequirePermissions('campaigns.view')
  async acknowledge(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await loadCampaign(this.db, me, id);
    if (!c.activeSpecVersionId) throw new AppError('NO_SPEC', 'This campaign has no specification yet');
    await this.db.insert(specAcknowledgments).values({ specVersionId: c.activeSpecVersionId, userId: me.id }).onConflictDoNothing();
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'spec_acknowledged' });
    return { ok: true };
  }

  @Get(':id/events')
  @RequirePermissions('campaigns.view')
  async events(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadCampaign(this.db, me, id);
    return this.db
      .select({ id: campaignEvents.id, type: campaignEvents.eventType, fromStatus: campaignEvents.fromStatus, toStatus: campaignEvents.toStatus, note: campaignEvents.note, createdAt: campaignEvents.createdAt, actor: users.fullName })
      .from(campaignEvents)
      .leftJoin(users, eq(users.id, campaignEvents.actorId))
      .where(eq(campaignEvents.campaignId, id))
      .orderBy(desc(campaignEvents.createdAt))
      .limit(300);
  }

  /* ---------------- Delivery format ---------------- */

  @Put(':id/delivery-schema')
  @RequirePermissions('delivery_schema.manage')
  async attachSchema(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(attachSchemaSchema)) body: { schemaVersionId: string }) {
    const c = await loadCampaign(this.db, me, id);
    const v = (await this.db.select({ v: deliverySchemaVersions, s: deliverySchemas }).from(deliverySchemaVersions).innerJoin(deliverySchemas, eq(deliverySchemas.id, deliverySchemaVersions.schemaId)).where(and(eq(deliverySchemaVersions.id, body.schemaVersionId), eq(deliverySchemaVersions.tenantId, me.tenantId))))[0];
    if (!v) throw notFound('Delivery format version');
    if (v.v.status !== 'active') throw new AppError('SCHEMA_NOT_ACTIVE', 'Only an active delivery format version can be attached');
    await this.db.update(campaigns).set({ deliverySchemaVersionId: body.schemaVersionId, updatedAt: new Date() }).where(eq(campaigns.id, id));
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'delivery_format', note: `${v.s.name} v${v.v.versionNo}` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.delivery_format', entityType: 'campaign', entityId: id, summary: `${c.code} uses ${v.s.name} v${v.v.versionNo}` });
    return { ok: true };
  }

  /* ---------------- Assets and touchpoints ---------------- */

  @Get(':id/assets')
  @RequirePermissions('campaigns.view')
  async assets(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadCampaign(this.db, me, id);
    return this.db.select().from(campaignAssets).where(eq(campaignAssets.campaignId, id)).orderBy(asc(campaignAssets.touchpointNumber), asc(campaignAssets.createdAt));
  }

  @Post(':id/assets')
  @RequirePermissions('campaigns.edit')
  async addAsset(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assetSchema)) body: z.infer<typeof assetSchema>) {
    await loadCampaign(this.db, me, id);
    const assetId = uuidv7();
    await this.db.insert(campaignAssets).values({ ...body, id: assetId, tenantId: me.tenantId, campaignId: id, ownerId: me.id });
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'asset_added', note: body.name });
    return { id: assetId };
  }

  @Patch(':id/assets/:assetId')
  @RequirePermissions('campaigns.edit')
  async updateAsset(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('assetId', ParseUUIDPipe) assetId: string, @Body(new ZodPipe(assetSchema.partial())) body: Partial<z.infer<typeof assetSchema>>) {
    await loadCampaign(this.db, me, id);
    const a = (await this.db.select().from(campaignAssets).where(and(eq(campaignAssets.id, assetId), eq(campaignAssets.campaignId, id))))[0];
    if (!a) throw notFound('Asset');
    const contentChanged = (body.url && body.url !== a.url) || (body.title && body.title !== a.title);
    await this.db.update(campaignAssets).set({ ...body, assetVersion: contentChanged ? a.assetVersion + 1 : a.assetVersion }).where(eq(campaignAssets.id, assetId));
    if (body.approvalStatus && body.approvalStatus !== a.approvalStatus) await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'asset_' + body.approvalStatus, note: a.name });
    return { ok: true };
  }

  @Delete(':id/assets/:assetId')
  @RequirePermissions('campaigns.edit')
  async deleteAsset(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('assetId', ParseUUIDPipe) assetId: string) {
    const c = await loadCampaign(this.db, me, id);
    if (c.status !== 'draft') throw new AppError('ASSET_LOCKED', 'Assets can only be removed while the campaign is a draft; reject or expire it instead');
    await this.db.delete(campaignAssets).where(and(eq(campaignAssets.id, assetId), eq(campaignAssets.campaignId, id)));
    return { ok: true };
  }

  /* ---------------- Questionnaire ---------------- */

  @Get(':id/questions')
  @RequirePermissions('campaigns.view')
  async questions(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadCampaign(this.db, me, id);
    const list = await this.db.select().from(campaignQuestions).where(and(eq(campaignQuestions.campaignId, id), eq(campaignQuestions.isActive, true))).orderBy(asc(campaignQuestions.touchpointNumber), asc(campaignQuestions.displayOrder));
    return list.map((q) => ({ ...q, weight: num(q.weight) }));
  }

  @Post(':id/questions')
  @RequirePermissions('campaigns.edit')
  async addQuestion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(questionSchema)) body: z.infer<typeof questionSchema>) {
    await loadCampaign(this.db, me, id);
    if (['single_select', 'multi_select', 'dropdown'].includes(body.type) && body.options.length < 2) throw new AppError('OPTIONS', 'Add at least two answer options');
    const qid = uuidv7();
    await this.db.insert(campaignQuestions).values({ ...body, weight: String(body.weight), id: qid, tenantId: me.tenantId, campaignId: id });
    return { id: qid };
  }

  @Patch(':id/questions/:qid')
  @RequirePermissions('campaigns.edit')
  async updateQuestion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('qid', ParseUUIDPipe) qid: string, @Body(new ZodPipe(questionSchema.partial())) body: Partial<z.infer<typeof questionSchema>>) {
    await loadCampaign(this.db, me, id);
    await this.db.update(campaignQuestions).set({ ...body, weight: body.weight === undefined ? undefined : String(body.weight) }).where(and(eq(campaignQuestions.id, qid), eq(campaignQuestions.campaignId, id)));
    return { ok: true };
  }

  /** Questions are retired, not deleted, because captured answers point at them. */
  @Delete(':id/questions/:qid')
  @RequirePermissions('campaigns.edit')
  async retireQuestion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('qid', ParseUUIDPipe) qid: string) {
    await loadCampaign(this.db, me, id);
    await this.db.update(campaignQuestions).set({ isActive: false }).where(and(eq(campaignQuestions.id, qid), eq(campaignQuestions.campaignId, id)));
    return { ok: true };
  }
}

@Module({ controllers: [CampaignsController] })
export class CampaignsModule {}
