import { Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import {
  accessReviewSchema,
  createUserSchema,
  DEFAULT_ROLES,
  grantToTuple,
  mergeGrants,
  PermissionKey,
  roleUpdateSchema,
  Scope,
  SCOPE_RANK,
  sodConflicts,
  departmentSchema,
  listQuerySchema,
  PERMISSION_KEYS,
  PERMISSIONS,
  resetPasswordSchema,
  roleSchema,
  rolePermissionsSchema,
  settingsSchema,
  teamSchema,
  updateUserSchema,
} from '@leadsmatics/contracts';
import { accessReviews, auditLogs, Database, departments, rolePermissions, roles, teamMembers, teams, tenants, userRoles, users } from '@leadsmatics/db';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { ForbiddenException } from '@nestjs/common';
import { can, CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, num, rows } from '../common/db';
import { AppError, clientIp, notFound, offset, paginate, ZodPipe } from '../common/http';
import { audit, auditHash } from '../common/services';
import { tenantSettings } from './auth';

type CreateUser = z.infer<typeof createUserSchema>;

const PERM_META = new Map<string, { sensitive?: boolean; approval?: boolean; module: string; label: string }>(PERMISSIONS.map((p) => [p.key, p as never]));

/** Holder of any of the listed permissions (the guard decorator requires all). */
function requireAny(me: RequestUser, ...perms: PermissionKey[]) {
  if (!perms.some((p) => me.permissions[p])) throw new ForbiddenException({ code: 'FORBIDDEN', message: `You need one of: ${perms.join(', ')}` });
}
type UpdateUser = z.infer<typeof updateUserSchema>;

@Controller('admin')
export class AdminController {
  constructor(@Inject(DB) private db: Database) {}

  /* ---------------- Users ---------------- */

  @Get('users')
  @RequirePermissions('admin.users.manage')
  async listUsers(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listQuerySchema.extend({ roleId: z.string().uuid().optional(), active: z.enum(['true', 'false']).optional() }))) q: z.infer<typeof listQuerySchema> & { roleId?: string; active?: string }) {
    const conds = [eq(users.tenantId, me.tenantId)];
    if (q.q) conds.push(or(ilike(users.fullName, `%${q.q}%`), ilike(users.email, `%${q.q}%`), ilike(users.employeeCode, `%${q.q}%`))!);
    if (q.active) conds.push(eq(users.isActive, q.active === 'true'));
    if (q.roleId) conds.push(sql`exists (select 1 from user_roles ur where ur.user_id = ${users.id} and ur.role_id = ${q.roleId})`);
    const where = and(...conds);
    const [{ total }] = await this.db.select({ total: count() }).from(users).where(where);
    const list = await this.db
      .select({
        id: users.id, email: users.email, fullName: users.fullName, employeeCode: users.employeeCode, designation: users.designation, isActive: users.isActive,
        lastLoginAt: users.lastLoginAt, lockedUntil: users.lockedUntil, departmentId: users.departmentId, department: departments.name, createdAt: users.createdAt,
      })
      .from(users)
      .leftJoin(departments, eq(departments.id, users.departmentId))
      .where(where)
      .orderBy(asc(users.fullName))
      .limit(q.pageSize)
      .offset(offset(q.page, q.pageSize));
    const ids = list.map((u) => u.id);
    const rr = ids.length ? await this.db.select({ userId: userRoles.userId, id: roles.id, name: roles.name }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(inArray(userRoles.userId, ids)) : [];
    const tm = ids.length ? await this.db.select({ userId: teamMembers.userId, id: teams.id, name: teams.name }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(inArray(teamMembers.userId, ids)) : [];
    return paginate(
      list.map((u) => ({ ...u, roles: rr.filter((r) => r.userId === u.id).map(({ id, name }) => ({ id, name })), teams: tm.filter((t) => t.userId === u.id).map(({ id, name }) => ({ id, name })) })),
      total, q.page, q.pageSize,
    );
  }

  /** Lightweight list for pickers (owner, assignee). Any signed-in user may read names. */
  @Get('directory')
  async directory(@CurrentUser() me: RequestUser, @Query('role') role?: string) {
    const base = this.db
      .selectDistinct({ id: users.id, fullName: users.fullName, email: users.email })
      .from(users)
      .leftJoin(userRoles, eq(userRoles.userId, users.id))
      .leftJoin(roles, eq(roles.id, userRoles.roleId));
    const conds = [eq(users.tenantId, me.tenantId), eq(users.isActive, true)];
    if (role) conds.push(inArray(roles.key, role.split(',')));
    return base.where(and(...conds)).orderBy(asc(users.fullName));
  }

  @Get('users/:id')
  @RequirePermissions('admin.users.manage')
  async getUser(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const u = (await this.db.select().from(users).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId))))[0];
    if (!u) throw notFound('User');
    const roleIds = (await this.db.select({ id: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, id))).map((r) => r.id);
    const teamIds = (await this.db.select({ id: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.userId, id))).map((r) => r.id);
    const { passwordHash, ...safe } = u;
    return { ...safe, hasPassword: !!passwordHash, roleIds, teamIds };
  }

  @Post('users')
  @RequirePermissions('admin.users.manage')
  async createUser(@CurrentUser() me: RequestUser, @Body(new ZodPipe(createUserSchema)) body: CreateUser, @Req() req: Request) {
    const conflicts = await this.assertRoles(me, body.roleIds, body.acknowledgeConflicts);
    await this.assertTeams(me, body.teamIds);
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id, tenantId: me.tenantId, email: body.email, fullName: body.fullName, employeeCode: body.employeeCode,
        passwordHash: await hash(body.password), departmentId: body.departmentId ?? null, designation: body.designation ?? null, mustChangePassword: false,
      });
      await tx.insert(userRoles).values(body.roleIds.map((roleId) => ({ userId: id, roleId })));
      if (body.teamIds.length) await tx.insert(teamMembers).values(body.teamIds.map((teamId) => ({ teamId, userId: id })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'user.create', entityType: 'user', entityId: id, summary: `Created ${body.email}`, after: { email: body.email, roleIds: body.roleIds, teamIds: body.teamIds, departmentId: body.departmentId ?? null, designation: body.designation ?? null, acknowledgedConflicts: conflicts.map((c) => c.label) }, ip: clientIp(req) });
    });
    return { id };
  }

  @Patch('users/:id')
  @RequirePermissions('admin.users.manage')
  async updateUser(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateUserSchema)) body: UpdateUser, @Req() req: Request) {
    const u = (await this.db.select().from(users).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId))))[0];
    if (!u) throw notFound('User');
    if (body.isActive === false && id === me.id) throw new AppError('SELF_DEACTIVATE', 'You cannot deactivate your own account');
    // Nobody changes their own roles: another administrator must do it (prevents self-escalation).
    if (body.roleIds && id === me.id) throw new AppError('SELF_ROLE_CHANGE', 'You cannot change your own roles; ask another administrator', 403);
    const conflicts = body.roleIds ? await this.assertRoles(me, body.roleIds, body.acknowledgeConflicts) : [];
    if (body.teamIds) await this.assertTeams(me, body.teamIds);
    // Changing the access of someone with wider rights than yours is escalation by proxy.
    if (body.roleIds || body.isActive !== undefined) await this.assertNotWider(me, id);
    if (body.roleIds || body.isActive === false) await this.assertKeepsAnAdmin(me.tenantId, id, { isActive: body.isActive, roleIds: body.roleIds });
    const beforeRoles = (await this.db.select({ id: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, id))).map((r) => r.id);
    const beforeTeams = (await this.db.select({ id: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.userId, id))).map((r) => r.id);
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          fullName: body.fullName ?? u.fullName,
          employeeCode: body.employeeCode ?? u.employeeCode,
          departmentId: body.departmentId === undefined ? u.departmentId : body.departmentId,
          designation: body.designation === undefined ? u.designation : body.designation,
          isActive: body.isActive ?? u.isActive,
          // Deactivation and role changes end every session immediately.
          sessionsRevokedAt: body.isActive === false || body.roleIds ? new Date() : u.sessionsRevokedAt,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id));
      if (body.roleIds) {
        await tx.delete(userRoles).where(eq(userRoles.userId, id));
        await tx.insert(userRoles).values(body.roleIds.map((roleId) => ({ userId: id, roleId })));
      }
      if (body.teamIds) {
        await tx.delete(teamMembers).where(eq(teamMembers.userId, id));
        if (body.teamIds.length) await tx.insert(teamMembers).values(body.teamIds.map((teamId) => ({ teamId, userId: id })));
      }
      const action = body.isActive === false ? 'user.deactivate' : body.isActive === true && !u.isActive ? 'user.reactivate' : body.roleIds ? 'user.roles_change' : 'user.update';
      await audit(tx, {
        tenantId: me.tenantId, actorId: me.id, action, entityType: 'user', entityId: id, summary: `Updated ${u.email}`, ip: clientIp(req),
        before: { roleIds: beforeRoles, teamIds: beforeTeams, departmentId: u.departmentId, designation: u.designation, isActive: u.isActive },
        after: { ...body, acknowledgedConflicts: conflicts.map((c) => c.label) },
      });
    });
    return { ok: true };
  }

  @Post('users/:id/reset-password')
  @RequirePermissions('admin.users.manage')
  @HttpCode(200)
  async resetPassword(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(resetPasswordSchema)) body: { password: string }) {
    await this.assertNotWider(me, id);
    const r = await this.db
      .update(users)
      .set({ passwordHash: await hash(body.password), mustChangePassword: false, failedLogins: 0, lockedUntil: null, sessionsRevokedAt: new Date() })
      .where(and(eq(users.id, id), eq(users.tenantId, me.tenantId)))
      .returning({ email: users.email });
    if (!r.length) throw notFound('User');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'user.password_reset', entityType: 'user', entityId: id, summary: `Password reset for ${r[0].email}` });
    return { ok: true };
  }

  @Post('users/:id/unlock')
  @RequirePermissions('admin.users.manage')
  @HttpCode(200)
  async unlock(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId)));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'user.unlock', entityType: 'user', entityId: id });
    return { ok: true };
  }

  @Post('users/:id/revoke-sessions')
  @RequirePermissions('admin.users.manage')
  @HttpCode(200)
  async revokeSessions(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.assertNotWider(me, id);
    const r = await this.db.update(users).set({ sessionsRevokedAt: new Date() }).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId))).returning({ email: users.email });
    if (!r.length) throw notFound('User');
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'user.sessions_revoke', entityType: 'user', entityId: id, summary: `Signed out ${r[0].email} everywhere`, ip: clientIp(req) });
    return { ok: true };
  }

  /** Everything an administrator needs to judge one person's access: roles, effective grants and where they come from, conflicts, assignments, activity. */
  @Get('users/:id/access')
  @RequirePermissions('admin.users.manage')
  async userAccess(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const u = (await this.db.select().from(users).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId))))[0];
    if (!u) throw notFound('User');
    const roleRows = await rows<{ id: string; key: string | null; name: string; department: string | null }>(this.db, sql`select r.id, r.key, r.name, d.name department from user_roles ur join roles r on r.id = ur.role_id left join departments d on d.id = r.department_id where ur.user_id = ${id} order by r.name`);
    const grants = roleRows.length ? await rows<{ role_id: string; permission_key: string; scope: Scope }>(this.db, sql`select role_id, permission_key, scope from role_permissions where role_id in (${sql.join(roleRows.map((r) => sql`${r.id}::uuid`), sql`, `)})`) : [];
    const effective = mergeGrants(grants.map((g) => [g.permission_key, g.scope]));
    const permissions = PERMISSIONS.filter((p) => effective[p.key]).map((p) => ({
      key: p.key, module: p.module, label: p.label, scope: effective[p.key], sensitive: !!(p as { sensitive?: boolean }).sensitive, approval: !!(p as { approval?: boolean }).approval,
      from: grants.filter((g) => g.permission_key === p.key).map((g) => ({ role: roleRows.find((r) => r.id === g.role_id)?.name, scope: g.scope })),
    }));
    const teamsOf = await rows(this.db, sql`select t.id, t.name, t.is_active "isActive", l.full_name leader, (t.leader_id = ${id}) "isLeader" from teams t left join users l on l.id = t.leader_id
      where t.tenant_id = ${me.tenantId} and (t.leader_id = ${id} or exists (select 1 from team_members tm where tm.team_id = t.id and tm.user_id = ${id})) order by t.name`);
    const campaignsOf = await rows(this.db, sql`select m.id, c.id "campaignId", c.code, c.name, c.status, m.function, m.added_at "addedAt" from campaign_members m join campaigns c on c.id = m.campaign_id where m.user_id = ${id} and m.removed_at is null order by c.code`);
    const managed = await rows(this.db, sql`select c.id "campaignId", c.code, c.name, c.status, concat_ws(', ', case when c.owner_id = ${id} then 'owner' end, case when c.account_manager_id = ${id} then 'account manager' end, case when c.campaign_manager_id = ${id} then 'campaign manager' end, case when c.operations_manager_id = ${id} then 'operations manager' end) "as"
      from campaigns c where c.tenant_id = ${me.tenantId} and ${id} in (c.owner_id, c.account_manager_id, c.campaign_manager_id, c.operations_manager_id) and c.status not in ('archived','cancelled') order by c.code limit 100`);
    const projectsOf = await rows(this.db, sql`select m.id, p.id "projectId", p.code, p.name, m.added_at "addedAt" from data_project_members m join data_projects p on p.id = m.project_id where m.user_id = ${id} and m.removed_at is null order by p.code`);
    const activity = await rows(this.db, sql`select a.id, a.action, a.summary, a.occurred_at "occurredAt", a.entity_type "entityType", actor.full_name actor, (a.actor_id = ${id}) "byUser"
      from audit_logs a left join users actor on actor.id = a.actor_id where a.tenant_id = ${me.tenantId} and (a.actor_id = ${id} or (a.entity_type = 'user' and a.entity_id = ${id})) order by a.id desc limit 60`);
    const [lastReview] = await rows(this.db, sql`select r.decision, r.note, r.created_at "createdAt", u.full_name reviewer from access_reviews r join users u on u.id = r.reviewer_id where r.user_id = ${id} order by r.created_at desc limit 1`);
    const { passwordHash, ...safe } = u;
    return {
      user: { ...safe, hasPassword: !!passwordHash, locked: !!u.lockedUntil && u.lockedUntil > new Date() },
      roles: roleRows, permissions, conflicts: sodConflicts(effective), teams: teamsOf, campaigns: campaignsOf, managedCampaigns: managed, projects: projectsOf, activity, lastReview: lastReview ?? null,
    };
  }

  /**
   * Role-assignment rules: roles must exist in the tenant; Super Administrator needs role-management rights; without
   * role-management rights an administrator can only hand out permissions they hold themselves (at no wider scope); and
   * conflicting combinations created by stacking roles need an explicit acknowledgement.
   */
  private async assertRoles(me: RequestUser, roleIds: string[], acknowledged: boolean) {
    const found = await this.db.select({ id: roles.id, key: roles.key, name: roles.name }).from(roles).where(and(eq(roles.tenantId, me.tenantId), inArray(roles.id, roleIds)));
    if (found.length !== new Set(roleIds).size) throw new AppError('BAD_ROLE', 'One or more roles do not exist');
    if (found.some((r) => r.key === 'super_admin') && !me.permissions['admin.roles.manage']) {
      throw new AppError('FORBIDDEN_ROLE', 'Only role administrators can grant Super Administrator', 403);
    }
    const grants = await this.db.select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey, scope: rolePermissions.scope }).from(rolePermissions).where(inArray(rolePermissions.roleId, roleIds));
    if (!me.permissions['admin.roles.manage']) {
      const beyond = grants.filter((g) => {
        const mine = me.permissions[g.key as PermissionKey];
        return !mine || SCOPE_RANK[mine] < SCOPE_RANK[g.scope as Scope];
      });
      if (beyond.length) {
        const names = [...new Set(beyond.map((g) => found.find((r) => r.id === g.roleId)?.name))].join(', ');
        throw new AppError('PRIVILEGE_ESCALATION', `You can only assign roles whose permissions you hold yourself. ${names} include: ${[...new Set(beyond.map((g) => g.key))].join(', ')}`, 403);
      }
    }
    const merged = mergeGrants(grants.map((g) => [g.key, g.scope as Scope]));
    // Conflicts already inside one role are part of that role's design (shown in the matrix); new ones from combining roles need confirmation.
    const single = new Set(found.flatMap((r) => sodConflicts(mergeGrants(grants.filter((g) => g.roleId === r.id).map((g) => [g.key, g.scope as Scope]))).map((c) => c.label)));
    const created = sodConflicts(merged).filter((c) => !single.has(c.label));
    if (created.length && !acknowledged) {
      throw new AppError('SOD_CONFLICT', `These roles together break separation of duties: ${created.map((c) => c.label).join('; ')}. Confirm to assign them anyway; workflow checks still stop one person acting twice on a record.`, 409, { conflicts: created });
    }
    return created;
  }

  /** An administrator without role-management rights cannot act on accounts that hold permissions they lack. */
  private async assertNotWider(me: RequestUser, userId: string) {
    if (me.permissions['admin.roles.manage']) return;
    const theirs = await rows<{ permission_key: string; scope: Scope }>(this.db, sql`select rp.permission_key, rp.scope from user_roles ur join role_permissions rp on rp.role_id = ur.role_id join users u on u.id = ur.user_id where ur.user_id = ${userId} and u.tenant_id = ${me.tenantId}`);
    const beyond = theirs.filter((g) => !me.permissions[g.permission_key as PermissionKey] || SCOPE_RANK[me.permissions[g.permission_key as PermissionKey]!] < SCOPE_RANK[g.scope]);
    if (beyond.length) throw new AppError('PRIVILEGE_ESCALATION', 'This account has permissions you do not hold; a role administrator must change it', 403);
  }

  private async assertTeams(me: RequestUser, teamIds: string[]) {
    if (!teamIds.length) return;
    const found = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.tenantId, me.tenantId), inArray(teams.id, teamIds)));
    if (found.length !== new Set(teamIds).size) throw new AppError('BAD_TEAM', 'One or more teams do not exist');
  }

  /** Never leave the company without an active Super Administrator. */
  private async assertKeepsAnAdmin(tenantId: string, targetId: string, change: { isActive?: boolean; roleIds?: string[] }) {
    const admins = await rows<{ id: string }>(this.db, sql`
      select distinct u.id from users u
      join user_roles ur on ur.user_id = u.id
      join roles ro on ro.id = ur.role_id
      where u.tenant_id = ${tenantId} and u.is_active and ro.key = 'super_admin'`);
    if (!admins.some((a) => a.id === targetId)) return;
    let staysAdmin = change.isActive !== false;
    if (staysAdmin && change.roleIds) {
      const sa = (await this.db.select({ id: roles.id }).from(roles).where(and(eq(roles.tenantId, tenantId), eq(roles.key, 'super_admin'))))[0];
      staysAdmin = !!sa && change.roleIds.includes(sa.id);
    }
    if (!staysAdmin && admins.length <= 1) throw new AppError('LAST_ADMIN', 'This is the only active Super Administrator. Make another user a Super Administrator first.', 409);
  }

  /* ---------------- Roles and permissions ---------------- */

  @Get('permissions')
  @RequirePermissions('admin.roles.manage')
  permissions() {
    return PERMISSIONS;
  }

  /** The permission matrix: every role with department, holders, grants by scope, sensitive and approval rights, built-in conflicts. */
  @Get('roles')
  async listRoles(@CurrentUser() me: RequestUser) {
    requireAny(me, 'admin.users.manage', 'admin.roles.manage', 'audit.view');
    const list = await rows<{ id: string; key: string | null; name: string; description: string | null; is_system: boolean; department_id: string | null; department: string | null; users: number }>(
      this.db,
      sql`select r.id, r.key, r.name, r.description, r.is_system, r.department_id, d.name department,
            (select count(*)::int from user_roles ur join users u on u.id = ur.user_id where ur.role_id = r.id and u.is_active) as users
          from roles r left join departments d on d.id = r.department_id where r.tenant_id = ${me.tenantId} order by r.is_system desc, r.name`,
    );
    const grants = list.length ? await this.db.select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey, scope: rolePermissions.scope }).from(rolePermissions).where(inArray(rolePermissions.roleId, list.map((r) => r.id))) : [];
    return list.map((r) => {
      const mine = grants.filter((g) => g.roleId === r.id);
      const def = DEFAULT_ROLES.find((d) => d.key === r.key && r.is_system);
      const eff = mergeGrants(mine.map((g) => [g.key, g.scope as Scope]));
      return {
        id: r.id, key: r.key, name: r.name, description: r.description, isSystem: r.is_system, departmentId: r.department_id, department: r.department,
        userCount: r.users, permissionCount: mine.length, dataScope: def?.dataScope ?? null, restrictions: def?.restrictions ?? [],
        modules: [...new Set(mine.map((g) => PERM_META.get(g.key)?.module).filter(Boolean))],
        scopes: Object.fromEntries(mine.filter((g) => PERM_META.get(g.key) && (PERMISSIONS.find((p) => p.key === g.key) as { scoped?: boolean })?.scoped).map((g) => [g.key, g.scope])),
        sensitive: mine.filter((g) => PERM_META.get(g.key)?.sensitive).map((g) => g.key),
        approvals: mine.filter((g) => PERM_META.get(g.key)?.approval).map((g) => g.key),
        conflicts: sodConflicts(eff).map((c) => c.label),
        grants: mine.map((g) => ({ key: g.key, scope: g.scope })),
      };
    });
  }

  @Get('roles/:id')
  async getRole(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    requireAny(me, 'admin.roles.manage', 'admin.users.manage', 'audit.view');
    const r = (await this.db.select().from(roles).where(and(eq(roles.id, id), eq(roles.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Role');
    const grants = await this.db.select({ key: rolePermissions.permissionKey, scope: rolePermissions.scope }).from(rolePermissions).where(eq(rolePermissions.roleId, id));
    const members = await this.db.select({ id: users.id, fullName: users.fullName, email: users.email, isActive: users.isActive }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId)).where(eq(userRoles.roleId, id));
    const def = r.isSystem ? DEFAULT_ROLES.find((d) => d.key === r.key) : undefined;
    const department = r.departmentId ? (await this.db.select({ name: departments.name }).from(departments).where(eq(departments.id, r.departmentId)))[0]?.name ?? null : null;
    return {
      ...r, department, grants, members, heldByMe: me.roles.some((x) => x.id === id),
      conflicts: sodConflicts(mergeGrants(grants.map((g) => [g.key, g.scope as Scope]))).map((c) => c.label),
      defaultGrants: def ? def.grants.map(grantToTuple).map(([key, scope]) => ({ key, scope })) : null,
      dataScope: def?.dataScope ?? null, restrictions: def?.restrictions ?? [],
    };
  }

  @Post('roles')
  @RequirePermissions('admin.roles.manage')
  async createRole(@CurrentUser() me: RequestUser, @Body(new ZodPipe(roleSchema)) body: z.infer<typeof roleSchema>) {
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(roles).values({ id, tenantId: me.tenantId, name: body.name, description: body.description ?? null, isSystem: false, departmentId: body.departmentId ?? null });
      if (body.cloneFromRoleId) {
        const src = await tx.select().from(rolePermissions).innerJoin(roles, eq(roles.id, rolePermissions.roleId)).where(and(eq(rolePermissions.roleId, body.cloneFromRoleId), eq(roles.tenantId, me.tenantId)));
        if (src.length) await tx.insert(rolePermissions).values(src.map((s) => ({ roleId: id, permissionKey: s.role_permissions.permissionKey, scope: s.role_permissions.scope })));
      }
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'role.create', entityType: 'role', entityId: id, summary: `Created role ${body.name}` });
    });
    return { id };
  }

  @Patch('roles/:id')
  @RequirePermissions('admin.roles.manage')
  async updateRole(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(roleUpdateSchema)) body: z.infer<typeof roleUpdateSchema>) {
    const r = (await this.db.select().from(roles).where(and(eq(roles.id, id), eq(roles.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Role');
    if (r.isSystem && (body.name !== undefined || body.description !== undefined)) throw new AppError('SYSTEM_ROLE', 'Default roles keep their name and description; clone the role to rename it');
    if (body.departmentId) {
      const d = (await this.db.select().from(departments).where(and(eq(departments.id, body.departmentId), eq(departments.tenantId, me.tenantId))))[0];
      if (!d) throw notFound('Department');
    }
    await this.db.update(roles).set({ name: body.name ?? r.name, description: body.description === undefined ? r.description : body.description, departmentId: body.departmentId === undefined ? r.departmentId : body.departmentId }).where(eq(roles.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'role.update', entityType: 'role', entityId: id, summary: `Role ${r.name} updated`, before: { name: r.name, description: r.description, departmentId: r.departmentId }, after: body });
    return { ok: true };
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('admin.roles.manage')
  async setPermissions(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(rolePermissionsSchema)) body: z.infer<typeof rolePermissionsSchema>) {
    const r = (await this.db.select().from(roles).where(and(eq(roles.id, id), eq(roles.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Role');
    const unknown = body.grants.filter((g) => !PERMISSION_KEYS.includes(g.key as never));
    if (unknown.length) throw new AppError('UNKNOWN_PERMISSION', `Unknown permissions: ${unknown.map((u) => u.key).join(', ')}`);
    if (r.key === 'super_admin' && !body.grants.some((g) => g.key === 'admin.roles.manage')) {
      throw new AppError('LOCKOUT', 'Super Administrator must keep role management, or nobody could fix permissions');
    }
    const before = await this.db.select().from(rolePermissions).where(eq(rolePermissions.roleId, id));
    // A role administrator cannot widen a role they hold themselves; another administrator must approve that change.
    if (me.roles.some((x) => x.id === id)) {
      const had = new Map(before.map((b) => [b.permissionKey, b.scope as Scope]));
      const widened = body.grants.filter((g) => !had.has(g.key) || SCOPE_RANK[g.scope] > SCOPE_RANK[had.get(g.key)!]);
      if (widened.length) throw new AppError('SELF_GRANT', `You hold this role, so you cannot add to it (${widened.map((w) => w.key).join(', ')}). Ask another role administrator.`, 403);
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
      if (body.grants.length) await tx.insert(rolePermissions).values(body.grants.map((g) => ({ roleId: id, permissionKey: g.key, scope: g.scope })));
      // Holders of the role pick up the change on their next request; their sessions stay valid.
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'role.permissions_update', entityType: 'role', entityId: id, summary: `Permissions changed for ${r.name}`, before: before.map((b) => `${b.permissionKey}:${b.scope}`), after: body.grants.map((g) => `${g.key}:${g.scope}`) });
    });
    const [{ n }] = await this.db.select({ n: count() }).from(userRoles).where(eq(userRoles.roleId, id));
    return { ok: true, affectedUsers: n };
  }

  @Delete('roles/:id')
  @RequirePermissions('admin.roles.manage')
  async deleteRole(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.db.select().from(roles).where(and(eq(roles.id, id), eq(roles.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Role');
    if (r.isSystem) throw new AppError('SYSTEM_ROLE', 'Default roles cannot be deleted; clone and adjust them instead');
    const [{ n }] = await this.db.select({ n: count() }).from(userRoles).where(eq(userRoles.roleId, id));
    if (n > 0) throw new AppError('ROLE_IN_USE', `${n} user(s) still hold this role`);
    await this.db.delete(roles).where(eq(roles.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'role.delete', entityType: 'role', entityId: id, summary: `Deleted role ${r.name}` });
    return { ok: true };
  }

  /* ---------------- Teams and departments ---------------- */

  @Get('departments')
  departments(@CurrentUser() me: RequestUser) {
    return rows(this.db, sql`select d.id, d.name, d.created_at "createdAt",
        (select count(*)::int from users u where u.department_id = d.id and u.is_active) users,
        (select count(*)::int from roles r where r.department_id = d.id) roles,
        (select count(*)::int from teams t where t.department_id = d.id and t.is_active) teams
      from departments d where d.tenant_id = ${me.tenantId} order by d.name`);
  }

  @Post('departments')
  @RequirePermissions('admin.settings.manage')
  async createDepartment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(departmentSchema)) body: { name: string }) {
    const id = uuidv7();
    await this.db.insert(departments).values({ id, tenantId: me.tenantId, name: body.name });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'department.create', entityType: 'department', entityId: id, summary: body.name });
    return { id };
  }

  /**
   * Teams. Team and user administrators see every team; everyone else sees only the teams they belong to or lead.
   * Each team carries its campaigns (from allocations) and this week's production, counted from records.
   */
  @Get('teams')
  async listTeams(@CurrentUser() me: RequestUser) {
    const all = can(me, 'admin.users.manage') || can(me, 'teams.manage');
    const scope = all ? sql`true` : me.teamIds.length ? sql`t.id in (${sql.join(me.teamIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql`false`;
    const list = await rows<{ id: string; name: string; department_id: string | null; department: string | null; leader_id: string | null; leader: string | null; is_active: boolean; members: number }>(
      this.db,
      sql`select t.id, t.name, t.department_id, d.name as department, t.leader_id, u.full_name as leader, t.is_active,
            (select count(*)::int from team_members tm where tm.team_id = t.id) as members
          from teams t left join departments d on d.id = t.department_id left join users u on u.id = t.leader_id
          where t.tenant_id = ${me.tenantId} and ${scope} order by t.is_active desc, t.name`,
    );
    const ids = list.map((t) => t.id);
    const idList = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
    const mem = ids.length ? await this.db.select({ teamId: teamMembers.teamId, id: users.id, fullName: users.fullName, isActive: users.isActive }).from(teamMembers).innerJoin(users, eq(users.id, teamMembers.userId)).where(inArray(teamMembers.teamId, ids)) : [];
    const camps = ids.length ? await rows<{ team_id: string; id: string; code: string; name: string; status: string }>(this.db, sql`select distinct al.team_id, c.id, c.code, c.name, c.status from allocations al join campaigns c on c.id = al.campaign_id where al.team_id in (${idList}) and c.status in ('approved','scheduled','live','paused')`) : [];
    const perf = ids.length ? await rows<{ team_id: string; calls: number; submitted: number; approved: number; rework: number }>(this.db, sql`select tm.team_id,
        (select count(*)::int from call_attempts ca where ca.agent_id in (select user_id from team_members x where x.team_id = tm.team_id) and ca.created_at >= now() - interval '7 days') calls,
        (select count(*)::int from lead_events e where e.actor_id in (select user_id from team_members x where x.team_id = tm.team_id) and e.event_type = 'submitted' and e.occurred_at >= now() - interval '7 days') submitted,
        (select count(*)::int from lead_events e join leads l on l.id = e.lead_id where l.submitted_by in (select user_id from team_members x where x.team_id = tm.team_id) and e.event_type = 'qa_decided' and e.to_stage <> 'closed' and e.to_status <> 'rework' and e.occurred_at >= now() - interval '7 days') approved,
        (select count(*)::int from leads l where l.assigned_user_id in (select user_id from team_members x where x.team_id = tm.team_id) and l.stage_status = 'rework') rework
      from (select distinct team_id from team_members where team_id in (${idList})) tm`) : [];
    return list.map((t) => ({
      id: t.id, name: t.name, departmentId: t.department_id, department: t.department, leaderId: t.leader_id, leader: t.leader, isActive: t.is_active, memberCount: t.members,
      members: mem.filter((m) => m.teamId === t.id).map(({ id, fullName, isActive }) => ({ id, fullName, isActive })),
      campaigns: camps.filter((c) => c.team_id === t.id).map(({ id, code, name, status }) => ({ id, code, name, status })),
      week: perf.find((p) => p.team_id === t.id) ?? { calls: 0, submitted: 0, approved: 0, rework: 0 },
    }));
  }

  @Post('teams')
  async createTeam(@CurrentUser() me: RequestUser, @Body(new ZodPipe(teamSchema)) body: z.infer<typeof teamSchema>) {
    requireAny(me, 'teams.manage', 'admin.users.manage');
    await this.assertTeamPeople(me, body);
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(teams).values({ id, tenantId: me.tenantId, name: body.name, departmentId: body.departmentId ?? null, leaderId: body.leaderId ?? null, isActive: body.isActive });
      if (body.memberIds.length) await tx.insert(teamMembers).values([...new Set(body.memberIds)].map((userId) => ({ teamId: id, userId })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'team.create', entityType: 'team', entityId: id, summary: body.name, after: body });
    });
    return { id };
  }

  @Patch('teams/:id')
  async updateTeam(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(teamSchema)) body: z.infer<typeof teamSchema>) {
    requireAny(me, 'teams.manage', 'admin.users.manage');
    const t = (await this.db.select().from(teams).where(and(eq(teams.id, id), eq(teams.tenantId, me.tenantId))))[0];
    if (!t) throw notFound('Team');
    await this.assertTeamPeople(me, body);
    const before = (await this.db.select({ id: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, id))).map((m) => m.id);
    await this.db.transaction(async (tx) => {
      await tx.update(teams).set({ name: body.name, departmentId: body.departmentId ?? null, leaderId: body.leaderId ?? null, isActive: body.isActive }).where(eq(teams.id, id));
      await tx.delete(teamMembers).where(eq(teamMembers.teamId, id));
      if (body.memberIds.length) await tx.insert(teamMembers).values([...new Set(body.memberIds)].map((userId) => ({ teamId: id, userId })));
      await audit(tx, {
        tenantId: me.tenantId, actorId: me.id, action: t.isActive && !body.isActive ? 'team.deactivate' : 'team.update', entityType: 'team', entityId: id, summary: body.name,
        before: { name: t.name, leaderId: t.leaderId, departmentId: t.departmentId, isActive: t.isActive, memberIds: before }, after: body,
      });
    });
    return { ok: true };
  }

  private async assertTeamPeople(me: RequestUser, body: { leaderId?: string | null; memberIds: string[]; departmentId?: string | null }) {
    const ids = [...new Set([...body.memberIds, ...(body.leaderId ? [body.leaderId] : [])])];
    if (ids.length) {
      const found = await this.db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, me.tenantId), inArray(users.id, ids)));
      if (found.length !== ids.length) throw new AppError('BAD_USER', 'One or more people do not exist');
    }
    if (body.departmentId) {
      const d = (await this.db.select().from(departments).where(and(eq(departments.id, body.departmentId), eq(departments.tenantId, me.tenantId))))[0];
      if (!d) throw notFound('Department');
    }
  }

  /* ---------------- Access review ---------------- */

  /** Every user with their roles, sensitive and approval rights, conflicts, last sign-in and last review. */
  @Get('access-review')
  async accessReview(@CurrentUser() me: RequestUser) {
    requireAny(me, 'admin.users.manage', 'audit.view');
    const list = await rows<{ id: string; full_name: string; email: string; designation: string | null; department: string | null; is_active: boolean; last_login_at: Date | null; created_at: Date }>(this.db, sql`select u.id, u.full_name, u.email, u.designation, d.name department, u.is_active, u.last_login_at, u.created_at from users u left join departments d on d.id = u.department_id where u.tenant_id = ${me.tenantId} order by u.is_active desc, u.full_name`);
    const ur = await rows<{ user_id: string; role_id: string; name: string }>(this.db, sql`select ur.user_id, r.id role_id, r.name from user_roles ur join roles r on r.id = ur.role_id where r.tenant_id = ${me.tenantId}`);
    const rp = await rows<{ role_id: string; permission_key: string; scope: Scope }>(this.db, sql`select rp.role_id, rp.permission_key, rp.scope from role_permissions rp join roles r on r.id = rp.role_id where r.tenant_id = ${me.tenantId}`);
    const reviews = await rows<{ user_id: string; decision: string; created_at: Date; reviewer: string }>(this.db, sql`select distinct on (r.user_id) r.user_id, r.decision, r.created_at, u.full_name reviewer from access_reviews r join users u on u.id = r.reviewer_id where r.tenant_id = ${me.tenantId} order by r.user_id, r.created_at desc`);
    const now = Date.now();
    return list.map((u) => {
      const roleIds = ur.filter((x) => x.user_id === u.id);
      const eff = mergeGrants(rp.filter((g) => roleIds.some((r) => r.role_id === g.role_id)).map((g) => [g.permission_key, g.scope]));
      const keys = Object.keys(eff);
      const last = reviews.find((r) => r.user_id === u.id);
      return {
        id: u.id, fullName: u.full_name, email: u.email, designation: u.designation, department: u.department, isActive: u.is_active, lastLoginAt: u.last_login_at,
        roles: roleIds.map((r) => ({ id: r.role_id, name: r.name })),
        sensitive: keys.filter((k) => PERM_META.get(k)?.sensitive), approvals: keys.filter((k) => PERM_META.get(k)?.approval),
        globalScopes: keys.filter((k) => (PERMISSIONS.find((p) => p.key === k) as { scoped?: boolean })?.scoped && eff[k as PermissionKey] === 'global'),
        conflicts: sodConflicts(eff).map((c) => c.label),
        dormant: u.is_active && (!u.last_login_at || now - new Date(u.last_login_at).getTime() > 90 * 86400000) && now - new Date(u.created_at).getTime() > 30 * 86400000,
        lastReview: last ? { decision: last.decision, at: last.created_at, reviewer: last.reviewer } : null,
        reviewDue: !last || now - new Date(last.created_at).getTime() > 90 * 86400000,
      };
    });
  }

  @Post('access-reviews')
  @RequirePermissions('admin.users.manage')
  async recordReview(@CurrentUser() me: RequestUser, @Body(new ZodPipe(accessReviewSchema)) b: z.infer<typeof accessReviewSchema>) {
    const u = (await this.db.select().from(users).where(and(eq(users.id, b.userId), eq(users.tenantId, me.tenantId))))[0];
    if (!u) throw notFound('User');
    if (b.userId === me.id) throw new AppError('SELF_REVIEW', 'Another administrator must review your own access', 403);
    const roleNames = (await rows<{ name: string }>(this.db, sql`select r.name from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = ${b.userId}`)).map((r) => r.name);
    const id = uuidv7();
    await this.db.insert(accessReviews).values({ id, tenantId: me.tenantId, userId: b.userId, reviewerId: me.id, decision: b.decision, roles: roleNames, note: b.note ?? null });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'access_review.record', entityType: 'user', entityId: b.userId, summary: `Access of ${u.email}: ${b.decision}`, after: { decision: b.decision, roles: roleNames, note: b.note ?? null } });
    return { id };
  }

  /* ---------------- Settings ---------------- */

  @Get('settings')
  settings(@CurrentUser() me: RequestUser) {
    return tenantSettings(this.db, me.tenantId);
  }

  @Put('settings')
  @RequirePermissions('admin.settings.manage')
  async saveSettings(@CurrentUser() me: RequestUser, @Body(new ZodPipe(settingsSchema)) body: z.infer<typeof settingsSchema>) {
    const before = await tenantSettings(this.db, me.tenantId);
    // Merge so that system keys kept in the same JSON (e.g. the catalogue seed marker) survive a settings save.
    const raw = (await this.db.select({ s: tenants.settings }).from(tenants).where(eq(tenants.id, me.tenantId)))[0]?.s as Record<string, unknown> | null;
    await this.db.update(tenants).set({ settings: { ...(raw ?? {}), ...body } }).where(eq(tenants.id, me.tenantId));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'settings.update', entityType: 'tenant', entityId: me.tenantId, before, after: body });
    return body;
  }

  /* ---------------- Audit ---------------- */

  @Get('audit')
  @RequirePermissions('audit.view')
  async auditLog(
    @CurrentUser() me: RequestUser,
    @Query(new ZodPipe(listQuerySchema.extend({ action: z.string().optional(), entityType: z.string().optional(), actorId: z.string().uuid().optional(), from: z.string().optional(), to: z.string().optional() })))
    q: z.infer<typeof listQuerySchema> & { action?: string; entityType?: string; actorId?: string; from?: string; to?: string },
  ) {
    const conds = [eq(auditLogs.tenantId, me.tenantId)];
    if (q.action) conds.push(ilike(auditLogs.action, `${q.action}%`));
    if (q.entityType) conds.push(eq(auditLogs.entityType, q.entityType));
    if (q.actorId) conds.push(eq(auditLogs.actorId, q.actorId));
    if (q.from) conds.push(sql`${auditLogs.occurredAt} >= ${q.from}::date`);
    if (q.to) conds.push(sql`${auditLogs.occurredAt} < (${q.to}::date + 1)`);
    if (q.q) conds.push(ilike(auditLogs.summary, `%${q.q}%`));
    const where = and(...conds);
    const [{ total }] = await this.db.select({ total: count() }).from(auditLogs).where(where);
    const list = await this.db
      .select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, summary: auditLogs.summary, ip: auditLogs.ip, occurredAt: auditLogs.occurredAt, actor: users.fullName, actorId: auditLogs.actorId, before: auditLogs.before, after: auditLogs.after })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(where)
      .orderBy(desc(auditLogs.id))
      .limit(q.pageSize)
      .offset(offset(q.page, q.pageSize));
    return paginate(list, total, q.page, q.pageSize);
  }

  /** Re-computes the hash chain to prove no audit row was altered or removed. */
  @Get('audit/verify')
  @RequirePermissions('audit.view')
  async verifyChain(@CurrentUser() me: RequestUser) {
    const all = await this.db.select().from(auditLogs).where(eq(auditLogs.tenantId, me.tenantId)).orderBy(asc(auditLogs.id));
    let prev = 'GENESIS';
    for (const r of all) {
      const expected = auditHash(prev, { action: r.action, entityType: r.entityType, entityId: r.entityId, actorId: r.actorId, occurredAt: r.occurredAt.toISOString(), summary: r.summary });
      if (r.prevHash !== prev || r.rowHash !== expected) return { valid: false, checked: all.length, brokenAtId: r.id };
      prev = r.rowHash;
    }
    return { valid: true, checked: all.length, lastHash: prev };
  }

  @Get('system')
  @RequirePermissions('admin.settings.manage')
  async system() {
    const [stats] = await rows<Record<string, number>>(
      this.db,
      sql`select (select count(*)::int from users) users, (select count(*)::int from campaigns) campaigns, (select count(*)::int from leads) leads,
          (select count(*)::int from contacts) contacts, (select count(*)::int from documents) documents, (select count(*)::int from audit_logs) audit_rows,
          (select pg_database_size(current_database()))::bigint db_bytes`,
    );
    return { ...stats, dbBytes: num(stats.db_bytes), version: process.env.APP_VERSION ?? '0.1.0', node: process.version };
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
