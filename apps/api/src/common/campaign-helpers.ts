import { ForbiddenException } from '@nestjs/common';
import type { PermissionKey } from '@leadsmatics/contracts';
import { campaigns, Database } from '@leadsmatics/db';
import { sql } from 'drizzle-orm';
import type { RequestUser } from './auth';
import { Executor, num, rows } from './db';
import { notFound } from './http';
import { campaignScopeSql } from './scope';

export type CampaignRow = typeof campaigns.$inferSelect;

/** Loads a campaign the user may see (by scope), or throws. */
export async function loadCampaign(ex: Executor, user: RequestUser, id: string, perm: PermissionKey = 'campaigns.view'): Promise<CampaignRow> {
  const found = await rows<{ id: string }>(ex, sql`select c.id from campaigns c where c.id = ${id} and ${campaignScopeSql(user, perm)}`);
  if (!found.length) {
    const exists = await rows(ex, sql`select 1 from campaigns where id = ${id} and tenant_id = ${user.tenantId}`);
    if (exists.length) throw new ForbiddenException('This campaign is outside your access');
    throw notFound('Campaign');
  }
  const [c] = await (ex as Database).select().from(campaigns).where(sql`${campaigns.id} = ${id}`);
  return c;
}

/** Locks the campaign row for the rest of the transaction (allocation and batch creation). */
export async function lockCampaign(ex: Executor, id: string) {
  await ex.execute(sql`select id from campaigns where id = ${id} for update`);
}

export interface Counts {
  generated: number;
  approved: number;
  delivered: number;
  accepted: number;
  rejected: number;
  pendingQa: number;
  pendingValidation: number;
  readyForDelivery: number;
  inPipeline: number;
  total: number;
}

export async function campaignCounts(ex: Executor, ids: string[]): Promise<Record<string, Counts>> {
  if (!ids.length) return {};
  const list = await rows<Record<string, unknown>>(
    ex,
    sql`select campaign_id,
          count(*) filter (where current_version_no > 0)::int generated,
          count(*) filter (where stage in ('delivery','client_review'))::int approved,
          count(*) filter (where delivered_at is not null)::int delivered,
          count(*) filter (where client_decision = 'accepted')::int accepted,
          count(*) filter (where client_decision = 'rejected')::int rejected,
          count(*) filter (where stage = 'qa' and stage_status in ('pending','on_hold'))::int pending_qa,
          count(*) filter (where stage = 'validation' and stage_status = 'pending')::int pending_validation,
          count(*) filter (where stage = 'delivery' and stage_status = 'pending')::int ready,
          count(*) filter (where stage not in ('closed','client_review','delivery'))::int in_pipeline,
          count(*)::int total
        from leads where campaign_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) group by campaign_id`,
  );
  const out: Record<string, Counts> = {};
  for (const id of ids) out[id] = { generated: 0, approved: 0, delivered: 0, accepted: 0, rejected: 0, pendingQa: 0, pendingValidation: 0, readyForDelivery: 0, inPipeline: 0, total: 0 };
  for (const r of list) {
    out[r.campaign_id as string] = {
      generated: num(r.generated), approved: num(r.approved), delivered: num(r.delivered), accepted: num(r.accepted), rejected: num(r.rejected),
      pendingQa: num(r.pending_qa), pendingValidation: num(r.pending_validation), readyForDelivery: num(r.ready), inPipeline: num(r.in_pipeline), total: num(r.total),
    };
  }
  return out;
}

/** Users holding a permission (for routing notifications). */
export async function usersWithPermission(ex: Executor, tenantId: string, perm: PermissionKey): Promise<string[]> {
  const r = await rows<{ id: string }>(
    ex,
    sql`select distinct u.id from users u join user_roles ur on ur.user_id = u.id join role_permissions rp on rp.role_id = ur.role_id
        where u.tenant_id = ${tenantId} and u.is_active and rp.permission_key = ${perm}`,
  );
  return r.map((x) => x.id);
}

export async function allocatedUserIds(ex: Executor, campaignId: string): Promise<string[]> {
  const r = await rows<{ id: string }>(
    ex,
    sql`select distinct coalesce(a.user_id, tm.user_id) as id from allocations a left join team_members tm on tm.team_id = a.team_id
        where a.campaign_id = ${campaignId} and a.status = 'active'`,
  );
  return r.map((x) => x.id).filter(Boolean);
}

/** Leads moved into delivery (validation passed) per day over the last 7 days. */
export async function last7Approved(ex: Executor, campaignId: string): Promise<number> {
  const [r] = await rows<{ n: number }>(
    ex,
    sql`select count(*)::int n from lead_events where campaign_id = ${campaignId} and to_stage = 'delivery' and occurred_at > now() - interval '7 days'`,
  );
  return num(r?.n);
}
