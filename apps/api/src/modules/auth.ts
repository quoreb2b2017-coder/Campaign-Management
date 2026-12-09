import { Body, Controller, Get, HttpCode, Inject, Module, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { hash, verify } from '@node-rs/argon2';
import { changePasswordSchema, DEFAULT_SETTINGS, loginSchema, PERMISSIONS, Settings } from '@leadsmatics/contracts';
import { Database, tenants, users } from '@leadsmatics/db';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { randomBytes } from 'node:crypto';
import { config } from '../config';
import { CurrentUser, loadRequestUser, Public, RequestUser, SESSION_COOKIE, setSessionCookie, signSession } from '../common/auth';
import { DB } from '../common/db';
import { AppError, clientIp, ZodPipe } from '../common/http';
import { audit } from '../common/services';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export async function tenantSettings(db: Database, tenantId: string): Promise<Settings> {
  const t = (await db.select({ s: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)))[0];
  return { ...DEFAULT_SETTINGS, ...((t?.s as Partial<Settings>) ?? {}) };
}

function publicUser(u: RequestUser) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    roles: u.roles,
    permissions: u.permissions,
    teamIds: u.teamIds,
    mustChangePassword: u.mustChangePassword,
  };
}

@Controller('auth')
export class AuthController {
  constructor(@Inject(DB) private db: Database) {}

