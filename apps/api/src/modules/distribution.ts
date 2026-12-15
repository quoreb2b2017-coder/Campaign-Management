import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { allocationExceptionSchema, allocationPlanSchema, assignLeadsSchema, LeadStage } from '@leadsmatics/contracts';
import { allocationExceptions, allocations, campaigns, Database, leads, teams, users } from '@leadsmatics/db';
import { checkAllocationLimit, nextStage, splitAllocation } from '@leadsmatics/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { loadCampaign, lockCampaign, usersWithPermission } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { campaignScopeSql } from '../common/scope';
import { audit, campaignEvent, leadEvent, notify } from '../common/services';
import { ScreeningService } from './data-intelligence/screening';

type Plan = z.infer<typeof allocationPlanSchema>;

async function allocationTotals(ex: Executor, campaignId: string) {
  const [r] = await rows<{ allocated: number; extra: number }>(
    ex,
    sql`select (select coalesce(sum(quantity),0)::int from allocations where campaign_id = ${campaignId} and status <> 'closed') allocated,
               (select coalesce(sum(extra_quantity),0)::int from allocation_exceptions where campaign_id = ${campaignId} and status = 'approved') extra`,
  );
  return { allocated: num(r.allocated), extra: num(r.extra) };
}

@Controller()
export class DistributionController {
  constructor(@Inject(DB) private db: Database, private screening: ScreeningService) {}

  @Get('distribution/overview')
  @RequirePermissions('allocation.view')
  async overview(@CurrentUser() me: RequestUser) {
    return rows(
      this.db,
      sql`select c.id, c.code, c.name, c.status, c.target_quantity "targetQuantity", c.ends_on "endsOn",
            (select coalesce(sum(quantity),0)::int from allocations a where a.campaign_id = c.id and a.status <> 'closed') allocated,
            (select count(*)::int from leads l where l.campaign_id = c.id and l.assigned_user_id is not null) assigned,
            (select count(*)::int from leads l where l.campaign_id = c.id and l.current_version_no > 0) submitted,
            (select count(*)::int from allocation_exceptions e where e.campaign_id = c.id and e.status = 'pending') "pendingExceptions"
          from campaigns c where ${campaignScopeSql(me, 'campaigns.view')} and c.status in ('approved','scheduled','live','paused')
          order by c.ends_on asc`,
    );
  }

