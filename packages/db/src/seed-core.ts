import { ensureCampaignCatalogue } from './catalogue-seed';
import { hash } from '@node-rs/argon2';
import { DEFAULT_ROLES, DEFAULT_SETTINGS, DEPARTMENTS, grantToTuple, SYNC_NEW_PERMISSIONS } from '@leadsmatics/contracts';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from './client';
import { deliverySchemas, deliverySchemaVersions, departments, fieldMappings, rolePermissions, roles, roleSyncLedger, tenants, userRoles, users } from './schema';

export const DEFAULT_DEPARTMENTS: readonly string[] = DEPARTMENTS;

export interface SeedOptions {
  tenantName: string;
  adminEmail: string;
  adminPassword: string;
  adminName?: string;
}

/** Idempotent: creates the tenant, departments, the 15 default roles and the first Super Administrator. */
export async function seedTenant(db: Database, opts: SeedOptions) {
  let tenant = (await db.select().from(tenants).limit(1))[0];
  if (!tenant) {
    [tenant] = await db.insert(tenants).values({ id: uuidv7(), name: opts.tenantName, settings: DEFAULT_SETTINGS }).returning();
  }
  const tenantId = tenant.id;

  await syncDefaultRoles(db, tenantId);
  const roleIds: Record<string, string> = Object.fromEntries(
    (await db.select({ id: roles.id, key: roles.key }).from(roles).where(and(eq(roles.tenantId, tenantId), eq(roles.isSystem, true)))).map((r) => [r.key!, r.id]),
  );
  await ensureCampaignCatalogue(db, tenantId);
  const email = opts.adminEmail.trim().toLowerCase();
  const existing = (await db.select().from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, email))).limit(1))[0];
  if (!existing) {
    const mgmt = (await db.select().from(departments).where(and(eq(departments.tenantId, tenantId), eq(departments.name, 'Administration & IT'))))[0];
    const [admin] = await db
      .insert(users)
      .values({
        id: uuidv7(),
        tenantId,
        email,
        fullName: opts.adminName ?? 'Leadsmatics Administrator',
        employeeCode: 'ADMIN-001',
        passwordHash: await hash(opts.adminPassword),
        departmentId: mgmt?.id,
        mustChangePassword: false,
      })
      .returning();
    await db.insert(userRoles).values({ userId: admin.id, roleId: roleIds.super_admin });
  }
  const adminRow = (await db.select().from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, email))).limit(1))[0];
  await seedDeliveryTemplates(db, tenantId, adminRow.id);
  return { tenantId, roleIds };
}

type M = { col: string; key?: string; mandatory?: boolean; transform?: Record<string, string>; staticValue?: string };

const BASE: M[] = [
  { col: 'Lead ID', key: 'lead_code', mandatory: true },
  { col: 'First Name', key: 'first_name', mandatory: true },
  { col: 'Last Name', key: 'last_name', mandatory: true },
  { col: 'Email Address', key: 'business_email', mandatory: true, transform: { case: 'lower' } },
  { col: 'Job Title', key: 'job_title', mandatory: true },
  { col: 'Company', key: 'company_name', mandatory: true },
  { col: 'Country', key: 'country', mandatory: true },
];

export const DELIVERY_TEMPLATES: Array<{ name: string; mappings: M[] }> = [
  {
    name: 'Standard Content Syndication',
    mappings: [...BASE, { col: 'Industry', key: 'industry' }, { col: 'Employee Size', key: 'employee_size' }, { col: 'Asset', key: 'asset_name' }, { col: 'Opt-In Date', key: 'lead_capture_date', transform: { dateFormat: 'MM/dd/yyyy' } }, { col: 'Consent', key: 'consent_text' }],
  },
  {
    name: 'B2B Lead Generation',
    mappings: [...BASE, { col: 'Phone', key: 'direct_phone', transform: { phoneFormat: 'e164' } }, { col: 'Company Website', key: 'company_website' }, { col: 'Industry', key: 'industry' }, { col: 'Employee Size', key: 'employee_size' }, { col: 'Revenue', key: 'revenue_range' }, { col: 'State', key: 'state' }, { col: 'City', key: 'city' }],
  },
  {
    name: 'Telemarketing Qualified Leads',
    mappings: [...BASE, { col: 'Direct Dial', key: 'direct_phone', mandatory: true, transform: { phoneFormat: 'e164' } }, { col: 'Call Date', key: 'call_date', transform: { dateFormat: 'MM/dd/yyyy' } }, { col: 'Call Notes', key: 'call_notes' }, { col: 'Recording Ref', key: 'recording_ref' }],
  },
  {
    name: 'ABM Leads',
    mappings: [...BASE, { col: 'Company Domain', key: 'company_website', mandatory: true }, { col: 'Industry', key: 'industry' }, { col: 'Employee Size', key: 'employee_size' }, { col: 'LinkedIn', key: 'linkedin_url' }],
  },
  {
    name: 'Appointment Setting',
    mappings: [...BASE, { col: 'Direct Dial', key: 'direct_phone', mandatory: true }, { col: 'Meeting Notes', key: 'call_notes', mandatory: true }, { col: 'Source', staticValue: 'Quore B2B' }],
  },
];

