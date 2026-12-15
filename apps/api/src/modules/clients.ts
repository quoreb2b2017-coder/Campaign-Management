import { Body, Controller, Get, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { clientSchema, insertionOrderSchema, listQuerySchema } from '@leadsmatics/contracts';
import { clients, Database, insertionOrders, users } from '@leadsmatics/db';
import { and, asc, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, Executor, num, rows } from '../common/db';
import { notFound, offset, paginate, ZodPipe } from '../common/http';
import { campaignScopeSql, clientScopeSql, maskCommercial } from '../common/scope';
import { audit, nextCode } from '../common/services';

@Controller('clients')
export class ClientsController {
  constructor(@Inject(DB) private db: Database) {}

  @Get()
  @RequirePermissions('clients.view')
  async list(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listQuerySchema.extend({ status: z.enum(['active', 'inactive']).optional() }))) q: z.infer<typeof listQuerySchema> & { status?: string }) {
    const conds = [eq(clients.tenantId, me.tenantId), clientScopeSql(me, 'clients')];
    if (q.q) conds.push(or(ilike(clients.name, `%${q.q}%`), ilike(clients.code, `%${q.q}%`))!);
    if (q.status) conds.push(eq(clients.status, q.status));
    const where = and(...conds);
    const [{ total }] = await this.db.select({ total: count() }).from(clients).where(where);
    const list = await this.db
      .select({ id: clients.id, code: clients.code, name: clients.name, website: clients.website, industry: clients.industry, country: clients.country, status: clients.status, accountManager: users.fullName, accountManagerId: clients.accountManagerId, createdAt: clients.createdAt })
      .from(clients)
      .leftJoin(users, eq(users.id, clients.accountManagerId))
      .where(where)
      .orderBy(asc(clients.name))
      .limit(q.pageSize)
      .offset(offset(q.page, q.pageSize));
    const ids = list.map((c) => c.id);
    const stats = ids.length
      ? await rows<{ client_id: string; campaigns: number; live: number }>(
          this.db,
          sql`select client_id, count(*)::int campaigns, count(*) filter (where status = 'live')::int live from campaigns where client_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) group by client_id`,
        )
      : [];
    const brands = ids.length
      ? await rows<{ client_id: string; n: number }>(this.db, sql`select client_id, count(*)::int n from advertiser_end_clients where status = 'active' and client_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) group by client_id`)
      : [];
    return paginate(list.map((c) => ({ ...c, campaignCount: stats.find((s) => s.client_id === c.id)?.campaigns ?? 0, liveCount: stats.find((s) => s.client_id === c.id)?.live ?? 0, endClientCount: brands.find((b) => b.client_id === c.id)?.n ?? 0 })), total, q.page, q.pageSize);
  }

  @Get('options')
  async options(@CurrentUser() me: RequestUser) {
    // Advertisers in client scope, or (without client rights) the advertisers of campaigns the user can see.
    const scope = can(me, 'clients.view') ? clientScopeSql(me, 'clients') : can(me, 'campaigns.view') ? sql`exists (select 1 from campaigns c where c.client_id = ${clients.id} and ${campaignScopeSql(me)})` : sql`false`;
    return this.db.select({ id: clients.id, name: clients.name, code: clients.code }).from(clients).where(and(eq(clients.tenantId, me.tenantId), eq(clients.status, 'active'), scope)).orderBy(asc(clients.name));
  }

  @Get(':id')
  @RequirePermissions('clients.view')
  async get(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await assertClientVisible(this.db, me, id);
    const c = (await this.db.select().from(clients).where(and(eq(clients.id, id), eq(clients.tenantId, me.tenantId))))[0];
    if (!c) throw notFound('Advertiser');
    const ios = await this.db.select().from(insertionOrders).where(eq(insertionOrders.clientId, id)).orderBy(desc(insertionOrders.createdAt));
    const ioUse = await rows<{ insertion_order_id: string; allocated: number }>(this.db, sql`select insertion_order_id, sum(target_quantity)::int allocated from campaigns where client_id = ${id} and insertion_order_id is not null and status not in ('cancelled') group by insertion_order_id`);
    const camps = await rows<Record<string, unknown>>(this.db, sql`select c.id, c.code, c.name, c.status, c.type, coalesce(t.label, c.type) type_label, e.id end_client_id, e.name end_client_name, c.external_campaign_id, c.target_quantity, c.starts_on, c.ends_on from campaigns c left join campaign_types t on t.id = c.campaign_type_id left join end_clients e on e.id = c.end_client_id where c.client_id = ${id} and ${campaignScopeSql(me)} order by c.created_at desc`);
    const am = c.accountManagerId ? (await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, c.accountManagerId)))[0] : null;
    return {
      ...c,
      // Standing commercial terms follow the same rule as CPL and budgets.
      commercialTerms: can(me, 'commercial.view') ? c.commercialTerms : undefined,
      accountManager: am?.fullName ?? null,
      insertionOrders: ios.map((io) => maskCommercial(me, { ...io, cpl: num(io.cpl), allocatedQuantity: ioUse.find((u) => u.insertion_order_id === io.id)?.allocated ?? 0 })),
      campaigns: camps,
    };
  }

  @Post()
  @RequirePermissions('clients.manage')
  async create(@CurrentUser() me: RequestUser, @Body(new ZodPipe(clientSchema)) body: z.infer<typeof clientSchema>) {
    const id = uuidv7();
    return this.db.transaction(async (tx) => {
      const code = (await nextCode(tx, me.tenantId, 'client', 'CL', 4)).replace(/-\d{4}-/, '-');
      await tx.insert(clients).values({ ...body, billingEmail: body.billingEmail || null, primaryContactEmail: body.primaryContactEmail || null, id, code, tenantId: me.tenantId, createdBy: me.id });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'client.create', entityType: 'client', entityId: id, summary: `${code} ${body.name}` });
      return { id, code };
    });
  }

  @Patch(':id')
  @RequirePermissions('clients.manage')
  async update(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(clientSchema.partial())) body: Partial<z.infer<typeof clientSchema>>) {
    await assertClientVisible(this.db, me, id);
    const r = await this.db.update(clients).set({ ...body, billingEmail: body.billingEmail === '' ? null : body.billingEmail, primaryContactEmail: body.primaryContactEmail === '' ? null : body.primaryContactEmail, updatedAt: new Date() }).where(and(eq(clients.id, id), eq(clients.tenantId, me.tenantId))).returning({ name: clients.name });
    if (!r.length) throw notFound('Client');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'client.update', entityType: 'client', entityId: id, summary: r[0].name, after: body });
    return { ok: true };
  }

  @Post(':id/insertion-orders')
  @RequirePermissions('clients.manage', 'commercial.edit')
  async addIo(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(insertionOrderSchema)) body: z.infer<typeof insertionOrderSchema>) {
    await assertClientVisible(this.db, me, id);
    const c = (await this.db.select().from(clients).where(and(eq(clients.id, id), eq(clients.tenantId, me.tenantId))))[0];
    if (!c) throw notFound('Client');
    const ioId = uuidv7();
    await this.db.insert(insertionOrders).values({ ...body, cpl: String(body.cpl), id: ioId, tenantId: me.tenantId, clientId: id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'io.create', entityType: 'insertion_order', entityId: ioId, summary: `${body.ioNumber} for ${c.name}` });
    return { id: ioId };
  }
}

/**
 * Refuses an advertiser outside the user's client scope with 404 (as if it did not exist). Users without
 * `clients.view` never reach advertiser endpoints (the guard stops them first).
 */
export async function assertClientVisible(ex: Executor, me: RequestUser, clientId: string) {
  const hit = await rows(ex, sql`select 1 from clients where id = ${clientId} and ${clientScopeSql(me, 'clients')}`);
  if (!hit.length) throw notFound('Advertiser');
}

@Module({ controllers: [ClientsController] })
export class ClientsModule {}
