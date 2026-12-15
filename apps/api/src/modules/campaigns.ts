import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import {
  assetSchema,
  attachSchemaSchema,
  CampaignStatus,
  CAMPAIGN_MEMBER_FUNCTION_LABELS,
  CAMPAIGN_MEMBER_FUNCTIONS,
  campaignCreateSchema,
  campaignMemberSchema,
  campaignReferenceSchema,
  PermissionKey,
  campaignUpdateSchema,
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
  campaignMembers,
  campaignQuestions,
  campaigns,
  campaignSpecVersions,
  advertiserEndClients,
  clients,
  Database,
  endClients,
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
import { can, CurrentUser, loadRequestUser, RequestUser, RequirePermissions } from '../common/auth';
import { allocatedUserIds, campaignCounts, CampaignRow, last7Approved, loadCampaign, usersWithPermission } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, clientIp, notFound, offset, paginate, today, ZodPipe } from '../common/http';
import { campaignScopeSql, maskCommercial } from '../common/scope';
import { audit, campaignEvent, nextCode, notify } from '../common/services';
import { CatalogueService, QualificationModelRow } from './catalogue';
import { assertClientVisible } from './clients';

type CampaignMemberFunction = (typeof CAMPAIGN_MEMBER_FUNCTIONS)[number];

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
  endClientId: z.string().uuid().optional(),
  type: z.string().optional(),
  campaignTypeId: z.string().uuid().optional(),
  qualificationModelId: z.string().uuid().optional(),
  campaignManagerId: z.string().uuid().optional(),
  country: z.string().max(80).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  groupBy: z.enum(['advertiser', 'end_client']).optional(),
});

const SCREENING_FLAGS = ['suppressionGlobal', 'suppressionClient', 'suppressionCampaign'] as const;

const COMMERCIAL_FIELDS = ['cpl', 'budget', 'currency', 'billingModel', 'paymentTerms', 'contractedQuantity'] as const;
const EDITABLE: CampaignStatus[] = ['draft', 'pending_approval', 'approved', 'scheduled', 'live', 'paused'];

function toNumberFields<T extends Record<string, unknown>>(c: T) {
  return { ...c, cpl: num(c.cpl), budget: c.budget === null ? null : num(c.budget) };
}

@Controller('campaigns')
export class CampaignsController {
  constructor(@Inject(DB) private db: Database, private catalogue: CatalogueService) {}

