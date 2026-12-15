import { ForbiddenException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PermissionKey } from '@leadsmatics/contracts';
import { dataProjects, dataRuleVersions, Database } from '@leadsmatics/db';
import { DiceRules, resolveRules } from '@leadsmatics/rules';
import { and, eq, sql, SQL } from 'drizzle-orm';
import { config } from '../../config';
import { can, RequestUser } from '../../common/auth';
import { Executor, rows } from '../../common/db';
import { notFound } from '../../common/http';
import { campaignScopeSql } from '../../common/scope';

/* ---------------- Keyed hashing and encryption ---------------- */

/** HMAC-SHA-256 with the server pepper: vault match keys for normalised emails (lower case) and phones (E.164). */
export function matchKey(kind: 'email' | 'phone', normalized: string): string {
  return createHmac('sha256', config.dice.hashPepper).update(`${kind}:${normalized}`).digest('hex');
}
/** The original suppression scheme (unsalted SHA-256 of the lower-cased email), kept for existing entries. */
export const legacyEmailHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

export function displayHint(kind: 'email' | 'phone' | 'domain', v: string): string {
  if (kind === 'domain') return v;
  if (kind === 'email') {
    const [l, d] = v.split('@');
    return `${l.slice(0, 1)}•••@${d}`;
  }
  return `${v.slice(0, Math.min(3, v.length - 4))}•••${v.slice(-4)}`;
}

function encKey() {
  const k = Buffer.from(config.dice.encryptionKey, 'base64');
  if (k.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return k;
}
/** AES-256-GCM; output is base64(iv | tag | ciphertext). */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decryptSecret(blob: string): string {
  const b = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', encKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Short-lived download token bound to the export, the user and an expiry. The download also requires the session. */
export function signDownload(exportId: string, userId: string, minutes = config.dice.downloadTokenMinutes): string {
  const exp = Math.floor(Date.now() / 1000) + minutes * 60;
  const mac = createHmac('sha256', config.sessionSecret).update(`dl:${exportId}:${userId}:${exp}`).digest('base64url');
  return `${exp}.${mac}`;
}
export function verifyDownload(token: string, exportId: string, userId: string): boolean {
  const [expS, mac] = token.split('.');
  const exp = Number(expS);
  if (!exp || !mac || exp < Math.floor(Date.now() / 1000)) return false;
  const want = createHmac('sha256', config.sessionSecret).update(`dl:${exportId}:${userId}:${exp}`).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ---------------- Project scope ---------------- */

/**
 * Which projects a user may see (`data_intelligence.view`):
 *  global → all in the tenant; campaign → own projects plus projects whose campaign is in the user's campaign scope;
 *  team/own → projects the user created.
 */
export function projectScopeSql(me: RequestUser, alias = 'p'): SQL {
  const a = sql.raw(alias);
  const scope = me.permissions['data_intelligence.view'];
  const tenant = sql`${a}.tenant_id = ${me.tenantId}`;
  if (!scope) return sql`false`;
  if (scope === 'global') return tenant;
  // Data-QC reviewers assigned to a project see it like its owner does.
  const member = sql`exists (select 1 from data_project_members pm where pm.project_id = ${a}.id and pm.user_id = ${me.id} and pm.removed_at is null)`;
  if (scope === 'campaign') {
    return sql`${tenant} and (${a}.created_by = ${me.id} or ${member} or exists (select 1 from campaigns c where c.id = ${a}.campaign_id and ${campaignScopeSql(me, 'campaigns.view', 'c')}))`;
  }
  return sql`${tenant} and (${a}.created_by = ${me.id} or ${member})`;
}

export type Project = typeof dataProjects.$inferSelect;

/** Loads a project the user may see; `manage` additionally requires ownership or projects.manage. */
export async function loadProject(ex: Executor, me: RequestUser, id: string, opts: { manage?: boolean } = {}): Promise<Project> {
  const hit = await rows<{ id: string }>(ex, sql`select p.id from data_projects p where p.id = ${id} and ${projectScopeSql(me)}`);
  if (!hit.length) {
    const exists = await rows(ex, sql`select 1 from data_projects where id = ${id} and tenant_id = ${me.tenantId}`);
    if (exists.length) throw new ForbiddenException('This project is outside your access');
    throw notFound('Project');
  }
  const p = (await (ex as Database).select().from(dataProjects).where(and(eq(dataProjects.id, id), eq(dataProjects.tenantId, me.tenantId))))[0];
  if (opts.manage && p.createdBy !== me.id && !can(me, 'data_intelligence.projects.manage')) throw new ForbiddenException('Only the project owner or a project manager can change this project');
  if (opts.manage && p.status === 'archived') throw new ForbiddenException('This project is archived');
  return p;
}

export async function rulesFor(ex: Executor, ruleVersionId: string): Promise<DiceRules> {
  const v = (await (ex as Database).select({ content: dataRuleVersions.content }).from(dataRuleVersions).where(eq(dataRuleVersions.id, ruleVersionId)))[0];
  return resolveRules(v?.content ?? {});
}

/* ---------------- Personal data masking ---------------- */

const PII_FIELDS = new Set(['business_email', 'direct_phone', 'mobile_phone', 'alternate_phone']);
export function maskValues(me: RequestUser, v: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!v) return {};
  if (can(me, 'leads.pii')) return v;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!PII_FIELDS.has(k) || typeof val !== 'string' || !val) out[k] = val;
    else if (k === 'business_email') {
      const [l, d] = val.split('@');
      out[k] = `${l.slice(0, 1)}***@${d ?? ''}`;
    } else out[k] = val.replace(/\d(?=\d{2})/g, '•');
  }
  return out;
}
/** Raw rows are masked by header name heuristics as well (emails and phone-looking cells). */
export function maskRaw(me: RequestUser, raw: Record<string, unknown>): Record<string, unknown> {
  if (can(me, 'leads.pii')) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(raw)) {
    const s = typeof val === 'string' ? val : val === null || val === undefined ? val : String(val);
    if (typeof s === 'string' && /@/.test(s)) out[k] = s.replace(/^([^@])[^@]*@/, '$1***@');
    else if (typeof s === 'string' && /\d{6,}/.test(s.replace(/\D/g, '')) && /phone|mobile|tel|cell|dial/i.test(k)) out[k] = s.replace(/\d(?=\d{2})/g, '•');
    else out[k] = s;
  }
  return out;
}