async function seedDeliveryTemplates(db: Database, tenantId: string, createdBy: string) {
  for (const t of DELIVERY_TEMPLATES) {
    const exists = (await db.select().from(deliverySchemas).where(and(eq(deliverySchemas.tenantId, tenantId), eq(deliverySchemas.name, t.name))).limit(1))[0];
    if (exists) continue;
    const schemaId = uuidv7();
    await db.insert(deliverySchemas).values({ id: schemaId, tenantId, name: t.name, isTemplate: true, createdBy });
    const versionId = uuidv7();
    await db.insert(deliverySchemaVersions).values({ id: versionId, tenantId, schemaId, versionNo: 1, fileFormat: 'csv', fileNamePattern: '{client}_{campaign}_{date}_{batch}', status: 'active', createdBy });
    await db.insert(fieldMappings).values(
      t.mappings.map((m, i) => ({ id: uuidv7(), schemaVersionId: versionId, position: i, clientColumn: m.col, sourceFieldKey: m.key ?? null, staticValue: m.staticValue ?? null, transform: m.transform ?? null, isMandatory: !!m.mandatory })),
    );
  }
}


/**
 * Brings an existing tenant's roles up to date after a release adds roles or permissions. Idempotent.
 * - Default roles that do not exist yet are created with their full grant list.
 * - Existing system roles receive only the grants whose permission key starts with one of `newPrefixes`, so
 *   permissions an administrator deliberately removed from older sets are not put back.
 */
export interface RoleDrift {
  role: string;
  /** Default grants not on the role and never applied: added by sync only for newly introduced permissions. */
  missing: string[];
  /** Default grants an administrator removed after sync applied them; never re-added. */
  removedByAdmin: string[];
  /** Grants on the role with a different scope from the default. */
  scopeDiffers: string[];
  /** Grants on the role that the default does not have. */
  extra: string[];
}

const isNewPermission = (key: string) => SYNC_NEW_PERMISSIONS.some((p) => (p.endsWith('.') ? key.startsWith(p) : key === p));

/**
 * `db:sync-roles`: creates missing departments and default roles, and applies newly introduced default permissions
 * to existing system roles exactly once (recorded in role_sync_ledger). It never removes a grant, never changes a
 * scope and never touches custom roles; differences are reported instead. With `dryRun` nothing is written.
 */
export async function syncDefaultRoles(db: Database, tenantId: string, opts: { dryRun?: boolean } = {}) {
  const changes: string[] = [];
  const drift: RoleDrift[] = [];
  const deps = new Map<string, string>();
  for (const name of DEPARTMENTS) {
    if (!opts.dryRun) await db.insert(departments).values({ id: uuidv7(), tenantId, name }).onConflictDoNothing();
  }
  for (const d of await db.select().from(departments).where(eq(departments.tenantId, tenantId))) deps.set(d.name, d.id);

  for (const def of DEFAULT_ROLES) {
    const departmentId = deps.get(def.department) ?? null;
    let role = (await db.select().from(roles).where(and(eq(roles.tenantId, tenantId), eq(roles.key, def.key))).limit(1))[0];
    const tuples = def.grants.map(grantToTuple);
    if (!role) {
      if (opts.dryRun) { changes.push(`would create role ${def.key}`); continue; }
      [role] = await db.insert(roles).values({ id: uuidv7(), tenantId, key: def.key, name: def.name, description: def.description, isSystem: true, departmentId }).onConflictDoNothing().returning();
      if (!role) { changes.push(`role ${def.key} skipped: a custom role already uses the name "${def.name}"`); continue; }
      await db.insert(rolePermissions).values(tuples.map(([key, scope]) => ({ roleId: role.id, permissionKey: key, scope })));
      await db.insert(roleSyncLedger).values(tuples.map(([key]) => ({ roleId: role.id, permissionKey: key }))).onConflictDoNothing();
      changes.push(`role ${def.key}`);
      continue;
    }
    if (!role.isSystem) continue;
    if (!role.departmentId && departmentId && !opts.dryRun) await db.update(roles).set({ departmentId }).where(eq(roles.id, role.id));

    const have = new Map((await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, role.id))).map((r) => [r.permissionKey, r.scope]));
    const ledger = new Set((await db.select({ k: roleSyncLedger.permissionKey }).from(roleSyncLedger).where(eq(roleSyncLedger.roleId, role.id))).map((r) => r.k));
    const d: RoleDrift = { role: def.key, missing: [], removedByAdmin: [], scopeDiffers: [], extra: [] };
    const toAdd: Array<[string, string]> = [];
    for (const [key, scope] of tuples) {
      if (have.has(key)) {
        if (have.get(key) !== scope) d.scopeDiffers.push(`${key}: ${have.get(key)} (default ${scope})`);
        if (!ledger.has(key) && !opts.dryRun) await db.insert(roleSyncLedger).values({ roleId: role.id, permissionKey: key }).onConflictDoNothing();
      } else if (ledger.has(key)) d.removedByAdmin.push(key);
      else if (isNewPermission(key)) toAdd.push([key, scope]);
      else d.missing.push(`${key}:${scope}`);
    }
    const defaults = new Set<string>(tuples.map(([k]) => k));
    for (const k of have.keys()) if (!defaults.has(k)) d.extra.push(`${k}:${have.get(k)}`);
    if (toAdd.length) {
      if (opts.dryRun) d.missing.push(...toAdd.map(([k, s]) => `${k}:${s} (would be added)`));
      else {
        await db.insert(rolePermissions).values(toAdd.map(([key, scope]) => ({ roleId: role.id, permissionKey: key, scope }))).onConflictDoNothing();
        await db.insert(roleSyncLedger).values(toAdd.map(([key]) => ({ roleId: role.id, permissionKey: key }))).onConflictDoNothing();
        changes.push(`${def.key}: ${toAdd.length} grant(s) (${toAdd.map(([k]) => k).join(', ')})`);
      }
    }
    if (d.missing.length || d.removedByAdmin.length || d.scopeDiffers.length || d.extra.length) drift.push(d);
  }
  return Object.assign(changes, { drift });
}
