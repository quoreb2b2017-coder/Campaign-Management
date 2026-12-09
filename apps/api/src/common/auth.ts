import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EffectivePermissions, mergeGrants, PermissionKey, Scope } from '@leadsmatics/contracts';
import { users } from '@leadsmatics/db';
import { eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { config } from '../config';
import { DB } from './db';
import type { Database } from '@leadsmatics/db';
import { Inject } from '@nestjs/common';

export interface RequestUser {
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  employeeCode: string;
  roles: Array<{ id: string; key: string | null; name: string }>;
  permissions: EffectivePermissions;
  teamIds: string[];
  /** Every member of every team the user belongs to or leads (for team scope). */
  teamMemberIds: string[];
  mustChangePassword: boolean;
}

export const SESSION_COOKIE = 'lm_session';
const secret = new TextEncoder().encode(config.sessionSecret);

export async function signSession(userId: string, tenantId: string, minutes: number): Promise<string> {
  return new SignJWT({ tid: tenantId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${minutes}m`)
    .sign(secret);
}

export function setSessionCookie(res: Response, token: string, minutes: number) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: minutes * 60 * 1000,
  });
}

const IS_PUBLIC = 'lm:public';
const PERMS = 'lm:perms';
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Requires every listed permission. */
export const RequirePermissions = (...perms: PermissionKey[]) => SetMetadata(PERMS, perms);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestUser => {
  return ctx.switchToHttp().getRequest().user;
});

export function can(user: RequestUser, perm: PermissionKey): boolean {
  return !!user.permissions[perm];
}
export function scopeOf(user: RequestUser, perm: PermissionKey): Scope | null {
  return user.permissions[perm] ?? null;
}

const keycloakJwks = config.keycloak.issuer ? createRemoteJWKSet(new URL(`${config.keycloak.issuer}/protocol/openid-connect/certs`)) : null;

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    @Inject(DB) private db: Database,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: RequestUser }>();

    // Simple CSRF defence: state-changing calls must carry the app header (cookies alone are not enough).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'leadsmatics') {
      throw new ForbiddenException('Missing request header');
    }

    const userId = await this.resolveUserId(req);
    if (!userId) throw new UnauthorizedException('Sign in required');
    const user = await loadRequestUser(this.db, userId.id, userId.iat);
    if (!user) throw new UnauthorizedException('Session is no longer valid');
    req.user = user;

    // No forced password change: admins set passwords in Administration > Users, users change theirs in Profile.
    return true;
  }

  private async resolveUserId(req: Request): Promise<{ id: string; iat: number } | null> {
    const cookie = req.cookies?.[SESSION_COOKIE];
    if (cookie) {
      try {
        const { payload } = await jwtVerify(cookie, secret, { algorithms: ['HS256'] });
        return payload.sub ? { id: payload.sub, iat: payload.iat ?? 0 } : null;
      } catch {
        return null;
      }
    }
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
    if (bearer && keycloakJwks && config.keycloak.issuer) {
      try {
        const { payload } = await jwtVerify(bearer, keycloakJwks, { issuer: config.keycloak.issuer });
        const u = (await this.db.select({ id: users.id }).from(users).where(eq(users.keycloakSubject, String(payload.sub))).limit(1))[0];
        return u ? { id: u.id, iat: payload.iat ?? 0 } : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Loads the signed-in user with roles, permissions and teams in ONE database round trip.
 * Runs on every authenticated request, so keeping it to a single query matters a lot
 * when the database (Supabase) is a network hop away.
 */
export async function loadRequestUser(db: Database, userId: string, issuedAt = 0): Promise<RequestUser | null> {
  const res = await db.execute(sql`
    with u as (
      select id, tenant_id, email, full_name, employee_code, is_active, must_change_password, sessions_revoked_at
      from users where id = ${userId}
    ),
    r as (
      select ro.id, ro.key, ro.name from user_roles ur join roles ro on ro.id = ur.role_id where ur.user_id = ${userId}
    ),
    t as (
      select distinct te.id from teams te
      left join team_members tm on tm.team_id = te.id
      where te.tenant_id = (select tenant_id from u) and (tm.user_id = ${userId} or te.leader_id = ${userId})
    )
    select
      u.*,
      coalesce((select json_agg(json_build_object('id', r.id, 'key', r.key, 'name', r.name)) from r), '[]') as roles,
      coalesce((select json_agg(json_build_array(rp.permission_key, rp.scope)) from role_permissions rp where rp.role_id in (select id from r)), '[]') as grants,
      coalesce((select json_agg(t.id) from t), '[]') as team_ids,
      coalesce((select json_agg(distinct tm.user_id) from team_members tm where tm.team_id in (select id from t)), '[]') as member_ids
    from u
  `);
  const u = res.rows[0] as
    | {
        id: string; tenant_id: string; email: string; full_name: string; employee_code: string;
        is_active: boolean; must_change_password: boolean; sessions_revoked_at: string | Date | null;
        roles: Array<{ id: string; key: string | null; name: string }>;
        grants: Array<[PermissionKey, Scope]>; team_ids: string[]; member_ids: string[];
      }
    | undefined;
  if (!u || !u.is_active) return null;
  // Token iat has whole-second precision, so compare in seconds: a sign-in in the same second as the revocation stays valid.
  if (u.sessions_revoked_at && issuedAt && issuedAt < Math.floor(new Date(u.sessions_revoked_at).getTime() / 1000)) return null;

  return {
    id: u.id,
    tenantId: u.tenant_id,
    email: u.email,
    fullName: u.full_name,
    employeeCode: u.employee_code,
    roles: u.roles,
    permissions: mergeGrants(u.grants),
    teamIds: u.team_ids,
    teamMemberIds: [...new Set([u.id, ...u.member_ids])],
    mustChangePassword: u.must_change_password,
  };
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const perms = this.reflector.getAllAndOverride<PermissionKey[]>(PERMS, [ctx.getHandler(), ctx.getClass()]);
    if (!perms?.length) return true;
    const user: RequestUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!user) throw new UnauthorizedException();
    const missing = perms.filter((p) => !user.permissions[p]);
    if (missing.length) throw new ForbiddenException({ code: 'FORBIDDEN', message: `You do not have permission: ${missing.join(', ')}` });
    return true;
  }
}