export function requireAny(me: RequestUser, perms: PermissionKey[]) {
  if (!perms.some((p) => can(me, p))) throw new ForbiddenException('You do not have permission for this action');
}

/** Merges standardised values with approved overrides into current values. */
export function applyOverrides(std: Record<string, unknown>, overrides: Record<string, { value: unknown }>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(std)) out[k] = v === null || v === undefined ? null : String(v);
  for (const [k, o] of Object.entries(overrides ?? {})) out[k] = o?.value === null || o?.value === undefined ? null : String(o.value);
  return out;
}

/* ---------------- Separation of duties in data QC ---------------- */

/** Whether the tenant applies data-QC separation of duties (on by default; tenant setting `dataQcSeparation`). */
export async function dataQcSeparation(ex: Executor, tenantId: string): Promise<boolean> {
  const [t] = await rows<{ s: Record<string, unknown> | null }>(ex, sql`select settings s from tenants where id = ${tenantId}`);
  return (t?.s?.dataQcSeparation as boolean | undefined) !== false;
}

/**
 * People who uploaded or processed a project's data: its creator, uploaders, and requesters of import, profiling,
 * cleansing, validation and enrichment jobs. Duplicate detection, screening, scoring and exports are QC or compliance
 * work and do not count.
 */
export async function dataProcessors(ex: Executor, projectId: string): Promise<Set<string>> {
  const list = await rows<{ id: string | null }>(ex, sql`
    select created_by id from data_projects where id = ${projectId}
    union select created_by from data_imports where project_id = ${projectId}
    union select requested_by from data_jobs where project_id = ${projectId} and type in ('import', 'profile', 'cleanse', 'validate', 'enrich')`);
  return new Set(list.map((r) => r.id).filter((x): x is string => !!x));
}

/** Refuses a QC approval or rejection by someone who uploaded or processed the project's data. */
export async function assertNotProcessor(ex: Executor, me: RequestUser, projectId: string, what: string) {
  if (!(await dataQcSeparation(ex, me.tenantId))) return;
  if ((await dataProcessors(ex, projectId)).has(me.id)) {
    throw new ForbiddenException({ code: 'SEPARATION_OF_DUTIES', message: `You uploaded or processed data in this project, so another person must ${what}` });
  }
}