  @Get()
  @RequirePermissions('campaigns.view')
  async list(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    const conds = [campaignScopeSql(me)];
    const statuses = q.status ? q.status.split(',') : q.group && GROUPS[q.group] ? GROUPS[q.group] : null;
    if (statuses) conds.push(sql`c.status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})`);
    else conds.push(sql`c.status not in ('archived','cancelled')`);
    if (q.clientId) conds.push(sql`c.client_id = ${q.clientId}`);
    if (q.endClientId) conds.push(sql`c.end_client_id = ${q.endClientId}`);
    if (q.type) conds.push(sql`c.type = ${q.type}`);
    if (q.campaignTypeId) conds.push(sql`c.campaign_type_id = ${q.campaignTypeId}`);
    if (q.qualificationModelId) conds.push(sql`c.qualification_model_id = ${q.qualificationModelId}`);
    if (q.campaignManagerId) conds.push(sql`c.campaign_manager_id = ${q.campaignManagerId}`);
    if (q.country) conds.push(sql`exists (select 1 from jsonb_array_elements_text(coalesce(c.targeting->'countries', '[]'::jsonb)) tc where lower(tc) = lower(${q.country}))`);
    // Date range: campaigns whose period overlaps it.
    if (q.dateFrom) conds.push(sql`c.ends_on >= ${q.dateFrom}`);
    if (q.dateTo) conds.push(sql`c.starts_on <= ${q.dateTo}`);
    if (q.q) conds.push(sql`(c.name ilike ${'%' + q.q + '%'} or c.code ilike ${'%' + q.q + '%'} or c.external_campaign_id ilike ${'%' + q.q + '%'} or exists (select 1 from end_clients se where se.id = c.end_client_id and se.name ilike ${'%' + q.q + '%'}))`);
    const where = sql.join(conds, sql` and `);
    const sortMap: Record<string, string> = { name: 'c.name', endsOn: 'c.ends_on', startsOn: 'c.starts_on', status: 'c.status', priority: 'c.priority', created: 'c.created_at' };
    const sortKey = q.sort?.replace(/^-/, '') ?? 'created';
    const groupPrefix = q.groupBy === 'advertiser' ? 'cl.name asc, ' : q.groupBy === 'end_client' ? 'e.name asc nulls last, ' : '';
    const orderBy = sql.raw(`${groupPrefix}${sortMap[sortKey] ?? 'c.created_at'} ${q.sort?.startsWith('-') || !q.sort ? 'desc' : 'asc'}`);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from campaigns c where ${where}`);
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select c.id, c.code, c.name, c.type, c.status, c.priority, c.starts_on, c.ends_on, c.target_quantity, c.cpl, c.currency, c.external_campaign_id,
            cl.name client_name, cl.id client_id, e.id end_client_id, e.name end_client_name, t.id campaign_type_id, coalesce(t.label, c.type) type_label,
            m.id qualification_model_id, m.label qualification_model, o.full_name owner_name, cm.full_name campaign_manager_name
          from campaigns c join clients cl on cl.id = c.client_id
          left join end_clients e on e.id = c.end_client_id left join campaign_types t on t.id = c.campaign_type_id
          left join qualification_models m on m.id = c.qualification_model_id
          left join users o on o.id = c.owner_id left join users cm on cm.id = c.campaign_manager_id
          where ${where} order by ${orderBy} limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`,
    );
    const counts = await campaignCounts(this.db, list.map((r) => r.id as string));
    const items = list.map((r) => {
      const c = counts[r.id as string];
      const m = campaignMetrics({ targetQuantity: num(r.target_quantity), cpl: num(r.cpl), ...c });
      return maskCommercial(me, {
        id: r.id, code: r.code, name: r.name, type: r.type, status: r.status, priority: r.priority, startsOn: r.starts_on, endsOn: r.ends_on,
        externalCampaignId: r.external_campaign_id, campaignTypeId: r.campaign_type_id, campaignTypeLabel: r.type_label,
        qualificationModelId: r.qualification_model_id, qualificationModel: r.qualification_model,
        clientId: r.client_id, clientName: r.client_name, advertiserName: r.client_name, endClientId: r.end_client_id, endClientName: r.end_client_name,
        ownerName: r.owner_name, campaignManagerName: r.campaign_manager_name, deliveredQuantity: c.delivered,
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
    const endClient = c.endClientId ? (await this.db.select({ id: endClients.id, name: endClients.name, code: endClients.code, website: endClients.website }).from(endClients).where(eq(endClients.id, c.endClientId)))[0] : null;
    const type = c.campaignTypeId ? await this.catalogue.resolveType(this.db, me.tenantId, { id: c.campaignTypeId }) : null;
    const model = c.qualificationModelId ? await this.catalogue.getModel(this.db, me.tenantId, c.qualificationModelId) : null;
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
      advertiser: client,
      endClient,
      campaignType: type ? { id: type.id, code: type.code, label: type.label, active: type.active, fieldRequirements: type.fieldRequirements } : { id: null, code: c.type, label: c.type, active: false, fieldRequirements: {} },
      qualificationModel: model ? { id: model.id, code: model.code, label: model.label, framework: model.framework, active: model.active } : null,
      screening: { suppressionGlobal: c.suppressionGlobal, suppressionClient: c.suppressionClient, suppressionCampaign: c.suppressionCampaign, globalDnc: true, globalDncLocked: true },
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
      needsAsset: await this.needsAsset(ex, c),
      endsOn: c.endsOn,
      today: today(),
    });
  }

  /** The campaign type's catalogue setting decides whether an approved asset is needed before go-live. */
  private async needsAsset(ex: Executor, c: CampaignRow): Promise<boolean> {
    const t = c.campaignTypeId ? await this.catalogue.resolveType(ex, c.tenantId, { id: c.campaignTypeId }) : null;
    if (t) return (t.fieldRequirements as Record<string, string>).asset === 'required';
    return ['content_syndication', 'multi_touch'].includes(c.type);
  }

  /**
   * Resolves and checks the classification and commercial relationship of a campaign: an active catalogue type,
   * an active qualification model (default from the type), an end client associated with the advertiser, and the
   * type's field requirements.
   */
  private async classify(ex: Executor, me: RequestUser, input: { clientId: string; campaignTypeId?: string | null; type?: string | null; qualificationModelId?: string | null; endClientId?: string | null; insertionOrderId?: string | null; externalCampaignId?: string | null }, opts: { allowInactiveType?: string | null; allowInactiveModel?: string | null } = {}) {
    const type = await this.catalogue.resolveType(ex, me.tenantId, { id: input.campaignTypeId, code: input.campaignTypeId ? null : input.type });
    if (!type) throw new AppError('UNKNOWN_CAMPAIGN_TYPE', input.type ? `"${input.type}" is not a campaign type in the catalogue` : 'Choose a campaign type', 422);
    if (!type.active && type.id !== opts.allowInactiveType) throw new AppError('CAMPAIGN_TYPE_INACTIVE', `${type.label} is inactive and cannot be used for new campaigns`);
    let model: QualificationModelRow | null = null;
    const modelId = input.qualificationModelId === undefined ? type.defaultQualificationModelId : input.qualificationModelId;
    if (modelId) {
      model = await this.catalogue.getModel(ex, me.tenantId, modelId);
      if (!model) throw notFound('Qualification model');
      if (!model.active && model.id !== opts.allowInactiveModel) throw new AppError('QUALIFICATION_MODEL_INACTIVE', `${model.label} is inactive`);
    }
    if (input.endClientId) {
      const e = (await (ex as Database).select().from(endClients).where(and(eq(endClients.id, input.endClientId), eq(endClients.tenantId, me.tenantId))))[0];
      if (!e) throw notFound('End client');
      const rel = (await (ex as Database).select().from(advertiserEndClients).where(and(eq(advertiserEndClients.clientId, input.clientId), eq(advertiserEndClients.endClientId, e.id))))[0];
      if (!rel || rel.status !== 'active') throw new AppError('END_CLIENT_NOT_ASSOCIATED', `${e.name} is not associated with this advertiser. Associate the brand with the advertiser first.`, 422, { endClientId: e.id });
    }
    const req = type.fieldRequirements as Record<string, string>;
    const missing = [
      req.endClient === 'required' && !input.endClientId ? 'an end client' : null,
      req.insertionOrder === 'required' && !input.insertionOrderId ? 'an insertion order' : null,
      req.advertiserReference === 'required' && !input.externalCampaignId ? 'the advertiser campaign reference' : null,
      req.qualificationModel === 'required' && !model ? 'a qualification model' : null,
    ].filter(Boolean);
    if (missing.length) throw new AppError('TYPE_REQUIREMENTS', `${type.label} campaigns need ${missing.join(', ')}`, 422);
    return { type, model };
  }

  /** The qualification part of a specification seeded from a model (components are tuned per campaign). */
  private modelSnapshot(model: QualificationModelRow | null) {
    return model ? { model: { id: model.id, code: model.code, label: model.label, framework: model.framework }, components: model.components as Array<Record<string, unknown>> } : { model: null, components: [] };
  }

  @Post()
  @RequirePermissions('campaigns.create')
  async create(@CurrentUser() me: RequestUser, @Body(new ZodPipe(campaignCreateSchema)) body: z.infer<typeof campaignCreateSchema>, @Req() req: Request) {
    // The advertiser must be inside the creator's client scope (a Sales Manager cannot open a campaign for someone else's client).
    if (!can(me, 'clients.view')) throw new ForbiddenException('Creating campaigns needs access to advertisers');
    await assertClientVisible(this.db, me, body.clientId);
    const client = (await this.db.select().from(clients).where(and(eq(clients.id, body.clientId), eq(clients.tenantId, me.tenantId))))[0];
    if (!client) throw notFound('Client');
    if (client.status !== 'active') throw new AppError('CLIENT_INACTIVE', 'Campaigns can only be created for active advertisers');
    const { type, model } = await this.classify(this.db, me, body);
    const id = uuidv7();
    const specId = uuidv7();
    return this.db.transaction(async (tx) => {
      const code = await nextCode(tx, me.tenantId, 'campaign', 'LM');
      const { targetCountries, targetRegions, targetIndustries, targetJobFunctions, targetSeniority, targetCompanySizes, targetJobTitles, type: _legacyType, campaignTypeId: _t, qualificationModelId: _m, ...rest } = body;
      await tx.insert(campaigns).values({
        ...rest,
        type: type.code,
        campaignTypeId: type.id,
        qualificationModelId: model?.id ?? null,
        endClientId: body.endClientId ?? null,
        advertiserContactEmail: body.advertiserContactEmail || null,
        endClientContactEmail: body.endClientContactEmail || null,
        id,
        tenantId: me.tenantId,
        code,
        cpl: String(can(me, 'commercial.edit') ? body.cpl : 0),
        budget: body.budget != null && can(me, 'commercial.edit') ? String(body.budget) : null,
        ownerId: body.ownerId ?? me.id,
        targeting: { countries: targetCountries, regions: targetRegions, industries: targetIndustries, jobFunctions: targetJobFunctions, seniority: targetSeniority, companySizes: targetCompanySizes, jobTitles: targetJobTitles },
        workflow: workflowForType(type.code, type.workflow as string[]),
        activeSpecVersionId: specId,
        status: 'draft',
        createdBy: me.id,
      });
      const spec = specSchema.parse({
        leadFields: Object.fromEntries(SYSTEM_FIELDS.filter((f) => ['contact', 'company', 'professional', 'geographic'].includes(f.category)).map((f) => [f.key, DEFAULT_REQUIRED_FIELDS.includes(f.key) ? 'required' : 'optional'])),
        qualification: { requiredIndustries: targetIndustries, requiredJobFunctions: targetJobFunctions, requiredJobTitles: targetJobTitles, ...this.modelSnapshot(model) },
        validation: {},
        operational: {},
      });
      await tx.insert(campaignSpecVersions).values({ id: specId, tenantId: me.tenantId, campaignId: id, versionNo: 1, leadFields: spec.leadFields, qualification: spec.qualification, validation: spec.validation, operational: spec.operational, changeNote: 'Initial specification', createdBy: me.id });
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'created', to: 'draft' });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.create', entityType: 'campaign', entityId: id, summary: `Created ${code} ${body.name} (${type.label}${model ? `, ${model.label}` : ''})`, ip: clientIp(req), after: { suppressionGlobal: body.suppressionGlobal, suppressionClient: body.suppressionClient, suppressionCampaign: body.suppressionCampaign } });
      return { id, code };
    });
  }

  @Patch(':id')
  @RequirePermissions('campaigns.edit')
  async update(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(campaignUpdateSchema)) body: z.infer<typeof campaignUpdateSchema>, @Headers('if-match') ifMatch: string | undefined, @Req() req: Request) {
    if (body.code !== undefined) throw new AppError('IMMUTABLE_CAMPAIGN_ID', 'The internal campaign ID is assigned by Leadsmatics and cannot be changed. Use the advertiser campaign reference for the advertiser\'s own ID.', 422);
    const c = await loadCampaign(this.db, me, id);
    if (!EDITABLE.includes(c.status as CampaignStatus)) throw new AppError('NOT_EDITABLE', `A ${c.status.replace(/_/g, ' ')} campaign cannot be edited`);
    if (body.clientId && body.clientId !== c.clientId) throw new AppError('ADVERTISER_LOCKED', 'The advertiser of a campaign cannot change. Clone the campaign for another advertiser.');
    if (ifMatch && Number(ifMatch) !== c.version) throw new AppError('STALE', 'Someone else changed this campaign. Reload and try again.', 409);
    const touchesCommercial = COMMERCIAL_FIELDS.some((f) => body[f] !== undefined && String(body[f]) !== String((c as Record<string, unknown>)[f] ?? ''));
    if (touchesCommercial && !can(me, 'commercial.edit')) throw new ForbiddenException('You cannot change commercial terms');
    const { targetCountries, targetRegions, targetIndustries, targetJobFunctions, targetSeniority, targetCompanySizes, targetJobTitles, cpl, budget, code: _code, clientId: _client, type: legacyType, campaignTypeId, qualificationModelId, ...rest } = body;
    const typeChanging = (campaignTypeId !== undefined && campaignTypeId !== c.campaignTypeId) || (!!legacyType && campaignTypeId === undefined && legacyType !== c.type);
    if (typeChanging && c.status !== 'draft') throw new AppError('TYPE_LOCKED', 'Campaign type can only change while in draft');
    const modelChanging = qualificationModelId !== undefined && qualificationModelId !== c.qualificationModelId;
    const touchesClassification = typeChanging || modelChanging || (rest.endClientId !== undefined && rest.endClientId !== c.endClientId) || rest.insertionOrderId !== undefined || rest.externalCampaignId !== undefined;
    const cls = touchesClassification
      ? await this.classify(this.db, me, {
          clientId: c.clientId,
          campaignTypeId: typeChanging ? (campaignTypeId ?? null) : c.campaignTypeId,
          type: typeChanging ? legacyType : c.type,
          qualificationModelId: qualificationModelId !== undefined ? qualificationModelId : c.qualificationModelId,
          endClientId: rest.endClientId !== undefined ? rest.endClientId : c.endClientId,
          insertionOrderId: rest.insertionOrderId !== undefined ? rest.insertionOrderId : c.insertionOrderId,
          externalCampaignId: rest.externalCampaignId !== undefined ? rest.externalCampaignId : c.externalCampaignId,
        }, { allowInactiveType: c.campaignTypeId, allowInactiveModel: c.qualificationModelId })
      : null;
    const screeningChanges = SCREENING_FLAGS.filter((f) => body[f] !== undefined && body[f] !== c[f]);
    const t = (c.targeting ?? {}) as Record<string, string[]>;
    const targeting = {
      countries: targetCountries ?? t.countries ?? [], regions: targetRegions ?? t.regions ?? [], industries: targetIndustries ?? t.industries ?? [],
      jobFunctions: targetJobFunctions ?? t.jobFunctions ?? [], seniority: targetSeniority ?? t.seniority ?? [], companySizes: targetCompanySizes ?? t.companySizes ?? [], jobTitles: targetJobTitles ?? t.jobTitles ?? [],
    };
    const startsOn = body.startsOn ?? c.startsOn;
    const endsOn = body.endsOn ?? c.endsOn;
    if (endsOn < startsOn) throw new AppError('DATES', 'End date must be on or after the start date');
    await this.db.transaction(async (tx) => {
      await tx
        .update(campaigns)
        .set({
          ...rest,
          ...(rest.advertiserContactEmail !== undefined ? { advertiserContactEmail: rest.advertiserContactEmail || null } : {}),
          ...(rest.endClientContactEmail !== undefined ? { endClientContactEmail: rest.endClientContactEmail || null } : {}),
          ...(cpl !== undefined ? { cpl: String(cpl) } : {}),
          ...(budget !== undefined ? { budget: budget === null ? null : String(budget) } : {}),
          ...(typeChanging && cls ? { type: cls.type.code, campaignTypeId: cls.type.id, workflow: workflowForType(cls.type.code, cls.type.workflow as string[]) } : {}),
          ...(modelChanging && cls ? { qualificationModelId: cls.model?.id ?? null } : {}),
          targeting,
          version: c.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));
      if (modelChanging && cls) {
        // A new qualification model starts a new specification version with that model's components.
        const cur = c.activeSpecVersionId ? (await tx.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, c.activeSpecVersionId)))[0] : null;
        const [{ n }] = await rows<{ n: number }>(tx, sql`select coalesce(max(version_no),0)::int n from campaign_spec_versions where campaign_id = ${id}`);
        const specId = uuidv7();
        await tx.insert(campaignSpecVersions).values({
          id: specId, tenantId: me.tenantId, campaignId: id, versionNo: n + 1, leadFields: cur?.leadFields ?? {}, validation: cur?.validation ?? {}, operational: cur?.operational ?? {},
          qualification: { ...((cur?.qualification ?? {}) as object), ...this.modelSnapshot(cls.model) }, changeNote: `Qualification model: ${cls.model?.label ?? 'none'}`, createdBy: me.id,
        });
        await tx.update(campaigns).set({ activeSpecVersionId: specId }).where(eq(campaigns.id, id));
      }
      if (screeningChanges.length) {
        await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'screening_config', note: screeningChanges.map((f) => `${f.replace('suppression', '')} suppression ${body[f] ? 'ON' : 'OFF'}`).join(', ') + ' (global DNC always on)' });
      }
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'updated', note: Object.keys(body).join(', ') });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: screeningChanges.length ? 'campaign.screening_config' : 'campaign.update', entityType: 'campaign', entityId: id, summary: `Updated ${c.code}`, before: Object.fromEntries(Object.keys(body).map((k) => [k, (c as Record<string, unknown>)[k]])), after: body, ip: clientIp(req) });
    });
    return { ok: true, version: c.version + 1 };
  }

  /**
   * Advertiser campaign reference: editable whenever the campaign is not archived or cancelled, without touching
   * the internal campaign ID or the campaign version used for optimistic locking of other edits.
   */
  /* ---------------- Campaign access assignment ---------------- */

  @Get(':id/members')
  @RequirePermissions('campaigns.view')
  async members(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await loadCampaign(this.db, me, id);
    return rows(this.db, sql`select m.id, m.user_id "userId", u.full_name "fullName", u.designation, u.is_active "isActive", m.function, m.added_at "addedAt", a.full_name "addedBy", m.removed_at "removedAt", r.full_name "removedBy"
      from campaign_members m join users u on u.id = m.user_id join users a on a.id = m.added_by left join users r on r.id = m.removed_by
      where m.campaign_id = ${id} order by m.removed_at nulls first, m.function, u.full_name`);
  }

  @Post(':id/members')
  @RequirePermissions('campaigns.view')
  async addMember(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(campaignMemberSchema)) b: z.infer<typeof campaignMemberSchema>) {
    this.assertCanAssign(me, b.function);
    const c = await loadCampaign(this.db, me, id);
    const target = await loadRequestUser(this.db, b.userId);
    if (!target || target.tenantId !== me.tenantId) throw new AppError('USER_UNAVAILABLE', 'That person is not an active user', 422);
    const needs: Record<string, PermissionKey[]> = { qa: ['qa.review'], validation: ['validation.review'], calling: ['leads.work'], sdr: ['leads.work'], email: ['leads.work', 'leads.import'], database: ['leads.import', 'data_intelligence.view'], general: [] };
    if (needs[b.function].length && !needs[b.function].some((p) => target.permissions[p])) {
      throw new AppError('FUNCTION_MISMATCH', `${target.fullName}'s roles do not include ${CAMPAIGN_MEMBER_FUNCTION_LABELS[b.function].toLowerCase()} work`, 422);
    }
    const memberId = uuidv7();
    const r = await this.db.insert(campaignMembers).values({ id: memberId, tenantId: me.tenantId, campaignId: id, userId: b.userId, function: b.function, addedBy: me.id }).onConflictDoNothing().returning({ id: campaignMembers.id });
    if (!r.length) throw new AppError('ALREADY_ASSIGNED', `${target.fullName} is already assigned to ${c.code} for this work`, 409);
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'member_added', note: `${target.fullName} · ${CAMPAIGN_MEMBER_FUNCTION_LABELS[b.function]}` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.member_add', entityType: 'campaign', entityId: id, summary: `${c.code}: ${target.email} assigned for ${b.function}`, after: { userId: b.userId, function: b.function } });
    return { id: memberId };
  }

  @Delete(':id/members/:memberId')
  @RequirePermissions('campaigns.view')
  async removeMember(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string) {
    const c = await loadCampaign(this.db, me, id);
    const m = (await this.db.select().from(campaignMembers).where(and(eq(campaignMembers.id, memberId), eq(campaignMembers.campaignId, id))))[0];
    if (!m || m.removedAt) throw notFound('Assignment');
    this.assertCanAssign(me, m.function as CampaignMemberFunction);
    // Kept as history: the row is closed, not deleted.
    await this.db.update(campaignMembers).set({ removedAt: new Date(), removedBy: me.id }).where(eq(campaignMembers.id, memberId));
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'member_removed', note: m.function });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.member_remove', entityType: 'campaign', entityId: id, summary: `${c.code}: assignment ${m.function} ended`, before: { userId: m.userId, function: m.function } });
    return { ok: true };
  }

  /** QA assignments: QA managers or campaign editors. Other work: campaign editors, operations (allocation) or user admins. */
  private assertCanAssign(me: RequestUser, fn: CampaignMemberFunction) {
    const ok = fn === 'qa' ? can(me, 'qa.assign') || can(me, 'campaigns.edit') : can(me, 'campaigns.edit') || can(me, 'allocation.manage') || can(me, 'admin.users.manage');
    if (!ok) throw new ForbiddenException(fn === 'qa' ? 'Assigning QA reviewers needs qa.assign or campaigns.edit' : 'Assigning people to a campaign needs campaigns.edit or allocation.manage');
  }

  @Patch(':id/reference')
  @RequirePermissions('campaigns.edit')
  async setReference(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(campaignReferenceSchema)) body: { externalCampaignId: string | null }, @Req() req: Request) {
    const c = await loadCampaign(this.db, me, id);
    if (['archived', 'cancelled'].includes(c.status)) throw new AppError('NOT_EDITABLE', `A ${c.status} campaign cannot be changed`);
    const value = body.externalCampaignId?.trim() || null;
    if (value === c.externalCampaignId) return { ok: true };
    await this.db.update(campaigns).set({ externalCampaignId: value, updatedAt: new Date() }).where(eq(campaigns.id, id));
    await campaignEvent(this.db, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'reference_changed', note: `${c.externalCampaignId ?? '—'} → ${value ?? '—'}` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'campaign.reference', entityType: 'campaign', entityId: id, summary: `${c.code} advertiser reference ${c.externalCampaignId ?? '—'} → ${value ?? '—'}`, before: { externalCampaignId: c.externalCampaignId }, after: { externalCampaignId: value }, ip: clientIp(req) });
    return { ok: true };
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
      if (action === 'approve') {
        // Four-eyes: whoever created or submitted the campaign does not approve it, unless they are the only approver.
        const [submit] = await rows<{ actor_id: string }>(tx, sql`select actor_id from campaign_events where campaign_id = ${id} and event_type = 'submit' order by created_at desc limit 1`);
        if (c.createdBy === me.id || submit?.actor_id === me.id) {
          const approvers = await usersWithPermission(tx, me.tenantId, 'campaigns.approve');
          if (approvers.some((u) => u !== me.id)) throw new AppError('FOUR_EYES', 'Another approver must approve a campaign you created or submitted');
        }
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
