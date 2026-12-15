import { Body, Controller, Get, Global, HttpCode, Inject, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { campaignTypeSchema, catalogueReorderSchema, LEAD_STAGES, QUALIFICATION_FRAMEWORKS, qualificationModelSchema, TYPE_FIELD_KEYS, TYPE_FIELD_LABELS } from '@leadsmatics/contracts';
import { campaignTypes, Database, ensureCampaignCatalogue, qualificationModels } from '@leadsmatics/db';
import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, Executor, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { audit } from '../common/services';

export type CampaignTypeRow = typeof campaignTypes.$inferSelect;
export type QualificationModelRow = typeof qualificationModels.$inferSelect;

/** Campaign-type and qualification-model catalogues: lookups used by campaigns, and the seeding of defaults. */
@Injectable()
export class CatalogueService {
  private seeded = new Set<string>();
  constructor(@Inject(DB) private db: Database) {}

  /** Makes sure a tenant has the default catalogue (once per process; the seeder itself is idempotent). */
  async ensure(tenantId: string) {
    if (this.seeded.has(tenantId)) return;
    await ensureCampaignCatalogue(this.db, tenantId);
    this.seeded.add(tenantId);
  }

  /** Resolves a campaign type by id or by code (the historical `type` field). */
  async resolveType(ex: Executor, tenantId: string, ref: { id?: string | null; code?: string | null }): Promise<CampaignTypeRow | null> {
    await this.ensure(tenantId);
    const cond = ref.id ? eq(campaignTypes.id, ref.id) : ref.code ? eq(campaignTypes.code, ref.code.toLowerCase()) : null;
    if (!cond) return null;
    return (await (ex as Database).select().from(campaignTypes).where(and(eq(campaignTypes.tenantId, tenantId), cond)))[0] ?? null;
  }

  async getModel(ex: Executor, tenantId: string, id: string): Promise<QualificationModelRow | null> {
    return (await (ex as Database).select().from(qualificationModels).where(and(eq(qualificationModels.tenantId, tenantId), eq(qualificationModels.id, id))))[0] ?? null;
  }
}

const listQuery = z.object({ includeInactive: z.enum(['true', 'false']).optional() });

@Controller('campaign-catalogue')
export class CatalogueController {
  constructor(@Inject(DB) private db: Database, private catalogue: CatalogueService) {}

  /** Reference data for forms: workflow stages, frameworks and the field requirements a type can set. */
  @Get('meta')
  meta() {
    return {
      stages: LEAD_STAGES.filter((s) => s !== 'closed'),
      frameworks: QUALIFICATION_FRAMEWORKS,
      fieldRequirements: TYPE_FIELD_KEYS.map((k) => ({ key: k, label: TYPE_FIELD_LABELS[k] })),
    };
  }

  /* ---------------- Campaign types ---------------- */

  @Get('types')
  @RequirePermissions('campaigns.view')
  async types(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listQuery)) q: { includeInactive?: string }) {
    await this.catalogue.ensure(me.tenantId);
    return rows(this.db, sql`
      select t.id, t.code, t.label, t.description, t.position, t.active, t.is_system "isSystem", t.workflow, t.field_requirements "fieldRequirements",
        t.default_qualification_model_id "defaultQualificationModelId", m.label "defaultQualificationModel", t.created_at "createdAt", t.updated_at "updatedAt",
        (select count(*)::int from campaigns c where c.campaign_type_id = t.id) "campaignCount"
      from campaign_types t left join qualification_models m on m.id = t.default_qualification_model_id
      where t.tenant_id = ${me.tenantId}${q.includeInactive === 'true' ? sql`` : sql` and t.active`}
      order by t.position, t.label`);
  }

  @Post('types')
  @RequirePermissions('campaigns.catalogue.manage')
  async createType(@CurrentUser() me: RequestUser, @Body(new ZodPipe(campaignTypeSchema)) b: z.infer<typeof campaignTypeSchema>) {
    await this.catalogue.ensure(me.tenantId);
    await this.checkModel(me, b.defaultQualificationModelId);
    if ((await this.db.select({ id: campaignTypes.id }).from(campaignTypes).where(and(eq(campaignTypes.tenantId, me.tenantId), eq(campaignTypes.code, b.code)))).length) {
      throw new AppError('CODE_TAKEN', `A campaign type with code "${b.code}" already exists`, 409);
    }
    const id = uuidv7();
    await this.db.insert(campaignTypes).values({ ...b, defaultQualificationModelId: b.defaultQualificationModelId ?? null, description: b.description ?? null, id, tenantId: me.tenantId, createdBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'catalogue.type.create', entityType: 'campaign_type', entityId: id, summary: `${b.code} ${b.label}`, after: b });
    return { id };
  }

  @Patch('types/:id')
  @RequirePermissions('campaigns.catalogue.manage')
  async updateType(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(campaignTypeSchema.partial())) b: Partial<z.infer<typeof campaignTypeSchema>>) {
    const t = (await this.db.select().from(campaignTypes).where(and(eq(campaignTypes.id, id), eq(campaignTypes.tenantId, me.tenantId))))[0];
    if (!t) throw notFound('Campaign type');
    if (b.code && b.code !== t.code) {
      const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from campaigns where campaign_type_id = ${id}`);
      if (n) throw new AppError('CODE_IN_USE', `The code is used by ${n} campaign(s) and cannot change. Edit the label instead.`, 409);
      if ((await this.db.select({ id: campaignTypes.id }).from(campaignTypes).where(and(eq(campaignTypes.tenantId, me.tenantId), eq(campaignTypes.code, b.code)))).length) throw new AppError('CODE_TAKEN', `Code "${b.code}" is already used`, 409);
    }
    if (b.defaultQualificationModelId !== undefined) await this.checkModel(me, b.defaultQualificationModelId);
    await this.db.update(campaignTypes).set({ ...b, updatedAt: new Date() }).where(eq(campaignTypes.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: b.active === false ? 'catalogue.type.deactivate' : 'catalogue.type.update', entityType: 'campaign_type', entityId: id, summary: `${t.code} ${b.label ?? t.label}`, before: { label: t.label, active: t.active, code: t.code }, after: b });
    return { ok: true };
  }

  @Post('types/reorder')
  @HttpCode(200)
  @RequirePermissions('campaigns.catalogue.manage')
  async reorderTypes(@CurrentUser() me: RequestUser, @Body(new ZodPipe(catalogueReorderSchema)) b: { ids: string[] }) {
    await this.reorder('campaign_types', me, b.ids);
    return { ok: true };
  }

  /* ---------------- Qualification models ---------------- */

  @Get('qualification-models')
  @RequirePermissions('campaigns.view')
  async models(@CurrentUser() me: RequestUser, @Query(new ZodPipe(listQuery)) q: { includeInactive?: string }) {
    await this.catalogue.ensure(me.tenantId);
    return rows(this.db, sql`
      select m.id, m.code, m.label, m.description, m.framework, m.components, m.position, m.active, m.is_system "isSystem", m.created_at "createdAt", m.updated_at "updatedAt",
        (select count(*)::int from campaigns c where c.qualification_model_id = m.id) "campaignCount",
        (select count(*)::int from campaign_types t where t.default_qualification_model_id = m.id) "typeCount"
      from qualification_models m where m.tenant_id = ${me.tenantId}${q.includeInactive === 'true' ? sql`` : sql` and m.active`}
      order by m.position, m.label`);
  }

  @Post('qualification-models')
  @RequirePermissions('campaigns.catalogue.manage')
  async createModel(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qualificationModelSchema)) b: z.infer<typeof qualificationModelSchema>) {
    await this.catalogue.ensure(me.tenantId);
    if ((await this.db.select({ id: qualificationModels.id }).from(qualificationModels).where(and(eq(qualificationModels.tenantId, me.tenantId), eq(qualificationModels.code, b.code)))).length) {
      throw new AppError('CODE_TAKEN', `A qualification model with code "${b.code}" already exists`, 409);
    }
    const id = uuidv7();
    await this.db.insert(qualificationModels).values({ ...b, description: b.description ?? null, id, tenantId: me.tenantId, createdBy: me.id });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'catalogue.model.create', entityType: 'qualification_model', entityId: id, summary: `${b.code} ${b.label}`, after: b });
    return { id };
  }

  /** Changes apply to campaigns created afterwards; existing campaigns keep the components in their spec versions. */
  @Patch('qualification-models/:id')
  @RequirePermissions('campaigns.catalogue.manage')
  async updateModel(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() raw: unknown) {
    const m = (await this.db.select().from(qualificationModels).where(and(eq(qualificationModels.id, id), eq(qualificationModels.tenantId, me.tenantId))))[0];
    if (!m) throw notFound('Qualification model');
    const merged = qualificationModelSchema.safeParse({ code: m.code, label: m.label, description: m.description, framework: m.framework, components: m.components, position: m.position, active: m.active, ...(raw as object) });
    if (!merged.success) throw new AppError('VALIDATION', merged.error.issues.map((i) => i.message).join('; '), 422, merged.error.issues);
    const b = merged.data;
    if (b.code !== m.code) {
      const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from campaigns where qualification_model_id = ${id}`);
      if (n) throw new AppError('CODE_IN_USE', `The code is used by ${n} campaign(s) and cannot change. Edit the label instead.`, 409);
      if ((await this.db.select({ id: qualificationModels.id }).from(qualificationModels).where(and(eq(qualificationModels.tenantId, me.tenantId), eq(qualificationModels.code, b.code)))).length) throw new AppError('CODE_TAKEN', `Code "${b.code}" is already used`, 409);
    }
    await this.db.update(qualificationModels).set({ ...b, updatedAt: new Date() }).where(eq(qualificationModels.id, id));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: b.active === false && m.active ? 'catalogue.model.deactivate' : 'catalogue.model.update', entityType: 'qualification_model', entityId: id, summary: `${m.code} ${b.label}`, before: { label: m.label, active: m.active, components: m.components }, after: b });
    return { ok: true };
  }

  @Post('qualification-models/reorder')
  @HttpCode(200)
  @RequirePermissions('campaigns.catalogue.manage')
  async reorderModels(@CurrentUser() me: RequestUser, @Body(new ZodPipe(catalogueReorderSchema)) b: { ids: string[] }) {
    await this.reorder('qualification_models', me, b.ids);
    return { ok: true };
  }

  private async checkModel(me: RequestUser, id: string | null | undefined) {
    if (!id) return;
    const m = await this.catalogue.getModel(this.db, me.tenantId, id);
    if (!m) throw notFound('Qualification model');
    if (!m.active) throw new AppError('MODEL_INACTIVE', `${m.label} is inactive`);
  }

  private async reorder(table: 'campaign_types' | 'qualification_models', me: RequestUser, ids: string[]) {
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) await tx.execute(sql`update ${sql.raw(table)} set position = ${(i + 1) * 10}, updated_at = now() where id = ${id} and tenant_id = ${me.tenantId}`);
    });
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'catalogue.reorder', entityType: table, summary: `${ids.length} records reordered` });
  }
}

@Global()
@Module({ controllers: [CatalogueController], providers: [CatalogueService], exports: [CatalogueService] })
export class CatalogueModule {}

