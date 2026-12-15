import { Controller, Get, Headers, HttpCode, Inject, Module, UnauthorizedException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { LEAD_STAGES } from '@leadsmatics/contracts';
import { Database, notifications } from '@leadsmatics/db';
import { campaignMetrics, healthScore, pacing } from '@leadsmatics/rules';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { can, CurrentUser, Public, RequestUser, RequirePermissions } from '../common/auth';
import { campaignCounts, last7Approved } from '../common/campaign-helpers';
import { DB, num, ping, rows } from '../common/db';
import { today } from '../common/http';
import { JobsService, StorageService } from '../common/services';
import { campaignScopeSql, clientScopeSql, leadScopeSql, maskEmail } from '../common/scope';
import { projectScopeSql } from './data-intelligence/shared';

@Controller()
export class InsightsController {
  constructor(@Inject(DB) private db: Database, private storage: StorageService, private jobs: JobsService) {}

  /**
   * Runs every queued background job. Called by Vercel Cron (vercel.json), which sends
   * "Authorization: Bearer $CRON_SECRET". Picks up anything a function stopped before finishing.
   */
  @Public()
  @Get('jobs/run')
  async runJobs(@Headers('authorization') auth?: string) {
    const secret = process.env.CRON_SECRET;
    if (!secret || auth !== `Bearer ${secret}`) throw new UnauthorizedException();
    return { processed: await this.jobs.runUntilEmpty() };
  }

  /** Checks both Supabase services the app depends on: the database and the storage bucket. */
  @Public()
  @Get('health')
  async health() {
    const [database, storage] = await Promise.all([ping(), this.storage.ping()]);
    return { status: database && storage ? 'ok' : 'degraded', supabase: { database: database ? 'ok' : 'down', storage: storage ? 'ok' : 'down' }, time: new Date().toISOString() };
  }

  /* ---------------- Dashboards ---------------- */

  /** Every number here is counted from records at request time; nothing is stored or estimated. */
  @Get('dashboard/summary')
  @RequirePermissions('campaigns.view')
  async summary(@CurrentUser() me: RequestUser, @Query('clientId') clientId?: string, @Query('days') daysRaw?: string) {
    const days = Math.min(90, Math.max(7, Number(daysRaw) || 14));
    const cScope = sql`${campaignScopeSql(me)}${clientId ? sql` and c.client_id = ${clientId}` : sql``}`;
    const statusRows = await rows<{ status: string; n: number }>(this.db, sql`select c.status, count(*)::int n from campaigns c where ${cScope} group by c.status`);
    const status = Object.fromEntries(statusRows.map((r) => [r.status, r.n]));
    const [t] = await rows<Record<string, unknown>>(
      this.db,
      sql`select coalesce(sum(c.target_quantity) filter (where c.status in ('live','paused')),0)::int target,
            count(*) filter (where c.status in ('live','paused','approved','scheduled'))::int in_progress
          from campaigns c where ${cScope}`,
    );
    const [l] = await rows<Record<string, unknown>>(
      this.db,
      sql`select count(*) filter (where l.current_version_no > 0)::int generated,
            count(*) filter (where l.delivered_at is not null)::int delivered,
            count(*) filter (where l.client_decision = 'accepted')::int accepted,
            count(*) filter (where l.client_decision = 'rejected')::int rejected,
            count(*) filter (where l.stage = 'qa' and l.stage_status in ('pending','on_hold'))::int pending_qa,
            count(*) filter (where l.stage = 'validation' and l.stage_status = 'pending')::int pending_validation,
            count(*) filter (where l.stage = 'delivery' and l.stage_status = 'pending')::int ready,
            coalesce(sum(c.cpl) filter (where l.client_decision = 'accepted'),0)::numeric revenue
          from leads l join campaigns c on c.id = l.campaign_id where ${cScope}`,
    );
    const [acc] = await rows<{ accepted_live: number; target_live: number }>(
      this.db,
      sql`select coalesce(sum(x.acc),0)::int accepted_live, coalesce(sum(x.target),0)::int target_live from (
            select c.target_quantity target, (select count(*) from leads l where l.campaign_id = c.id and l.client_decision = 'accepted') acc
            from campaigns c where ${cScope} and c.status in ('live','paused')) x`,
    );
    const stageRows = await rows<{ stage: string; n: number }>(this.db, sql`select l.stage, count(*)::int n from leads l join campaigns c on c.id = l.campaign_id where ${cScope} group by l.stage`);
    const daily = await rows<{ day: string; submitted: number; approved: number; delivered: number }>(
      this.db,
      sql`select to_char(d::date, 'YYYY-MM-DD') as day,
            (select count(*)::int from lead_events e join campaigns c on c.id = e.campaign_id where ${cScope} and e.event_type = 'submitted' and e.occurred_at >= d and e.occurred_at < d + interval '1 day') submitted,
            (select count(*)::int from lead_events e join campaigns c on c.id = e.campaign_id where ${cScope} and e.to_stage = 'delivery' and e.occurred_at >= d and e.occurred_at < d + interval '1 day') approved,
            (select count(*)::int from lead_events e join campaigns c on c.id = e.campaign_id where ${cScope} and e.event_type = 'delivered' and e.occurred_at >= d and e.occurred_at < d + interval '1 day') delivered
          from generate_series(date_trunc('day', now()) - make_interval(days => ${days - 1}), date_trunc('day', now()), interval '1 day') d order by d`,
    );
    const live = await rows<Record<string, unknown>>(
      this.db,
      sql`select c.id, c.code, c.name, c.status, c.priority, c.target_quantity, c.cpl, c.ends_on, c.weekend_delivery, cl.name client
          from campaigns c join clients cl on cl.id = c.client_id where ${cScope} and c.status in ('live','paused') order by c.ends_on asc limit 25`,
    );
    const counts = await campaignCounts(this.db, live.map((x) => x.id as string));
    const campaignsOut = [];
    for (const c of live) {
      const k = counts[c.id as string];
      const m = campaignMetrics({ targetQuantity: num(c.target_quantity), cpl: num(c.cpl), ...k });
      const p = pacing({ remaining: m.remaining, today: today(), endsOn: c.ends_on as string, last7Days: await last7Approved(this.db, c.id as string), weekendDelivery: c.weekend_delivery as boolean });
      campaignsOut.push({
        id: c.id, code: c.code, name: c.name, client: c.client, status: c.status, priority: c.priority, endsOn: c.ends_on, target: num(c.target_quantity),
        accepted: k.accepted, delivered: k.delivered, approved: k.approved, pendingQa: k.pendingQa, completionPct: m.completionPct, remaining: m.remaining,
        pacing: p, healthScore: healthScore({ pacing: p.status, qaPassRatePct: null, rejectionRatePct: m.rejectionRatePct }),
      });
    }
    const showMoney = can(me, 'commercial.view');
    const decided = num(l.accepted) + num(l.rejected);
    return {
      campaigns: {
        live: status.live ?? 0, inProgress: num(t.in_progress), pendingApproval: status.pending_approval ?? 0, paused: status.paused ?? 0,
        byStatus: status,
      },
      totals: {
        target: num(t.target), generated: num(l.generated), delivered: num(l.delivered), accepted: num(l.accepted), rejected: num(l.rejected),
        pendingQa: num(l.pending_qa), pendingValidation: num(l.pending_validation), readyForDelivery: num(l.ready),
        outstanding: Math.max(0, num(acc.target_live) - num(acc.accepted_live)),
        completionRatePct: num(acc.target_live) ? Math.round((num(acc.accepted_live) / num(acc.target_live)) * 1000) / 10 : 0,
        acceptanceRatePct: decided ? Math.round((num(l.accepted) / decided) * 1000) / 10 : null,
        revenue: showMoney ? Math.round(num(l.revenue) * 100) / 100 : null,
        averageCpl: showMoney && num(l.accepted) ? Math.round((num(l.revenue) / num(l.accepted)) * 100) / 100 : null,
      },
      leadsByStage: LEAD_STAGES.map((s) => ({ stage: s, count: stageRows.find((r) => r.stage === s)?.n ?? 0 })),
      daily,
      liveCampaigns: campaignsOut,
    };
  }

  /* ---------------- Finance ---------------- */

  @Get('finance/campaigns')
  @RequirePermissions('finance.view', 'commercial.view')
  async finance(@CurrentUser() me: RequestUser, @Query('status') status?: string) {
    const statuses = status ? status.split(',') : ['live', 'paused', 'delivery_complete', 'reconciled'];
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select c.id, c.code, c.name, c.status, c.currency, c.cpl, c.target_quantity, c.budget, cl.name client,
            count(l.id) filter (where l.delivered_at is not null)::int delivered,
            count(l.id) filter (where l.client_decision = 'accepted')::int accepted,
            count(l.id) filter (where l.client_decision = 'rejected')::int rejected,
            count(l.id) filter (where l.stage = 'client_review' and l.stage_status = 'pending')::int awaiting
          from campaigns c join clients cl on cl.id = c.client_id left join leads l on l.campaign_id = c.id
          where ${campaignScopeSql(me, 'finance.view')} and c.status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})
          group by c.id, cl.name order by c.code desc`,
    );
    const items = list.map((r) => {
      const cpl = num(r.cpl);
      const m = campaignMetrics({ targetQuantity: num(r.target_quantity), cpl, generated: 0, approved: 0, delivered: num(r.delivered), accepted: num(r.accepted), rejected: num(r.rejected) });
      return {
        id: r.id, code: r.code, name: r.name, client: r.client, status: r.status, currency: r.currency, cpl, targetQuantity: num(r.target_quantity), budget: r.budget === null ? null : num(r.budget),
        delivered: num(r.delivered), accepted: num(r.accepted), rejected: num(r.rejected), awaitingDecision: num(r.awaiting),
        campaignValue: m.campaignValue, deliveredValue: m.deliveredValue, acceptedValue: m.acceptedValue, pendingValue: Math.round(num(r.awaiting) * cpl * 100) / 100,
        rejectionRatePct: m.rejectionRatePct, completionPct: m.completionPct,
      };
    });
    const byCurrency: Record<string, { campaignValue: number; acceptedValue: number; pendingValue: number }> = {};
    for (const i of items) {
      const k = String(i.currency);
      byCurrency[k] ??= { campaignValue: 0, acceptedValue: 0, pendingValue: 0 };
      byCurrency[k].campaignValue += i.campaignValue;
      byCurrency[k].acceptedValue += i.acceptedValue;
      byCurrency[k].pendingValue += i.pendingValue;
    }
    return { items, totals: byCurrency };
  }

  /**
   * Role-aware home: the work this person can act on, plus anything waiting on them.
   * Each block is present only when they hold the matching permission.
   */
  @Get('dashboard/workspace')
  async workspace(@CurrentUser() me: RequestUser) {
    const out: Record<string, unknown> = {};
    if (me.permissions['leads.work']) {
      // Same definition of open work as the calling queue (work.ts): assigned or engaged, not finished.
      out.myLeads = await rows(this.db, sql`select stage, count(*)::int n from leads l where l.tenant_id = ${me.tenantId} and l.assigned_user_id = ${me.id} and l.stage in ('assigned','engaged') and l.stage_status in ('pending','in_progress','on_hold','rework') group by stage`);
      out.callbacksDue = num((await rows<{ n: string }>(this.db, sql`select count(*) n from leads l where l.tenant_id = ${me.tenantId} and l.assigned_user_id = ${me.id} and l.stage in ('assigned','engaged') and l.next_follow_up_at is not null and l.next_follow_up_at <= now()`))[0]?.n);
    }
    if (me.permissions['qa.review'] || me.permissions['qa.assign']) {
      const scope = leadScopeSql(me, 'l');
      const mine = me.permissions['qa.review'] === 'own' ? sql`and (l.qa_assignee_id = ${me.id} or l.qa_assignee_id is null)` : sql``;
      out.qaQueue = num((await rows<{ n: string }>(this.db, sql`select count(*) n from leads l where l.tenant_id = ${me.tenantId} and l.stage = 'qa' and ${scope} ${mine}`))[0]?.n);
      out.qaAssignedToMe = num((await rows<{ n: string }>(this.db, sql`select count(*) n from leads l where l.tenant_id = ${me.tenantId} and l.stage = 'qa' and l.qa_assignee_id = ${me.id}`))[0]?.n);
    }
    if (me.permissions['qa.assign']) {
      out.qaUnassigned = num((await rows<{ n: string }>(this.db, sql`select count(*) n from leads l where l.tenant_id = ${me.tenantId} and l.stage = 'qa' and l.qa_assignee_id is null and ${leadScopeSql(me, 'l')}`))[0]?.n);
    }
    if (me.permissions['validation.review']) {
      out.validationQueue = num((await rows<{ n: string }>(this.db, sql`select count(*) n from leads l where l.tenant_id = ${me.tenantId} and l.stage = 'validation' and ${leadScopeSql(me, 'l')}`))[0]?.n);
    }
    if (me.permissions['campaigns.view']) {
      out.campaigns = await rows(this.db, sql`select c.id, c.code, c.name, c.status from campaigns c where ${campaignScopeSql(me)} and c.status in ('active','approved') order by c.name limit 8`);
    }
    if (me.permissions['clients.view']) {
      out.clients = num((await rows<{ n: string }>(this.db, sql`select count(*) n from clients cl where cl.tenant_id = ${me.tenantId} and ${clientScopeSql(me, 'cl')}`))[0]?.n);
    }
    if (me.permissions['data_intelligence.view']) {
      out.dataProjects = await rows(this.db, sql`select p.id, p.code, p.name, p.status from data_projects p where p.tenant_id = ${me.tenantId} and ${projectScopeSql(me, 'p')} order by p.created_at desc limit 8`);
    }
    if (me.permissions['data_intelligence.qc.review']) {
      out.qcWaiting = num((await rows<{ n: string }>(this.db, sql`select count(*) n from data_projects p where p.tenant_id = ${me.tenantId} and p.status = 'qc_review' and ${projectScopeSql(me, 'p')}`))[0]?.n);
    }
    if (me.permissions['admin.users.manage'] || me.permissions['audit.view']) {
      out.accessReviewDue = num((await rows<{ n: string }>(this.db, sql`select count(*) n from users u where u.tenant_id = ${me.tenantId} and u.is_active and not exists (select 1 from access_reviews r where r.user_id = u.id and r.created_at > now() - interval '90 days')`))[0]?.n);
    }
    return out;
  }

  /* ---------------- Reports ---------------- */

  @Get('reports/productivity')
  @RequirePermissions('reports.view')
  async productivity(@CurrentUser() me: RequestUser, @Query('days') daysRaw?: string) {
    const days = Math.min(365, Math.max(1, Number(daysRaw) || 30));
    const scope = me.permissions['reports.view'] === 'global' && me.permissions['leads.view'] === 'global' ? sql`true` : sql`u.id in (${sql.join(me.teamMemberIds.map((i) => sql`${i}::uuid`), sql`, `)})`;
    return rows(
      this.db,
      sql`select u.id, u.full_name "name",
            (select count(*)::int from call_attempts a where a.agent_id = u.id and a.created_at > now() - make_interval(days => ${days})) calls,
            (select count(*)::int from call_attempts a where a.agent_id = u.id and a.disposition in ('interested','qualified','callback') and a.created_at > now() - make_interval(days => ${days})) contacts,
            (select count(*)::int from lead_events e where e.actor_id = u.id and e.event_type = 'submitted' and e.occurred_at > now() - make_interval(days => ${days})) submitted,
            (select count(*)::int from qa_reviews q join leads l on l.id = q.lead_id where l.submitted_by = u.id and q.decision = 'approved' and q.created_at > now() - make_interval(days => ${days})) qa_approved,
            (select count(*)::int from qa_reviews q join leads l on l.id = q.lead_id where l.submitted_by = u.id and q.decision in ('rejected','rework') and q.created_at > now() - make_interval(days => ${days})) qa_failed,
            (select count(*)::int from leads l where l.submitted_by = u.id and l.client_decision = 'rejected' and l.updated_at > now() - make_interval(days => ${days})) client_rejected
          from users u where u.tenant_id = ${me.tenantId} and u.is_active and ${scope}
            and exists (select 1 from lead_events e where e.actor_id = u.id and e.occurred_at > now() - make_interval(days => ${days}))
          order by submitted desc`,
    );
  }

  @Get('reports/quality')
  @RequirePermissions('reports.view')
  async quality(@CurrentUser() me: RequestUser) {
    const byCampaign = await rows(
      this.db,
      sql`select c.id, c.code, c.name,
            count(q.id)::int reviews, count(q.id) filter (where q.decision = 'approved')::int approved,
            count(q.id) filter (where q.decision = 'rework')::int rework, count(q.id) filter (where q.decision = 'rejected')::int rejected
          from campaigns c join leads l on l.campaign_id = c.id join qa_reviews q on q.lead_id = l.id
          where ${campaignScopeSql(me)} group by c.id order by reviews desc limit 100`,
    );
    const reasons = await rows(
      this.db,
      sql`select l.client_reason_code reason, count(*)::int n from leads l join campaigns c on c.id = l.campaign_id where ${campaignScopeSql(me)} and l.client_decision = 'rejected' group by 1 order by 2 desc`,
    );
    const closeReasons = await rows(
      this.db,
      sql`select l.close_reason reason, count(*)::int n from leads l join campaigns c on c.id = l.campaign_id where ${campaignScopeSql(me)} and l.stage = 'closed' group by 1 order by 2 desc`,
    );
    return { byCampaign, clientRejectionReasons: reasons, closeReasons };
  }

  /* ---------------- Search and notifications ---------------- */

  @Get('search')
  async search(@CurrentUser() me: RequestUser, @Query('q') q = '') {
    const term = q.trim();
    if (term.length < 2) return { campaigns: [], leads: [], clients: [] };
    const like = `%${term}%`;
    const camps = can(me, 'campaigns.view') ? await rows(this.db, sql`select c.id, c.code, c.name, c.status from campaigns c where ${campaignScopeSql(me)} and (c.name ilike ${like} or c.code ilike ${like}) order by c.created_at desc limit 8`) : [];
    const cls = can(me, 'clients.view') ? await rows(this.db, sql`select cl.id, cl.code, cl.name from clients cl where ${clientScopeSql(me)} and (cl.name ilike ${like} or cl.code ilike ${like}) limit 5`) : [];
    const lds = can(me, 'leads.view')
      ? (await rows<{ id: string; code: string; email: string; name: string; campaign: string }>(this.db, sql`select l.id, l.code, ct.email, concat_ws(' ', ct.first_name, ct.last_name) "name", c.code campaign from leads l join contacts ct on ct.id = l.contact_id join campaigns c on c.id = l.campaign_id where ${leadScopeSql(me)} and (l.code ilike ${like} or ct.email ilike ${like} or ct.last_name ilike ${like}) limit 8`)).map((x) => ({ ...x, email: maskEmail(me, x.email) }))
      : [];
    return { campaigns: camps, leads: lds, clients: cls };
  }

  @Get('notifications')
  async notifications(@CurrentUser() me: RequestUser) {
    const items = await this.db.select().from(notifications).where(eq(notifications.userId, me.id)).orderBy(desc(notifications.createdAt)).limit(50);
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from notifications where user_id = ${me.id} and read_at is null`);
    return { items, unread: n };
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  async read(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.userId, me.id)));
    return { ok: true };
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() me: RequestUser) {
    await this.db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, me.id), isNull(notifications.readAt)));
    return { ok: true };
  }
}

@Module({ controllers: [InsightsController] })
export class InsightsModule {}
