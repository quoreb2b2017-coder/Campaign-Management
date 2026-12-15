import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { advertiserEndClientSchema, endClientCreateSchema, endClientSchema, listQuerySchema } from '@leadsmatics/contracts';
import { advertiserEndClients, clients, Database, endClients } from '@leadsmatics/db';
import { campaignMetrics, rootDomain, standardizeLinkedIn, standardizeWebsite } from '@leadsmatics/rules';
import { and, eq, sql, SQL } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { campaignCounts } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, offset, paginate, ZodPipe } from '../common/http';
import { campaignScopeSql, clientScopeSql } from '../common/scope';
import { assertClientVisible } from './clients';
import { audit, nextCode } from '../common/services';

type EndClientInput = z.infer<typeof endClientSchema>;

/** Website → normalised URL and root domain (the brand's identity together with its name). */
function brandIdentity(b: Partial<EndClientInput>) {
  const url = b.website ? (standardizeWebsite(b.website) ?? b.website.trim()) : null;
  const domain = url ? rootDomain(url.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0]) : null;
  return { website: url, rootDomain: domain, linkedinUrl: b.linkedinUrl ? (standardizeLinkedIn(b.linkedinUrl).url ?? b.linkedinUrl.trim()) : null };
}

/** Existing brand with the same name (case-insensitive) or root domain, if any. */
async function findSameBrand(ex: Executor, tenantId: string, name: string, domain: string | null, exceptId?: string) {
  const r = await rows<{ id: string; code: string; name: string; root_domain: string | null }>(ex, sql`
    select id, code, name, root_domain from end_clients where tenant_id = ${tenantId}
      and (lower(name) = lower(${name})${domain ? sql` or root_domain = ${domain}` : sql``})${exceptId ? sql` and id <> ${exceptId}` : sql``} limit 1`);
  return r[0] ?? null;
}

/**
 * Campaign performance for a set of campaigns (only those the user may see). Commercial values are left out for
 * users without `commercial.view`.
 */
/** Advertisers (alias `cl`) the user may see: client scope, or the advertisers of campaigns in campaign scope. */
function advertiserVisibleSql(me: RequestUser, alias = 'cl'): SQL {
  if (can(me, 'clients.view')) return clientScopeSql(me, alias);
  const a = sql.raw(alias);
  return sql`exists (select 1 from campaigns c3 where c3.client_id = ${a}.id and ${campaignScopeSql(me, 'campaigns.view', 'c3')})`;
}

/** Brands (alias `e`) the user may see: every brand with global client rights, else brands of visible advertisers or campaigns. */
function brandVisibleSql(me: RequestUser, alias = 'e'): SQL {
  if (me.permissions['clients.view'] === 'global') return sql`true`;
  const a = sql.raw(alias);
  return sql`(exists (select 1 from advertiser_end_clients av join clients cl on cl.id = av.client_id where av.end_client_id = ${a}.id and ${advertiserVisibleSql(me, 'cl')})
    or exists (select 1 from campaigns c4 where c4.end_client_id = ${a}.id and ${campaignScopeSql(me, 'campaigns.view', 'c4')}))`;
}

async function assertBrandVisible(ex: Executor, me: RequestUser, id: string) {
  const hit = await rows(ex, sql`select 1 from end_clients e where e.id = ${id} and e.tenant_id = ${me.tenantId} and ${brandVisibleSql(me)}`);
  if (!hit.length) throw notFound('End client');
}

