import { hash } from '@node-rs/argon2';
import { DEFAULT_ROLES, DEFAULT_SETTINGS, grantToTuple } from '@leadsmatics/contracts';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from './client';
import { deliverySchemas, deliverySchemaVersions, departments, fieldMappings, rolePermissions, roles, tenants, userRoles, users } from './schema';

export const DEFAULT_DEPARTMENTS = [
  'Management',
  'Sales & Business Development',
  'Account Management',
  'Campaign Operations',
  'Database & Audience Development',
  'Email Marketing',
  'Telemarketing',
  'SDR / Lead Qualification',
  'Quality Assurance',
  'Data Validation',
  'Reporting & Finance',
];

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

  for (const name of DEFAULT_DEPARTMENTS) {
    await db.insert(departments).values({ id: uuidv7(), tenantId, name }).onConflictDoNothing();
  }

  const roleIds: Record<string, string> = {};
  for (const def of DEFAULT_ROLES) {
    let role = (await db.select().from(roles).where(and(eq(roles.tenantId, tenantId), eq(roles.key, def.key))).limit(1))[0];
    if (!role) {
      [role] = await db
        .insert(roles)
        .values({ id: uuidv7(), tenantId, key: def.key, name: def.name, description: def.description, isSystem: true })
        .returning();
      await db.insert(rolePermissions).values(
        def.grants.map((g) => {
          const [key, scope] = grantToTuple(g);
          return { roleId: role.id, permissionKey: key, scope };
        }),
      );
    }
    roleIds[def.key] = role.id;
  }

  const email = opts.adminEmail.trim().toLowerCase();
  const existing = (await db.select().from(users).where(and(eq(users.tenantId, tenantId), eq(users.email, email))).limit(1))[0];
  if (!existing) {
    const mgmt = (await db.select().from(departments).where(and(eq(departments.tenantId, tenantId), eq(departments.name, 'Management'))))[0];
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