  @Public()
  @Throttle({ default: { limit: Number(process.env.LOGIN_RATE_LIMIT ?? 10), ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: { email: string; password: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = (await this.db.select().from(users).where(eq(users.email, body.email)).limit(1))[0];
    const fail = new UnauthorizedException({ code: 'INVALID_LOGIN', message: 'Email or password is incorrect' });
    if (!u || !u.passwordHash || !u.isActive) {
      // Same timing whether or not the user exists.
      await hash('timing-equaliser-' + body.password);
      throw fail;
    }
    if (u.lockedUntil && u.lockedUntil > new Date()) {
      throw new UnauthorizedException({ code: 'LOCKED', message: `Too many attempts. Try again after ${u.lockedUntil.toISOString().slice(11, 16)} UTC or ask an administrator to unlock.` });
    }
    const ok = await verify(u.passwordHash, body.password);
    if (!ok) {
      const failed = u.failedLogins + 1;
      await this.db
        .update(users)
        .set({ failedLogins: failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
        .where(eq(users.id, u.id));
      await audit(this.db, { tenantId: u.tenantId, actorId: u.id, action: 'auth.login_failed', entityType: 'user', entityId: u.id, ip: clientIp(req), summary: `Failed sign-in (${failed})` });
      throw fail;
    }
    await this.db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, u.id));
    const settings = await tenantSettings(this.db, u.tenantId);
    const token = await signSession(u.id, u.tenantId, settings.sessionTimeoutMinutes);
    setSessionCookie(res, token, settings.sessionTimeoutMinutes);
    await audit(this.db, { tenantId: u.tenantId, actorId: u.id, action: 'auth.login', entityType: 'user', entityId: u.id, ip: clientIp(req), userAgent: req.headers['user-agent'] });
    const ru = await loadRequestUser(this.db, u.id);
    return publicUser(ru!);
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() user: RequestUser, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    await audit(this.db, { tenantId: user.tenantId, actorId: user.id, action: 'auth.logout', entityType: 'user', entityId: user.id });
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: RequestUser) {
    return publicUser(user);
  }

  @Get('permissions')
  catalogue() {
    return PERMISSIONS;
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: RequestUser, @Body(new ZodPipe(changePasswordSchema)) body: { currentPassword: string; newPassword: string }, @Res({ passthrough: true }) res: Response) {
    const u = (await this.db.select().from(users).where(eq(users.id, user.id)))[0];
    if (!u.passwordHash || !(await verify(u.passwordHash, body.currentPassword))) {
      throw new AppError('INVALID_PASSWORD', 'Current password is incorrect', 400);
    }
    if (body.currentPassword === body.newPassword) throw new AppError('SAME_PASSWORD', 'Choose a different password', 400);
    await this.db
      .update(users)
      .set({ passwordHash: await hash(body.newPassword), mustChangePassword: false, sessionsRevokedAt: new Date(Date.now() - 1000), updatedAt: new Date() })
      .where(eq(users.id, user.id));
    const settings = await tenantSettings(this.db, user.tenantId);
    setSessionCookie(res, await signSession(user.id, user.tenantId, settings.sessionTimeoutMinutes), settings.sessionTimeoutMinutes);
    await audit(this.db, { tenantId: user.tenantId, actorId: user.id, action: 'auth.password_changed', entityType: 'user', entityId: user.id });
    return { ok: true };
  }

  /* ---------- Keycloak (OIDC authorization code flow) ---------- */

  @Public()
  @Get('oidc/config')
  oidcConfig() {
    return { enabled: !!config.keycloak.issuer };
  }

  @Public()
  @Get('oidc/login')
  oidcLogin(@Res() res: Response) {
    if (!config.keycloak.issuer) throw new AppError('OIDC_DISABLED', 'Keycloak sign-in is not configured', 404);
    const state = randomBytes(16).toString('hex');
    res.cookie('lm_oidc_state', state, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, maxAge: 600_000, path: '/' });
    const u = new URL(`${config.keycloak.issuer}/protocol/openid-connect/auth`);
    u.searchParams.set('client_id', config.keycloak.clientId);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', 'openid email profile');
    u.searchParams.set('redirect_uri', config.keycloak.redirectUri);
    u.searchParams.set('state', state);
    res.redirect(u.toString());
  }

  @Public()
  @Get('oidc/callback')
  async oidcCallback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    if (!config.keycloak.issuer) throw new AppError('OIDC_DISABLED', 'Keycloak sign-in is not configured', 404);
    if (!state || state !== req.cookies?.lm_oidc_state) throw new UnauthorizedException('Sign-in state mismatch');
    const tokenRes = await fetch(`${config.keycloak.issuer}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.keycloak.redirectUri,
        client_id: config.keycloak.clientId,
        client_secret: config.keycloak.clientSecret,
      }),
    });
    if (!tokenRes.ok) throw new UnauthorizedException('Keycloak rejected the sign-in');
    const tokens = (await tokenRes.json()) as { id_token: string };
    const jwks = createRemoteJWKSet(new URL(`${config.keycloak.issuer}/protocol/openid-connect/certs`));
    const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: config.keycloak.issuer, audience: config.keycloak.clientId });
    const sub = String(payload.sub);
    const email = String(payload.email ?? '').toLowerCase();
    let u = (await this.db.select().from(users).where(eq(users.keycloakSubject, sub)).limit(1))[0];
    if (!u && email) {
      // First Keycloak sign-in links to the Leadsmatics user with the same email. Users are never auto-created.
      u = (await this.db.select().from(users).where(eq(users.email, email)).limit(1))[0];
      if (u) await this.db.update(users).set({ keycloakSubject: sub }).where(eq(users.id, u.id));
    }
    if (!u || !u.isActive) throw new UnauthorizedException('No active Leadsmatics user for this Keycloak account');
    const settings = await tenantSettings(this.db, u.tenantId);
    setSessionCookie(res, await signSession(u.id, u.tenantId, settings.sessionTimeoutMinutes), settings.sessionTimeoutMinutes);
    await this.db.update(users).set({ lastLoginAt: new Date(), mustChangePassword: false }).where(eq(users.id, u.id));
    await audit(this.db, { tenantId: u.tenantId, actorId: u.id, action: 'auth.login_oidc', entityType: 'user', entityId: u.id, ip: clientIp(req) });
    res.redirect(config.webOrigin + '/dashboard');
  }
}

@Module({ controllers: [AuthController] })
export class AuthModule {}