async function performance(db: Database, me: RequestUser, filter: SQL) {
  const list = await rows<Record<string, any>>(db, sql`
    select c.id, c.code, c.name, c.status, c.target_quantity, c.contracted_quantity, c.cpl, c.currency, c.starts_on, c.ends_on,
      cl.id client_id, cl.name client_name, e.id end_client_id, e.name end_client_name,
      coalesce(t.label, c.type) type_label, m.id model_id, m.label model_label, m.framework
    from campaigns c join clients cl on cl.id = c.client_id
      left join end_clients e on e.id = c.end_client_id left join campaign_types t on t.id = c.campaign_type_id
      left join qualification_models m on m.id = c.qualification_model_id
    where ${campaignScopeSql(me)} and ${filter} order by c.starts_on desc, c.code`);
  const counts = await campaignCounts(db, list.map((r) => r.id));
  const money = can(me, 'commercial.view');
  const campaigns = list.map((r) => {
    const k = counts[r.id];
    const m = campaignMetrics({ targetQuantity: num(r.target_quantity), cpl: num(r.cpl), ...k });
    return {
      id: r.id, code: r.code, name: r.name, status: r.status, startsOn: r.starts_on, endsOn: r.ends_on,
      advertiserId: r.client_id, advertiserName: r.client_name, endClientId: r.end_client_id, endClientName: r.end_client_name,
      campaignType: r.type_label, qualificationModelId: r.model_id, qualificationModel: r.model_label,
      targetQuantity: num(r.target_quantity), contractedQuantity: r.contracted_quantity === null ? null : num(r.contracted_quantity),
      leads: k.total, delivered: k.delivered, accepted: k.accepted, rejected: k.rejected, completionPct: m.completionPct, rejectionRatePct: m.rejectionRatePct,
      ...(money ? { currency: r.currency, cpl: num(r.cpl), campaignValue: m.campaignValue, acceptedValue: m.acceptedValue } : {}),
    };
  });
  const sum = (f: (c: (typeof campaigns)[number]) => number) => campaigns.reduce((n, c) => n + f(c), 0);
  const currencies = [...new Set(campaigns.map((c) => c.currency).filter(Boolean))];
  const totals = {
    campaigns: campaigns.length,
    activeCampaigns: campaigns.filter((c) => c.status === 'live').length,
    contractedLeads: sum((c) => c.contractedQuantity ?? c.targetQuantity),
    totalLeads: sum((c) => c.leads),
    deliveredLeads: sum((c) => c.delivered),
    acceptedLeads: sum((c) => c.accepted),
    ...(money
      ? currencies.length <= 1
        ? { currency: currencies[0] ?? null, totalSpend: Math.round(sum((c) => c.campaignValue ?? 0) * 100) / 100, revenue: Math.round(sum((c) => c.acceptedValue ?? 0) * 100) / 100 }
        : { currency: 'mixed', byCurrency: currencies.map((cur) => ({ currency: cur, totalSpend: Math.round(campaigns.filter((c) => c.currency === cur).reduce((n, c) => n + (c.campaignValue ?? 0), 0) * 100) / 100, revenue: Math.round(campaigns.filter((c) => c.currency === cur).reduce((n, c) => n + (c.acceptedValue ?? 0), 0) * 100) / 100 })) }
      : {}),
  };
  const groupBy = (key: (c: (typeof campaigns)[number]) => string | null, label: (c: (typeof campaigns)[number]) => string) => {
    const out = new Map<string, { key: string | null; label: string; campaigns: number; leads: number; delivered: number; accepted: number }>();
    for (const c of campaigns) {
      const k = key(c) ?? '∅';
      const g = out.get(k) ?? { key: key(c), label: label(c), campaigns: 0, leads: 0, delivered: 0, accepted: 0 };
      g.campaigns++; g.leads += c.leads; g.delivered += c.delivered; g.accepted += c.accepted;
      out.set(k, g);
    }
    return [...out.values()].sort((a, b) => b.campaigns - a.campaigns);
  };
  return { campaigns, totals, groupBy };
}

@Controller('end-clients')
export class EndClientsController {
  constructor(@Inject(DB) private db: Database) {}

