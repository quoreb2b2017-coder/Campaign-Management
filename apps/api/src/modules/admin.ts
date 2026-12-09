import { Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import {
  createUserSchema,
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
import { auditLogs, Database, departments, rolePermissions, roles, teamMembers, teams, tenants, userRoles, users } from '@leadsmatics/db';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, num, rows } from '../common/db';
import { AppError, clientIp, notFound, offset, paginate, ZodPipe } from '../common/http';
import { audit, auditHash, StorageService } from '../common/services';
import { tenantSettings } from './auth';

type CreateUser = z.infer<typeof createUserSchema>;
type UpdateUser = z.infer<typeof updateUserSchema>;

@Controller('admin')
export class AdminController {
  constructor(@Inject(DB) private db: Database, private storage: StorageService) {}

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
        id: users.id, email: users.email, fullName: users.fullName, employeeCode: users.employeeCode, isActive: users.isActive,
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
    await this.assertRoles(me, body.roleIds);
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id, tenantId: me.tenantId, email: body.email, fullName: body.fullName, employeeCode: body.employeeCode,
        passwordHash: await hash(body.password), departmentId: body.departmentId ?? null, mustChangePassword: false,
      });
      await tx.insert(userRoles).values(body.roleIds.map((roleId) => ({ userId: id, roleId })));
      if (body.teamIds.length) await tx.insert(teamMembers).values(body.teamIds.map((teamId) => ({ teamId, userId: id })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'user.create', entityType: 'user', entityId: id, summary: `Created ${body.email}`, after: { email: body.email, roleIds: body.roleIds }, ip: clientIp(req) });
    });
    await this.storage.ensureEmployees([{ employeeCode: body.employeeCode, fullName: body.fullName }]);
    return { id };
  }

  @Patch('users/:id')
  @RequirePermissions('admin.users.manage')
  async updateUser(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateUserSchema)) body: UpdateUser, @Req() req: Request) {
    const u = (await this.db.select().from(users).where(and(eq(users.id, id), eq(users.tenantId, me.tenantId))))[0];
    if (!u) throw notFound('User');
    if (body.isActive === false && id === me.id) throw new AppError('SELF_DEACTIVATE', 'You cannot deactivate your own account');
    if (body.roleIds) await this.assertRoles(me, body.roleIds);
    if (body.roleIds || body.isActive === false) await this.assertCanManageAdmin(me, id);
    await this.assertKeepsAnAdmin(me.tenantId, id, { isActive: body.isActive, roleIds: body.roleIds });
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          fullName: body.fullName ?? u.fullName,
          employeeCode: body.employeeCode ?? u.employeeCode,
          departmentId: body.departmentId === undefined ? u.departmentId : body.departmentId,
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
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: body.isActive === false ? 'user.deactivate' : 'user.update', entityType: 'user', entityId: id, summary: `Updated ${u.email}`, after: body, ip: clientIp(req) });
    });
    await this.storage.ensureEmployees([{ employeeCode: body.employeeCode ?? u.employeeCode, fullName: body.fullName ?? u.fullName }]);
    return { ok: true };
  }

  @Post('users/:id/reset-password')
  @RequirePermissions('admin.users.manage')
  @HttpCode(200)
  async resetPassword(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(resetPasswordSchema)) body: { password: string }) {
    await this.assertCanManageAdmin(me, id);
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

  /** Ids of the users in this tenant who hold Super Administrator. */
  private async superAdminIds(tenantId: string, activeOnly: boolean): Promise<string[]> {
    const r = await rows<{ id: string }>(this.db, sql`
      select distinct u.id from users u
      join user_roles ur on ur.user_id = u.id
      join roles ro on ro.id = ur.role_id
      where u.tenant_id = ${tenantId} and ro.key = 'super_admin' ${activeOnly ? sql`and u.is_active` : sql``}`);
    return r.map((x) => x.id);
  }

  /** A Super Administrator's roles, status and password can only be changed by someone who manages roles. */
  private async assertCanManageAdmin(me: RequestUser, targetId: string) {
    if (me.permissions['admin.roles.manage']) return;
    if ((await this.superAdminIds(me.tenantId, false)).includes(targetId)) {
      throw new AppError('FORBIDDEN_ROLE', 'Only a Super Administrator can change another Super Administrator', 403);
    }
  }

  /** Never leave the company without an active Super Administrator (nobody could manage users or roles again). */
  private async assertKeepsAnAdmin(tenantId: string, targetId: string, change: { isActive?: boolean; roleIds?: string[] }) {
    const admins = await this.superAdminIds(tenantId, true);
    if (!admins.includes(targetId)) return; // the target is not an active admin today: nothing to lose
    let staysAdmin = change.isActive !== false;
    if (staysAdmin && change.roleIds) {
      const sa = (await this.db.select({ id: roles.id }).from(roles).where(and(eq(roles.tenantId, tenantId), eq(roles.key, 'super_admin'))))[0];
      staysAdmin = !!sa && change.roleIds.includes(sa.id);
    }
    if (!staysAdmin && admins.length <= 1) {
      throw new AppError('LAST_ADMIN', 'This is the only active Super Administrator. Make another user a Super Administrator first.', 409);
    }
  }

  private async assertRoles(me: RequestUser, roleIds: string[]) {
    const found = await this.db.select({ id: roles.id, key: roles.key }).from(roles).where(and(eq(roles.tenantId, me.tenantId), inArray(roles.id, roleIds)));
    if (found.length !== roleIds.length) throw new AppError('BAD_ROLE', 'One or more roles do not exist');
    if (found.some((r) => r.key === 'super_admin') && !me.permissions['admin.roles.manage']) {
      throw new AppError('FORBIDDEN_ROLE', 'Only role administrators can grant Super Administrator', 403);
    }
  }

  /* ---------------- Roles and permissions ---------------- */

  /** Roles to pick from when adding or editing a user (needs only "Manage users"). */
  @Get('role-options')
  @RequirePermissions('admin.users.manage')
  async roleOptions(@CurrentUser() me: RequestUser) {
    return this.db
      .select({ id: roles.id, key: roles.key, name: roles.name, description: roles.description })
      .from(roles)
      .where(eq(roles.tenantId, me.tenantId))
      .orderBy(asc(roles.name));
  }

  @Get('permissions')
  @RequirePermissions('admin.roles.manage')
  permissions() {
    return PERMISSIONS;
  }

  @Get('roles')
  async listRoles(@CurrentUser() me: RequestUser) {
    const list = await rows<{ id: string; key: string | null; name: string; description: string | null; is_system: boolean; users: number; permissions: number }>(
      this.db,
      sql`select r.id, r.key, r.name, r.description, r.is_system,
            (select count(*)::int from user_roles ur join users u on u.id = ur.user_id where ur.role_id = r.id and u.is_active) as users,
            (select count(*)::int from role_permissions rp where rp.role_id = r.id) as permissions
          from roles r where r.tenant_id = ${me.tenantId} order by r.is_system desc, r.name`,
    );
    return list.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, isSystem: r.is_system, userCount: r.users, permissionCount: r.permissions }));
  }

  @Get('roles/:id')
  @RequirePermissions('admin.roles.manage')
  async getRole(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.db.select().from(roles).where(and(eq(roles.id, id), eq(roles.tenantId, me.tenantId))))[0];
    if (!r) throw notFound('Role');
    const grants = await this.db.select({ key: rolePermissions.permissionKey, scope: rolePermissions.scope }).from(rolePermissions).where(eq(rolePermissions.roleId, id));
    const members = await this.db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(userRoles).innerJoin(users, eq(users.id, userRoles.userId)).where(eq(userRoles.roleId, id));
    return { ...r, grants, members };
  }

  @Post('roles')
  @RequirePermissions('admin.roles.manage')
  async createRole(@CurrentUser() me: RequestUser, @Body(new ZodPipe(roleSchema)) body: z.infer<typeof roleSchema>) {
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(roles).values({ id, tenantId: me.tenantId, name: body.name, description: body.description ?? null, isSystem: false });
      if (body.cloneFromRoleId) {
        const src = await tx.select().from(rolePermissions).innerJoin(roles, eq(roles.id, rolePermissions.roleId)).where(and(eq(rolePermissions.roleId, body.cloneFromRoleId), eq(roles.tenantId, me.tenantId)));
        if (src.length) await tx.insert(rolePermissions).values(src.map((s) => ({ roleId: id, permissionKey: s.role_permissions.permissionKey, scope: s.role_permissions.scope })));
      }
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'role.create', entityType: 'role', entityId: id, summary: `Created role ${body.name}` });
    });
    return { id };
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
    await this.db.transaction(async (tx) => {
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
      if (body.grants.length) await tx.insert(rolePermissions).values(body.grants.map((g) => ({ roleId: id, permissionKey: g.key, scope: g.scope })));
      // Holders of the role pick up the change on their next request; their sessions stay valid.
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'role.permissions_update', entityType: 'role', entityId: id, summary: `Permissions changed for ${r.name}`, before: before.map((b) => `${b.permissionKey}:${b.scope}`), after: body.grants.map((g) => `${g.key}:${g.scope}`) });
    });
    return { ok: true };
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
    return this.db.select().from(departments).where(eq(departments.tenantId, me.tenantId)).orderBy(asc(departments.name));
  }

  @Post('departments')
  @RequirePermissions('admin.settings.manage')
  async createDepartment(@CurrentUser() me: RequestUser, @Body(new ZodPipe(departmentSchema)) body: { name: string }) {
    const id = uuidv7();
    await this.db.insert(departments).values({ id, tenantId: me.tenantId, name: body.name });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'department.create', entityType: 'department', entityId: id, summary: body.name });
    return { id };
  }

  @Get('teams')
  async listTeams(@CurrentUser() me: RequestUser) {
    const list = await rows<{ id: string; name: string; department_id: string | null; department: string | null; leader_id: string | null; leader: string | null; members: number }>(
      this.db,
      sql`select t.id, t.name, t.department_id, d.name as department, t.leader_id, u.full_name as leader,
            (select count(*)::int from team_members tm where tm.team_id = t.id) as members
          from teams t left join departments d on d.id = t.department_id left join users u on u.id = t.leader_id
          where t.tenant_id = ${me.tenantId} order by t.name`,
    );
    const ids = list.map((t) => t.id);
    const mem = ids.length ? await this.db.select({ teamId: teamMembers.teamId, id: users.id, fullName: users.fullName }).from(teamMembers).innerJoin(users, eq(users.id, teamMembers.userId)).where(inArray(teamMembers.teamId, ids)) : [];
    return list.map((t) => ({ id: t.id, name: t.name, departmentId: t.department_id, department: t.department, leaderId: t.leader_id, leader: t.leader, memberCount: t.members, members: mem.filter((m) => m.teamId === t.id).map(({ id, fullName }) => ({ id, fullName })) }));
  }

  @Post('teams')
  @RequirePermissions('admin.users.manage')
  async createTeam(@CurrentUser() me: RequestUser, @Body(new ZodPipe(teamSchema)) body: z.infer<typeof teamSchema>) {
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(teams).values({ id, tenantId: me.tenantId, name: body.name, departmentId: body.departmentId ?? null, leaderId: body.leaderId ?? null });
      if (body.memberIds.length) await tx.insert(teamMembers).values(body.memberIds.map((userId) => ({ teamId: id, userId })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'team.create', entityType: 'team', entityId: id, summary: body.name });
    });
    return { id };
  }

  @Patch('teams/:id')
  @RequirePermissions('admin.users.manage')
  async updateTeam(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(teamSchema)) body: z.infer<typeof teamSchema>) {
    const t = (await this.db.select().from(teams).where(and(eq(teams.id, id), eq(teams.tenantId, me.tenantId))))[0];
    if (!t) throw notFound('Team');
    await this.db.transaction(async (tx) => {
      await tx.update(teams).set({ name: body.name, departmentId: body.departmentId ?? null, leaderId: body.leaderId ?? null }).where(eq(teams.id, id));
      await tx.delete(teamMembers).where(eq(teamMembers.teamId, id));
      if (body.memberIds.length) await tx.insert(teamMembers).values(body.memberIds.map((userId) => ({ teamId: id, userId })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'team.update', entityType: 'team', entityId: id, summary: body.name });
    });
    return { ok: true };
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
    await this.db.update(tenants).set({ settings: body }).where(eq(tenants.id, me.tenantId));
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
