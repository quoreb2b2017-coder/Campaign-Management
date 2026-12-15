import { ForbiddenException } from '@nestjs/common';
import type { PermissionKey } from '@leadsmatics/contracts';
import { sql, SQL } from 'drizzle-orm';
import type { RequestUser } from './auth';

/**
 * Record-level scope. Returns a SQL condition on the `campaigns c` alias deciding which campaigns
 * a user may see for a scoped permission.
 *  - global:   every campaign in the tenant
 *  - campaign: campaigns where the user is owner, account, campaign or operations manager
 *  - team:     campaigns allocated to the user's teams or team members
 *  - own:      campaigns allocated to the user, or with leads assigned to them
 */
export function campaignScopeSql(user: RequestUser, perm: PermissionKey = 'campaigns.view', alias = 'c'): SQL {
  const scope = user.permissions[perm];
  const a = sql.raw(alias);
  const tenant = sql`${a}.tenant_id = ${user.tenantId}`;
  if (!scope) return sql`false`;
  if (scope === 'global') return tenant;
  if (scope === 'campaign') {
    return sql`${tenant} and (${a}.owner_id = ${user.id} or ${a}.account_manager_id = ${user.id} or ${a}.campaign_manager_id = ${user.id} or ${a}.operations_manager_id = ${user.id} or ${a}.created_by = ${user.id}
      or exists (select 1 from clients cl where cl.id = ${a}.client_id and cl.account_manager_id = ${user.id})
      or exists (select 1 from campaign_members cm where cm.campaign_id = ${a}.id and cm.user_id = ${user.id} and cm.removed_at is null))`;
  }
  const ids = scope === 'team' ? user.teamMemberIds : [user.id];
  const teamIds = scope === 'team' ? user.teamIds : [];
  const idList = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  const teamCond = teamIds.length ? sql` or al.team_id in (${sql.join(teamIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``;
  return sql`${tenant} and (exists (select 1 from allocations al where al.campaign_id = ${a}.id and (al.user_id in (${idList})${teamCond}))
    or exists (select 1 from leads ls where ls.campaign_id = ${a}.id and ls.assigned_user_id in (${idList})))`;
}

/**
 * Condition on the `clients` alias for `clients.view` (advertisers).
 *  - global:   every advertiser in the tenant
 *  - campaign: advertisers the user manages or created, or that have a campaign in the user's campaign scope
 *  - team/own: advertisers the user manages or created
 */
export function clientScopeSql(user: RequestUser, alias = 'cl'): SQL {
  const scope = user.permissions['clients.view'];
  const a = sql.raw(alias);
  const tenant = sql`${a}.tenant_id = ${user.tenantId}`;
  if (!scope) return sql`false`;
  if (scope === 'global') return tenant;
  const mine = sql`(${a}.account_manager_id = ${user.id} or ${a}.created_by = ${user.id})`;
  if (scope !== 'campaign' || !user.permissions['campaigns.view']) return sql`${tenant} and ${mine}`;
  return sql`${tenant} and (${mine} or exists (select 1 from campaigns c2 where c2.client_id = ${a}.id and ${campaignScopeSql(user, 'campaigns.view', 'c2')}))`;
}

/** Condition on the `leads l` alias for `leads.view`. */
export function leadScopeSql(user: RequestUser, alias = 'l'): SQL {
  const scope = user.permissions['leads.view'];
  const a = sql.raw(alias);
  const tenant = sql`${a}.tenant_id = ${user.tenantId}`;
  if (!scope) return sql`false`;
  if (scope === 'global') return tenant;
  if (scope === 'campaign') {
    return sql`${tenant} and exists (select 1 from campaigns c where c.id = ${a}.campaign_id and ${campaignScopeSql(user, 'leads.view', 'c')})`;
  }
  const ids = scope === 'team' ? user.teamMemberIds : [user.id];
  return sql`${tenant} and ${a}.assigned_user_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`;
}

export function assertTenant(user: RequestUser, row: { tenantId: string } | undefined | null, what = 'Record') {
  if (!row || row.tenantId !== user.tenantId) throw new ForbiddenException(`${what} not available`);
}

/** Removes commercial fields for users without `commercial.view`. */
export function maskCommercial<T extends Record<string, unknown>>(user: RequestUser, row: T): T {
  if (user.permissions['commercial.view']) return row;
  const copy: Record<string, unknown> = { ...row };
  for (const k of ['cpl', 'budget', 'campaignValue', 'deliveredValue', 'acceptedValue', 'paymentTerms', 'billingModel', 'contractedQuantity']) delete copy[k];
  return copy as T;
}

/** Masks personal data for users without `leads.pii` (e.g. auditors). */
export function maskEmail(user: RequestUser, email: string | null | undefined): string | null {
  if (!email) return null;
  if (user.permissions['leads.pii']) return email;
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}***@${domain ?? ''}`;
}
export function maskPhone(user: RequestUser, phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (user.permissions['leads.pii']) return phone;
  return phone.replace(/\d(?=\d{2})/g, '•');
}