  @Get()
  @RequirePermissions('clients.view')
  async list(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listQuerySchema.extend({ status: z.enum(['active', 'inactive']).optional(), advertiserId: z.string().uuid().optional(), industry: z.string().max(120).optional(), country: z.string().max(80).optional() }))) q: z.infer<typeof listQuerySchema> & { status?: string; advertiserId?: string; industry?: string; country?: string }) {
    const conds = [sql`e.tenant_id = ${me.tenantId}`, brandVisibleSql(me)];
    if (q.q) conds.push(sql`(e.name ilike ${'%' + q.q + '%'} or e.code ilike ${'%' + q.q + '%'} or e.root_domain ilike ${'%' + q.q + '%'})`);
    if (q.status) conds.push(sql`e.status = ${q.status}`);
    if (q.industry) conds.push(sql`e.industry ilike ${'%' + q.industry + '%'}`);
    if (q.country) conds.push(sql`e.headquarters_country ilike ${'%' + q.country + '%'}`);
    if (q.advertiserId) conds.push(sql`exists (select 1 from advertiser_end_clients a where a.end_client_id = e.id and a.client_id = ${q.advertiserId} and a.status = 'active')`);
    const where = sql.join(conds, sql` and `);
    const [{ total }] = await rows<{ total: number }>(this.db, sql`select count(*)::int total from end_clients e where ${where}`);
    const list = await rows(this.db, sql`
      select e.id, e.code, e.name, e.website, e.root_domain "rootDomain", e.industry, e.headquarters_country "headquartersCountry", e.status, e.created_at "createdAt",
        (select count(*)::int from advertiser_end_clients a where a.end_client_id = e.id and a.status = 'active') "advertiserCount",
        (select string_agg(cl.name, ', ' order by cl.name) from advertiser_end_clients a join clients cl on cl.id = a.client_id where a.end_client_id = e.id and a.status = 'active') advertisers,
        (select count(*)::int from campaigns c where c.end_client_id = e.id and ${campaignScopeSql(me)}) "campaignCount"
      from end_clients e where ${where} order by e.name limit ${q.pageSize} offset ${offset(q.page, q.pageSize)}`);
    return paginate(list, total, q.page, q.pageSize);
  }

  /** Brands for the campaign wizard: those associated with the advertiser first, flagged with every relationship. */
  @Get('options')
  @RequirePermissions('campaigns.view')
  async options(@CurrentUser() me: RequestUser, @Query('advertiserId') advertiserId?: string, @Query('q') q?: string) {
    const adv = advertiserId && /^[0-9a-f-]{36}$/i.test(advertiserId) ? advertiserId : null;
    return rows(this.db, sql`
      select e.id, e.code, e.name, e.root_domain "rootDomain", e.status,
        ${adv ? sql`exists (select 1 from advertiser_end_clients a where a.end_client_id = e.id and a.client_id = ${adv} and a.status = 'active')` : sql`false`} associated,
        coalesce((select json_agg(json_build_object('advertiserId', cl.id, 'advertiserName', cl.name) order by cl.name) from advertiser_end_clients a join clients cl on cl.id = a.client_id where a.end_client_id = e.id and a.status = 'active' and ${advertiserVisibleSql(me)}), '[]') advertisers
      from end_clients e where e.tenant_id = ${me.tenantId} and e.status = 'active' and ${adv ? sql`(${brandVisibleSql(me)} or exists (select 1 from advertiser_end_clients a2 where a2.end_client_id = e.id and a2.client_id = ${adv}))` : brandVisibleSql(me)}
        ${q ? sql`and (e.name ilike ${'%' + q + '%'} or e.root_domain ilike ${'%' + q + '%'})` : sql``}
      order by 6 desc, e.name limit 200`);
  }

  @Get(':id')
  @RequirePermissions('clients.view')
  async get(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await assertBrandVisible(this.db, me, id);
    const e = (await this.db.select().from(endClients).where(and(eq(endClients.id, id), eq(endClients.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('End client');
    const advertisers = await rows(this.db, sql`
      select cl.id, cl.code, cl.name, cl.status "advertiserStatus", a.status, a.note, a.created_at "since", u.full_name "createdBy", cu.full_name "sharedBrandConfirmedBy",
        (select count(*)::int from campaigns c where c.client_id = cl.id and c.end_client_id = ${id} and ${campaignScopeSql(me)}) campaigns
      from advertiser_end_clients a join clients cl on cl.id = a.client_id left join users u on u.id = a.created_by left join users cu on cu.id = a.shared_brand_confirmed_by
      where a.end_client_id = ${id} and ${advertiserVisibleSql(me)} order by a.status, cl.name`);
    return { ...e, advertisers };
  }

  @Post()
  @RequirePermissions('clients.manage')
  async create(@CurrentUser() me: RequestUser, @Body(new ZodPipe(endClientCreateSchema)) b: z.infer<typeof endClientCreateSchema>) {
    const ident = brandIdentity(b);
    const same = await findSameBrand(this.db, me.tenantId, b.name, ident.rootDomain);
    if (same) throw new AppError('END_CLIENT_EXISTS', `${same.name} (${same.code}) already exists${same.root_domain && same.root_domain === ident.rootDomain ? ` with domain ${same.root_domain}` : ''}. Select it instead of creating a duplicate.`, 409, { endClientId: same.id, code: same.code, name: same.name });
    if (b.advertiserId) {
      await assertClientVisible(this.db, me, b.advertiserId);
      const adv = (await this.db.select().from(clients).where(and(eq(clients.id, b.advertiserId), eq(clients.tenantId, me.tenantId))))[0];
      if (!adv) throw notFound('Advertiser');
    }
    const id = uuidv7();
    return this.db.transaction(async (tx) => {
      const code = (await nextCode(tx, me.tenantId, 'end_client', 'EC', 4)).replace(/-\d{4}-/, '-');
      await tx.insert(endClients).values({ id, tenantId: me.tenantId, code, name: b.name, industry: b.industry ?? null, headquartersCountry: b.headquartersCountry ?? null, description: b.description ?? null, status: b.status, ...ident, createdBy: me.id });
      if (b.advertiserId) await tx.insert(advertiserEndClients).values({ tenantId: me.tenantId, clientId: b.advertiserId, endClientId: id, createdBy: me.id });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'end_client.create', entityType: 'end_client', entityId: id, summary: `${code} ${b.name}${b.advertiserId ? ' (associated with advertiser)' : ''}` });
      return { id, code };
    });
  }

  @Patch(':id')
  @RequirePermissions('clients.manage')
  async update(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(endClientSchema.partial())) b: Partial<EndClientInput>) {
    await assertBrandVisible(this.db, me, id);
    const e = (await this.db.select().from(endClients).where(and(eq(endClients.id, id), eq(endClients.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('End client');
    const ident = b.website !== undefined || b.linkedinUrl !== undefined ? brandIdentity({ website: b.website ?? e.website, linkedinUrl: b.linkedinUrl ?? e.linkedinUrl }) : null;
    const same = await findSameBrand(this.db, me.tenantId, b.name ?? e.name, ident ? ident.rootDomain : e.rootDomain, id);
    if (same) throw new AppError('END_CLIENT_EXISTS', `${same.name} (${same.code}) already uses that name or domain`, 409, { endClientId: same.id });
    await this.db.update(endClients).set({ ...b, ...(ident ?? {}), updatedAt: new Date() }).where(eq(endClients.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'end_client.update', entityType: 'end_client', entityId: id, summary: `${e.code} ${b.name ?? e.name}`, before: { name: e.name, website: e.website, status: e.status }, after: b });
    return { ok: true };
  }

  /** End-client report across every advertiser that promotes the brand (campaigns the user may see). */
  @Get(':id/report')
  @RequirePermissions('clients.view')
  async report(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await assertBrandVisible(this.db, me, id);
    const e = (await this.db.select({ id: endClients.id, code: endClients.code, name: endClients.name }).from(endClients).where(and(eq(endClients.id, id), eq(endClients.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('End client');
    const p = await performance(this.db, me, sql`c.end_client_id = ${id}`);
    const [{ advertisers }] = await rows<{ advertisers: number }>(this.db, sql`select count(*)::int advertisers from advertiser_end_clients where end_client_id = ${id} and status = 'active'`);
    return {
      endClient: e,
      totals: { ...p.totals, advertisers },
      byAdvertiser: p.groupBy((c) => c.advertiserId, (c) => c.advertiserName),
      qualificationBreakdown: p.groupBy((c) => c.qualificationModelId, (c) => c.qualificationModel ?? 'Not set'),
      campaigns: p.campaigns,
    };
  }
}

@Controller('clients')
export class AdvertiserRelationsController {
  constructor(@Inject(DB) private db: Database) {}

  @Get(':id/end-clients')
  @RequirePermissions('clients.view')
  async list(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.advertiser(me, id);
    return rows(this.db, sql`
      select e.id, e.code, e.name, e.website, e.root_domain "rootDomain", e.industry, e.status "endClientStatus", a.status, a.note, a.created_at "since",
        (select count(*)::int from advertiser_end_clients o where o.end_client_id = e.id and o.client_id <> ${id} and o.status = 'active') "otherAdvertisers",
        (select count(*)::int from campaigns c where c.client_id = ${id} and c.end_client_id = e.id and ${campaignScopeSql(me)}) campaigns
      from advertiser_end_clients a join end_clients e on e.id = a.end_client_id where a.client_id = ${id} order by a.status, e.name`);
  }

  /**
   * Associates an existing brand with this advertiser. If another advertiser already promotes the brand the caller
   * must confirm (409 CONFIRM_SHARED_BRAND lists the other advertisers); the brand record itself is never duplicated.
   */
  @Post(':id/end-clients')
  @RequirePermissions('clients.manage')
  async associate(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(advertiserEndClientSchema)) b: z.infer<typeof advertiserEndClientSchema>) {
    const adv = await this.advertiser(me, id);
    const e = (await this.db.select().from(endClients).where(and(eq(endClients.id, b.endClientId), eq(endClients.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('End client');
    if (e.status !== 'active') throw new AppError('END_CLIENT_INACTIVE', `${e.name} is inactive`);
    const existing = (await this.db.select().from(advertiserEndClients).where(and(eq(advertiserEndClients.clientId, id), eq(advertiserEndClients.endClientId, e.id))))[0];
    if (existing?.status === 'active') return { ok: true, alreadyAssociated: true };
    const others = await rows<{ id: string; name: string }>(this.db, sql`select cl.id, cl.name from advertiser_end_clients a join clients cl on cl.id = a.client_id where a.end_client_id = ${e.id} and a.client_id <> ${id} and a.status = 'active' order by cl.name`);
    if (others.length && !b.confirmSharedBrand) {
      throw new AppError('CONFIRM_SHARED_BRAND', `${e.name} is already promoted through ${others.map((o) => o.name).join(', ')}. Confirm that ${adv.name} also runs campaigns for this brand.`, 409, { advertisers: others });
    }
    const confirmedBy = others.length ? me.id : null;
    if (existing) await this.db.update(advertiserEndClients).set({ status: 'active', note: b.note ?? existing.note, sharedBrandConfirmedBy: confirmedBy, updatedAt: new Date() }).where(and(eq(advertiserEndClients.clientId, id), eq(advertiserEndClients.endClientId, e.id)));
    else await this.db.insert(advertiserEndClients).values({ tenantId: me.tenantId, clientId: id, endClientId: e.id, note: b.note ?? null, sharedBrandConfirmedBy: confirmedBy, createdBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'end_client.associate', entityType: 'end_client', entityId: e.id, summary: `${e.name} ↔ ${adv.name}${others.length ? ` (shared brand confirmed; also with ${others.map((o) => o.name).join(', ')})` : ''}` });
    return { ok: true, sharedWith: others };
  }

  /** Ends the relationship for new campaigns. Existing campaigns keep their end client. */
  @Post(':id/end-clients/:endClientId/deactivate')
  @HttpCode(200)
  @RequirePermissions('clients.manage')
  async deactivate(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('endClientId', ParseUUIDPipe) endClientId: string) {
    const adv = await this.advertiser(me, id);
    const r = await this.db.update(advertiserEndClients).set({ status: 'inactive', updatedAt: new Date() }).where(and(eq(advertiserEndClients.clientId, id), eq(advertiserEndClients.endClientId, endClientId), eq(advertiserEndClients.tenantId, me.tenantId))).returning({ e: advertiserEndClients.endClientId });
    if (!r.length) throw notFound('Relationship');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'end_client.dissociate', entityType: 'end_client', entityId: endClientId, summary: `relationship with ${adv.name} ended` });
    return { ok: true };
  }

  /** Advertiser-level report (campaigns the user may see; money only with commercial.view). */
  @Get(':id/report')
  @RequirePermissions('clients.view')
  async report(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const adv = await this.advertiser(me, id);
    const p = await performance(this.db, me, sql`c.client_id = ${id}`);
    return {
      advertiser: { id: adv.id, code: adv.code, name: adv.name },
      totals: p.totals,
      byEndClient: p.groupBy((c) => c.endClientId, (c) => c.endClientName ?? 'No end client'),
      byCampaignType: p.groupBy((c) => c.campaignType, (c) => c.campaignType),
      byQualificationModel: p.groupBy((c) => c.qualificationModelId, (c) => c.qualificationModel ?? 'Not set'),
      campaigns: p.campaigns,
    };
  }

  private async advertiser(me: RequestUser, id: string) {
    await assertClientVisible(this.db, me, id);
    const c = (await this.db.select().from(clients).where(and(eq(clients.id, id), eq(clients.tenantId, me.tenantId))))[0];
    if (!c) throw notFound('Advertiser');
    return c;
  }
}

@Module({ controllers: [EndClientsController, AdvertiserRelationsController] })
export class EndClientsModule {}