  @Get('campaigns/:id/allocations')
  @RequirePermissions('allocation.view')
  async list(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await loadCampaign(this.db, me, id);
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select a.id, a.model, a.quantity, a.daily_limit "dailyLimit", a.due_on "dueOn", a.status, a.created_at "createdAt", a.user_id "userId", a.team_id "teamId",
            u.full_name "userName", t.name "teamName", cb.full_name "createdBy",
            (select count(*)::int from leads l where l.campaign_id = a.campaign_id and (l.assigned_user_id = a.user_id or l.assigned_user_id in (select tm.user_id from team_members tm where tm.team_id = a.team_id))) assigned,
            (select count(*)::int from leads l where l.campaign_id = a.campaign_id and l.current_version_no > 0 and (l.submitted_by = a.user_id or l.submitted_by in (select tm.user_id from team_members tm where tm.team_id = a.team_id))) submitted,
            (select count(*)::int from leads l where l.campaign_id = a.campaign_id and l.stage in ('delivery','client_review') and (l.submitted_by = a.user_id or l.submitted_by in (select tm.user_id from team_members tm where tm.team_id = a.team_id))) approved
          from allocations a left join users u on u.id = a.user_id left join teams t on t.id = a.team_id left join users cb on cb.id = a.created_by
          where a.campaign_id = ${id} order by a.created_at`,
    );
    const totals = await allocationTotals(this.db, id);
    const exceptions = await rows(this.db, sql`select e.id, e.extra_quantity "extraQuantity", e.reason, e.status, e.created_at "createdAt", r.full_name "requestedBy", d.full_name "decidedBy" from allocation_exceptions e join users r on r.id = e.requested_by left join users d on d.id = e.decided_by where e.campaign_id = ${id} order by e.created_at desc`);
    const [unassigned] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from leads where campaign_id = ${id} and assigned_user_id is null and stage in ('verified','assigned','engaged') and stage_status = 'pending'`);
    return { target: c.targetQuantity, ...totals, available: Math.max(0, c.targetQuantity + totals.extra - totals.allocated), allocations: list, exceptions, unassignedReady: num(unassigned.n) };
  }

  @Post('campaigns/:id/allocations/preview')
  @HttpCode(200)
  @RequirePermissions('allocation.manage')
  async preview(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(allocationPlanSchema)) plan: Plan) {
    const c = await loadCampaign(this.db, me, id);
    return this.evaluate(this.db, c.id, c.targetQuantity, plan);
  }

  private async evaluate(ex: Executor, campaignId: string, target: number, plan: Plan) {
    const targets = plan.targets.map((t, i) => ({ id: String(i), percentage: t.percentage, quantity: t.quantity, performance: 1 }));
    if (plan.model === 'performance') {
      // Weight by each person's accepted-or-approved leads in the last 30 days (minimum weight 1).
      const userIds = plan.targets.map((t) => t.userId).filter(Boolean) as string[];
      const perf = userIds.length
        ? await rows<{ id: string; n: number }>(ex, sql`select submitted_by id, count(*)::int n from leads where submitted_by in (${sql.join(userIds.map((u) => sql`${u}::uuid`), sql`, `)}) and stage in ('delivery','client_review') and updated_at > now() - interval '30 days' group by submitted_by`)
        : [];
      plan.targets.forEach((t, i) => (targets[i].performance = 1 + (perf.find((p) => p.id === t.userId)?.n ?? 0)));
    }
    const split = splitAllocation(plan.model, plan.total, targets);
    const totals = await allocationTotals(ex, campaignId);
    const guard = checkAllocationLimit({ target, alreadyAllocated: totals.allocated, requested: plan.total, approvedExtra: totals.extra });
    return { ...split, quantities: plan.targets.map((t, i) => ({ ...t, quantity: split.quantities[String(i)] ?? 0 })), limit: guard, ...totals, target };
  }

  @Post('campaigns/:id/allocations')
  @RequirePermissions('allocation.manage')
  async create(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(allocationPlanSchema)) plan: Plan) {
    if (plan.targets.some((t) => !!t.userId === !!t.teamId)) throw new AppError('TARGET', 'Each line needs either a person or a team');
    return this.db.transaction(async (tx) => {
      await lockCampaign(tx, id);
      const c = await loadCampaign(tx, me, id);
      if (['reconciled', 'archived', 'cancelled', 'draft', 'pending_approval'].includes(c.status)) throw new AppError('NOT_ALLOCATABLE', 'Work can be allocated once the campaign is approved');
      const ev = await this.evaluate(tx, id, c.targetQuantity, plan);
      if (!ev.ok) throw new AppError('SPLIT', ev.error ?? 'Allocation does not add up');
      if (!ev.limit.ok) {
        throw new AppError('ALLOCATION_EXCEEDS_TARGET', `This plan is ${ev.limit.excess} over the campaign target (${ev.limit.available} available). Request an exception from Management.`, 422, ev.limit);
      }
      if (me.permissions['allocation.manage'] === 'team') {
        const allowed = new Set([...me.teamMemberIds]);
        const teamsAllowed = new Set(me.teamIds);
        if (plan.targets.some((t) => (t.userId && !allowed.has(t.userId)) || (t.teamId && !teamsAllowed.has(t.teamId)))) throw new ForbiddenException('Team leaders can only allocate to their own team');
      }
      const ids: string[] = [];
      for (const t of ev.quantities) {
        if (!t.quantity) continue;
        const aid = uuidv7();
        ids.push(aid);
        await tx.insert(allocations).values({ id: aid, tenantId: me.tenantId, campaignId: id, userId: t.userId ?? null, teamId: t.teamId ?? null, model: plan.model, quantity: t.quantity, dailyLimit: t.dailyLimit ?? null, dueOn: plan.dueOn ?? null, createdBy: me.id });
      }
      const userIds = ev.quantities.map((t) => t.userId).filter(Boolean) as string[];
      const teamIds = ev.quantities.map((t) => t.teamId).filter(Boolean) as string[];
      const leaders = teamIds.length ? (await tx.select({ id: teams.leaderId }).from(teams).where(inArray(teams.id, teamIds))).map((x) => x.id) : [];
      await notify(tx, me.tenantId, [...userIds, ...leaders], { title: `New assignment: ${c.code}`, body: `${c.name}. Read the specification before starting.`, link: `/campaigns/${id}?tab=specifications` });
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'allocated', note: `${plan.total} across ${ids.length} line(s), ${plan.model}` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'allocation.create', entityType: 'campaign', entityId: id, summary: `${c.code}: ${plan.total} allocated (${plan.model})`, after: ev.quantities });
      return { ids };
    });
  }

  @Patch('allocations/:id')
  @RequirePermissions('allocation.manage')
  async update(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ status: z.enum(['active', 'paused', 'closed']).optional(), quantity: z.coerce.number().int().min(0).optional(), dailyLimit: z.coerce.number().int().positive().nullable().optional() }))) body: { status?: string; quantity?: number; dailyLimit?: number | null }) {
    return this.db.transaction(async (tx) => {
      const a = (await tx.select().from(allocations).where(and(eq(allocations.id, id), eq(allocations.tenantId, me.tenantId))))[0];
      if (!a) throw notFound('Allocation');
      await lockCampaign(tx, a.campaignId);
      const c = await loadCampaign(tx, me, a.campaignId);
      if (body.quantity !== undefined && body.quantity > a.quantity) {
        const totals = await allocationTotals(tx, a.campaignId);
        const g = checkAllocationLimit({ target: c.targetQuantity, alreadyAllocated: totals.allocated, requested: body.quantity - a.quantity, approvedExtra: totals.extra });
        if (!g.ok) throw new AppError('ALLOCATION_EXCEEDS_TARGET', `Only ${g.available} more can be allocated`, 422, g);
      }
      await tx.update(allocations).set({ status: body.status ?? a.status, quantity: body.quantity ?? a.quantity, dailyLimit: body.dailyLimit === undefined ? a.dailyLimit : body.dailyLimit }).where(eq(allocations.id, id));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: a.campaignId, actorId: me.id, type: 'allocation_changed', note: JSON.stringify(body) });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'allocation.update', entityType: 'allocation', entityId: id, before: a, after: body });
      return { ok: true };
    });
  }

  /* ---------------- Exceptions (four-eyes) ---------------- */

  @Post('campaigns/:id/allocation-exceptions')
  @RequirePermissions('allocation.exception.request')
  async requestException(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(allocationExceptionSchema)) body: z.infer<typeof allocationExceptionSchema>) {
    const c = await loadCampaign(this.db, me, id);
    const eid = uuidv7();
    await this.db.insert(allocationExceptions).values({ id: eid, tenantId: me.tenantId, campaignId: id, extraQuantity: body.extraQuantity, reason: body.reason, requestedBy: me.id });
    await notify(this.db, me.tenantId, (await usersWithPermission(this.db, me.tenantId, 'allocation.exception.approve')).filter((u) => u !== me.id), { title: `Allocation exception: ${c.code}`, body: `+${body.extraQuantity}: ${body.reason}`, link: `/distribution?exceptions=1` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'allocation.exception_request', entityType: 'campaign', entityId: id, summary: `+${body.extraQuantity} requested for ${c.code}` });
    return { id: eid };
  }

  @Get('allocation-exceptions')
  @RequirePermissions('allocation.view')
  async exceptions(@CurrentUser() me: RequestUser, @Query('status') status = 'pending') {
    return rows(this.db, sql`select e.id, e.extra_quantity "extraQuantity", e.reason, e.status, e.created_at "createdAt", c.id "campaignId", c.code "campaignCode", c.name "campaignName", r.full_name "requestedBy" from allocation_exceptions e join campaigns c on c.id = e.campaign_id join users r on r.id = e.requested_by where e.tenant_id = ${me.tenantId} and e.status = ${status} order by e.created_at desc`);
  }

  @Post('allocation-exceptions/:id/decide')
  @HttpCode(200)
  @RequirePermissions('allocation.exception.approve')
  async decide(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ approve: z.boolean() }))) body: { approve: boolean }) {
    const e = (await this.db.select().from(allocationExceptions).where(and(eq(allocationExceptions.id, id), eq(allocationExceptions.tenantId, me.tenantId))))[0];
    if (!e) throw notFound('Exception');
    if (e.status !== 'pending') throw new AppError('DECIDED', 'This request was already decided');
    if (e.requestedBy === me.id) throw new AppError('FOUR_EYES', 'You cannot approve your own exception request');
    await this.db.update(allocationExceptions).set({ status: body.approve ? 'approved' : 'rejected', decidedBy: me.id, decidedAt: new Date() }).where(eq(allocationExceptions.id, id));
    await notify(this.db, me.tenantId, [e.requestedBy], { title: `Allocation exception ${body.approve ? 'approved' : 'rejected'}`, body: `+${e.extraQuantity}`, link: `/campaigns/${e.campaignId}?tab=distribution` });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: `allocation.exception_${body.approve ? 'approve' : 'reject'}`, entityType: 'allocation_exception', entityId: id, summary: `+${e.extraQuantity}` });
    return { ok: true };
  }

  /* ---------------- Assigning leads to people ---------------- */

  @Post('campaigns/:id/assign')
  @HttpCode(200)
  @RequirePermissions('allocation.manage')
  async assign(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assignLeadsSchema)) body: z.infer<typeof assignLeadsSchema>) {
    return this.db.transaction(async (tx) => {
      await lockCampaign(tx, id);
      const c = await loadCampaign(tx, me, id);
      const u = (await tx.select().from(users).where(and(eq(users.id, body.userId), eq(users.tenantId, me.tenantId), eq(users.isActive, true))))[0];
      if (!u) throw notFound('User');
      if (me.permissions['allocation.manage'] === 'team' && !me.teamMemberIds.includes(body.userId)) throw new ForbiddenException('Team leaders can only assign leads to their own team');
      const [cap] = await rows<{ allowed: number; used: number }>(
        tx,
        sql`select (select coalesce(sum(quantity),0)::int from allocations a where a.campaign_id = ${id} and a.status = 'active'
                     and (a.user_id = ${body.userId} or a.team_id in (select team_id from team_members where user_id = ${body.userId}))) allowed,
                   (select count(*)::int from leads where campaign_id = ${id} and assigned_user_id = ${body.userId}) used`,
      );
      if (num(cap.allowed) === 0) throw new AppError('NOT_ALLOCATED', `${u.fullName} has no active allocation on this campaign`);
      const room = num(cap.allowed) - num(cap.used);
      if (room <= 0) throw new AppError('ALLOCATION_FULL', `${u.fullName} already has their full allocation (${cap.allowed})`);
      const workflow = c.workflow as LeadStage[];
      const target: LeadStage = workflow.includes('assigned') ? 'assigned' : (nextStage(workflow, 'verified') ?? 'engaged');
      // Every lead is screened against the DNC and suppression vaults before it reaches a person.
      // Blocked leads are closed; leads that cannot be screened stay unassigned (fail closed).
      const want = Math.min(body.count, room);
      const picked: Array<{ id: string; stage: string; stage_status: string }> = [];
      const tried: string[] = [];
      const blocked = { dnc: 0, suppressed: 0, screeningErrors: 0 };
      while (picked.length < want) {
        const exclude = tried.length ? sql` and id not in (${sql.join(tried.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
        const batch = await rows<{ id: string; stage: string; stage_status: string; contact_id: string; version: number }>(
          tx,
          sql`select id, stage, stage_status, contact_id, version from leads where campaign_id = ${id} and assigned_user_id is null and stage = 'verified' and stage_status = 'pending'${exclude}
              order by created_at limit ${want - picked.length} for update skip locked`,
        );
        if (!batch.length) break;
        tried.push(...batch.map((b) => b.id));
        const res = await this.screening.screenLeadContacts(tx, { tenantId: me.tenantId, scope: { clientId: c.clientId, campaignId: id }, items: batch.map((b) => ({ contactId: b.contact_id, leadId: b.id })), stage: 'pre_allocation', actorId: me.id });
        for (const l of batch) {
          const r = res.get(l.contact_id)?.result ?? 'error';
          if (r === 'clear') {
            await tx.update(leads).set({ assignedUserId: body.userId, stage: target, stageStatus: 'pending', updatedAt: new Date() }).where(eq(leads.id, l.id));
            await leadEvent(tx, { tenantId: me.tenantId, leadId: l.id, campaignId: id, type: 'assigned', actorId: me.id, from: { stage: l.stage, status: l.stage_status }, to: { stage: target, status: 'pending' }, payload: { assignee: body.userId } });
            picked.push(l);
          } else if (r === 'dnc' || r === 'suppressed') {
            blocked[r]++;
            await tx.update(leads).set({ stage: 'closed', stageStatus: 'failed', closeReason: r === 'dnc' ? 'do_not_contact' : 'suppressed', version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, l.id));
            await leadEvent(tx, { tenantId: me.tenantId, leadId: l.id, campaignId: id, type: 'stage_changed', actorId: me.id, from: { stage: l.stage, status: l.stage_status }, to: { stage: 'closed', status: 'failed' }, payload: { reason: `pre-allocation screening: ${r}` } });
          } else blocked.screeningErrors++;
        }
      }
      if (picked.length) await notify(tx, me.tenantId, [body.userId], { title: `${picked.length} leads assigned: ${c.code}`, body: c.name, link: '/telemarketing' });
      const skipped = blocked.dnc + blocked.suppressed;
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: id, actorId: me.id, type: 'leads_assigned', note: `${picked.length} to ${u.fullName}${skipped ? `; ${skipped} closed by DNC/suppression screening` : ''}${blocked.screeningErrors ? `; ${blocked.screeningErrors} held (screening unavailable)` : ''}` });
      return { assigned: picked.length, remainingAllocation: room - picked.length, blocked };
    });
  }

  /** Reassign: move a person's open leads to someone else (absence, attrition). */
  @Post('campaigns/:id/reassign')
  @HttpCode(200)
  @RequirePermissions('allocation.manage')
  async reassign(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ fromUserId: z.string().uuid(), toUserId: z.string().uuid() }))) body: { fromUserId: string; toUserId: string }) {
    if (!can(me, 'allocation.manage')) throw new ForbiddenException();
    return this.db.transaction(async (tx) => {
      const c = await loadCampaign(tx, me, id);
      const open = await rows<{ id: string; stage: string; stage_status: string }>(tx, sql`select id, stage, stage_status from leads where campaign_id = ${id} and assigned_user_id = ${body.fromUserId} and stage in ('assigned','engaged') for update`);
      for (const l of open) {
        await tx.update(leads).set({ assignedUserId: body.toUserId, updatedAt: new Date() }).where(eq(leads.id, l.id));
        await leadEvent(tx, { tenantId: me.tenantId, leadId: l.id, campaignId: id, type: 'reassigned', actorId: me.id, payload: { from: body.fromUserId, to: body.toUserId } });
      }
      await notify(tx, me.tenantId, [body.toUserId], { title: `${open.length} leads reassigned to you: ${c.code}`, link: '/telemarketing' });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'leads.reassign', entityType: 'campaign', entityId: id, summary: `${open.length} leads moved` });
      return { moved: open.length };
    });
  }
}

@Module({ controllers: [DistributionController] })
export class DistributionModule {}

