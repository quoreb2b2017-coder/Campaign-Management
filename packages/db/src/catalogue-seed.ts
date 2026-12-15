import { DEFAULT_CAMPAIGN_TYPES, DEFAULT_QUALIFICATION_MODELS } from '@leadsmatics/contracts';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from './client';
import { campaignTypes, qualificationModels, tenants } from './schema';

/** Bump when DEFAULT_* lists gain entries that existing tenants should receive. */
export const CATALOGUE_SEED_VERSION = 1;

/**
 * Adds the default campaign types and qualification models a tenant does not have yet (by code). Existing records,
 * including ones an administrator renamed, reordered or deactivated, are never changed. Runs once per seed version
 * per tenant; returns the number of records added.
 */
export async function ensureCampaignCatalogue(db: Database, tenantId: string): Promise<number> {
  const [t] = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId));
  const settings = (t?.settings ?? {}) as Record<string, unknown>;
  if (Number(settings.catalogueSeedVersion ?? 0) >= CATALOGUE_SEED_VERSION) return 0;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'catalogue:' + tenantId}))`);
    const [again] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId));
    if (Number(((again?.settings ?? {}) as Record<string, unknown>).catalogueSeedVersion ?? 0) >= CATALOGUE_SEED_VERSION) return 0;
    let added = 0;
    for (const [i, m] of DEFAULT_QUALIFICATION_MODELS.entries()) {
      const r = await tx.insert(qualificationModels).values({ id: uuidv7(), tenantId, code: m.code, label: m.label, description: m.description, framework: m.framework, components: m.components, position: (i + 1) * 10, isSystem: true })
        .onConflictDoNothing().returning({ id: qualificationModels.id });
      added += r.length;
    }
    const models = new Map((await tx.select({ id: qualificationModels.id, code: qualificationModels.code }).from(qualificationModels).where(eq(qualificationModels.tenantId, tenantId))).map((m) => [m.code, m.id]));
    for (const [i, d] of DEFAULT_CAMPAIGN_TYPES.entries()) {
      const r = await tx.insert(campaignTypes).values({
        id: uuidv7(), tenantId, code: d.code, label: d.label, description: d.description, position: (i + 1) * 10, isSystem: true,
        defaultQualificationModelId: d.model ? (models.get(d.model) ?? null) : null, workflow: [], fieldRequirements: d.fieldRequirements ?? {},
      }).onConflictDoNothing().returning({ id: campaignTypes.id });
      added += r.length;
      if (!r.length) {
        // A historical type created by the migration: fill only what it never had.
        await tx.update(campaignTypes).set({ description: d.description, position: (i + 1) * 10 }).where(and(eq(campaignTypes.tenantId, tenantId), eq(campaignTypes.code, d.code), isNull(campaignTypes.description)));
        if (d.model && models.get(d.model)) await tx.update(campaignTypes).set({ defaultQualificationModelId: models.get(d.model)! }).where(and(eq(campaignTypes.tenantId, tenantId), eq(campaignTypes.code, d.code), isNull(campaignTypes.defaultQualificationModelId), isNull(campaignTypes.createdBy)));
      }
    }
    await tx.update(tenants).set({ settings: sql`${tenants.settings} || ${JSON.stringify({ catalogueSeedVersion: CATALOGUE_SEED_VERSION })}::jsonb` }).where(eq(tenants.id, tenantId));
    return added;
  });
}
