import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { batchCreateSchema, deliverySchemaCreateSchema, deliverySchemaVersionSchema, feedbackSchema, MappingInput, SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { campaigns, clients, Database, deliveryBatches, deliveryBatchLeads, deliverySchemas, deliverySchemaVersions, fieldMappings, leads, users } from '@leadsmatics/db';
import { buildDeliveryRows, buildFileName, isFormulaLike, missingMandatoryValues, selectDeliverable, toCsv, unmappedMandatory } from '@leadsmatics/rules';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { loadCampaign, lockCampaign } from '../common/campaign-helpers';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { deliveryRecords } from '../common/lead-record';
import { campaignScopeSql } from '../common/scope';
import { audit, campaignEvent, leadEvent, nextCode, notify, sha256, StorageService } from '../common/services';
import { tenantSettings } from './auth';
import { ScreeningService } from './data-intelligence/screening';

type VersionInput = z.infer<typeof deliverySchemaVersionSchema>;

async function mappingsOf(ex: Executor, versionId: string): Promise<MappingInput[]> {
  const list = await ex.select().from(fieldMappings).where(eq(fieldMappings.schemaVersionId, versionId)).orderBy(asc(fieldMappings.position));
  return list.map((m) => ({ clientColumn: m.clientColumn, sourceFieldKey: m.sourceFieldKey, staticValue: m.staticValue, transform: (m.transform as MappingInput['transform']) ?? null, isMandatory: m.isMandatory }));
}

async function renderFile(format: string, header: string[], data: string[][]): Promise<{ buf: Buffer; mime: string; ext: string }> {
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Leads');
    ws.addRow(header).font = { bold: true };
    data.forEach((r) => ws.addRow(r.map((v) => (isFormulaLike(v) ? `'${v}` : v))));
    return { buf: Buffer.from(await wb.xlsx.writeBuffer()), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  }
  return { buf: Buffer.from(toCsv(header, data), 'utf8'), mime: 'text/csv', ext: 'csv' };
}

/** Remaining room under the campaign's daily, weekly and monthly caps (null = no cap). */
async function capRemaining(ex: Executor, c: typeof campaigns.$inferSelect): Promise<number | null> {
  const [r] = await rows<{ d: number; w: number; m: number }>(
    ex,
    sql`select count(*) filter (where delivered_at >= date_trunc('day', now()))::int d, count(*) filter (where delivered_at >= date_trunc('week', now()))::int w,
               count(*) filter (where delivered_at >= date_trunc('month', now()))::int m
        from leads where campaign_id = ${c.id} and delivered_at is not null`,
  );
  const rooms = [c.dailyCap !== null ? c.dailyCap - r.d : null, c.weeklyCap !== null ? c.weeklyCap - r.w : null, c.monthlyCap !== null ? c.monthlyCap - r.m : null].filter((x): x is number => x !== null);
  return rooms.length ? Math.max(0, Math.min(...rooms)) : null;
}

@Controller()
export class DeliveryController {
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
    private screening: ScreeningService,
  ) {}

  /* ---------------- Delivery formats ---------------- */

  @Get('fields')
  fields() {
    return SYSTEM_FIELDS;
  }

  @Get('delivery-schemas')
  @RequirePermissions('delivery_schema.view')
  async listSchemas(@CurrentUser() me: RequestUser) {
    return rows(
      this.db,
      sql`select s.id, s.name, s.is_template "isTemplate", s.client_id "clientId", cl.name client, s.created_at "createdAt",
            (select max(version_no) from delivery_schema_versions v where v.schema_id = s.id)::int "latestVersion",
            (select v.id from delivery_schema_versions v where v.schema_id = s.id and v.status = 'active' order by version_no desc limit 1) "activeVersionId",
            (select v.version_no from delivery_schema_versions v where v.schema_id = s.id and v.status = 'active' order by version_no desc limit 1)::int "activeVersionNo",
            (select count(*)::int from campaigns c join delivery_schema_versions v on v.id = c.delivery_schema_version_id where v.schema_id = s.id) "campaignCount"
          from delivery_schemas s left join clients cl on cl.id = s.client_id where s.tenant_id = ${me.tenantId} order by s.is_template desc, s.name`,
    );
  }

  @Get('delivery-schemas/:id')
  @RequirePermissions('delivery_schema.view')
  async getSchema(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const s = (await this.db.select().from(deliverySchemas).where(and(eq(deliverySchemas.id, id), eq(deliverySchemas.tenantId, me.tenantId))))[0];
    if (!s) throw notFound('Delivery format');
    const versions = await this.db.select({ id: deliverySchemaVersions.id, versionNo: deliverySchemaVersions.versionNo, fileFormat: deliverySchemaVersions.fileFormat, fileNamePattern: deliverySchemaVersions.fileNamePattern, status: deliverySchemaVersions.status, frozenAt: deliverySchemaVersions.frozenAt, createdAt: deliverySchemaVersions.createdAt, createdBy: users.fullName }).from(deliverySchemaVersions).leftJoin(users, eq(users.id, deliverySchemaVersions.createdBy)).where(eq(deliverySchemaVersions.schemaId, id)).orderBy(desc(deliverySchemaVersions.versionNo));
    const withMaps = await Promise.all(versions.map(async (v) => {
      const maps = await mappingsOf(this.db, v.id);
      return { ...v, mappings: maps, unmappedMandatory: unmappedMandatory(maps) };
    }));
    const client = s.clientId ? (await this.db.select({ name: clients.name }).from(clients).where(eq(clients.id, s.clientId)))[0] : null;
    return { ...s, client: client?.name ?? null, versions: withMaps };
  }

  @Post('delivery-schemas')
  @RequirePermissions('delivery_schema.manage')
  async createSchema(@CurrentUser() me: RequestUser, @Body(new ZodPipe(deliverySchemaCreateSchema)) body: z.infer<typeof deliverySchemaCreateSchema>) {
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(deliverySchemas).values({ id, tenantId: me.tenantId, name: body.name, clientId: body.clientId ?? null, isTemplate: body.isTemplate, derivedFromId: body.fromSchemaId ?? null, createdBy: me.id });
      if (body.fromSchemaId) {
        // Copy from a template or another format; the original stays untouched.
        const src = (await tx.select().from(deliverySchemaVersions).where(eq(deliverySchemaVersions.schemaId, body.fromSchemaId)).orderBy(desc(deliverySchemaVersions.versionNo)).limit(1))[0];
        if (src) {
          const vId = uuidv7();
          await tx.insert(deliverySchemaVersions).values({ id: vId, tenantId: me.tenantId, schemaId: id, versionNo: 1, fileFormat: src.fileFormat, fileNamePattern: src.fileNamePattern, status: 'draft', createdBy: me.id });
          const maps = await tx.select().from(fieldMappings).where(eq(fieldMappings.schemaVersionId, src.id));
          if (maps.length) await tx.insert(fieldMappings).values(maps.map((m) => ({ ...m, id: uuidv7(), schemaVersionId: vId })));
        }
      }
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery_schema.create', entityType: 'delivery_schema', entityId: id, summary: body.name });
    });
    return { id };
  }

  /** Saving changes always creates a new version; versions used by a batch are frozen. */
  @Post('delivery-schemas/:id/versions')
  @RequirePermissions('delivery_schema.manage')
  async saveVersion(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deliverySchemaVersionSchema)) body: VersionInput) {
    const s = (await this.db.select().from(deliverySchemas).where(and(eq(deliverySchemas.id, id), eq(deliverySchemas.tenantId, me.tenantId))))[0];
    if (!s) throw notFound('Delivery format');
    const cols = body.mappings.map((m) => m.clientColumn.toLowerCase());
    if (new Set(cols).size !== cols.length) throw new AppError('DUPLICATE_COLUMN', 'Each client column name must be unique');
    const known = new Set(SYSTEM_FIELDS.map((f) => f.key));
    const bad = body.mappings.filter((m) => m.sourceFieldKey && !known.has(m.sourceFieldKey) && !m.sourceFieldKey.startsWith('custom.'));
    if (bad.length) throw new AppError('UNKNOWN_FIELD', `Unknown source fields: ${bad.map((b) => b.sourceFieldKey).join(', ')}`);
    const vId = uuidv7();
    return this.db.transaction(async (tx) => {
      const [{ n }] = await rows<{ n: number }>(tx, sql`select coalesce(max(version_no),0)::int n from delivery_schema_versions where schema_id = ${id}`);
      await tx.insert(deliverySchemaVersions).values({ id: vId, tenantId: me.tenantId, schemaId: id, versionNo: n + 1, fileFormat: body.fileFormat, fileNamePattern: body.fileNamePattern, status: 'draft', createdBy: me.id });
      await tx.insert(fieldMappings).values(body.mappings.map((m, i) => ({ id: uuidv7(), schemaVersionId: vId, position: i, clientColumn: m.clientColumn, sourceFieldKey: m.sourceFieldKey || null, staticValue: m.staticValue || null, transform: m.transform ?? null, isMandatory: m.isMandatory })));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery_schema.version', entityType: 'delivery_schema', entityId: id, summary: `${s.name} v${n + 1}` });
      return { id: vId, versionNo: n + 1, unmappedMandatory: unmappedMandatory(body.mappings) };
    });
  }

  @Post('delivery-schema-versions/:vid/activate')
  @HttpCode(200)
  @RequirePermissions('delivery_schema.manage')
  async activate(@CurrentUser() me: RequestUser, @Param('vid', ParseUUIDPipe) vid: string) {
    const v = (await this.db.select().from(deliverySchemaVersions).where(and(eq(deliverySchemaVersions.id, vid), eq(deliverySchemaVersions.tenantId, me.tenantId))))[0];
    if (!v) throw notFound('Version');
    const missing = unmappedMandatory(await mappingsOf(this.db, vid));
    if (missing.length) throw new AppError('UNMAPPED_MANDATORY', `Map every mandatory column before activating: ${missing.join(', ')}`, 422, missing);
    await this.db.update(deliverySchemaVersions).set({ status: 'active' }).where(eq(deliverySchemaVersions.id, vid));
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'delivery_schema.activate', entityType: 'delivery_schema', entityId: v.schemaId, summary: `v${v.versionNo} activated` });
    return { ok: true };
  }

  /** Sample file: real records from a campaign when given, otherwise an example row. */
  @Get('delivery-schema-versions/:vid/sample')
  @RequirePermissions('delivery_schema.view')
  async sample(@CurrentUser() me: RequestUser, @Param('vid', ParseUUIDPipe) vid: string, @Query('campaignId') campaignId: string | undefined, @Query('format') format: string | undefined, @Res() res: Response) {
    const v = (await this.db.select().from(deliverySchemaVersions).where(and(eq(deliverySchemaVersions.id, vid), eq(deliverySchemaVersions.tenantId, me.tenantId))))[0];
    if (!v) throw notFound('Version');
    const maps = await mappingsOf(this.db, vid);
    let records: Array<Record<string, unknown>> = [];
    if (campaignId) {
      const camp = await loadCampaign(this.db, me, campaignId);
      const ids = (await rows<{ id: string }>(this.db, sql`select id from leads where campaign_id = ${campaignId} and current_version_no > 0 order by updated_at desc limit 5`)).map((r) => r.id);
      records = [...(await deliveryRecords(this.db, ids, camp)).values()];
    }
    if (!records.length) records = [Object.fromEntries(SYSTEM_FIELDS.map((f) => [f.key, f.dataType === 'date' ? new Date().toISOString() : `Sample ${f.label}`]))];
    const { header, rows: data } = buildDeliveryRows(maps, records);
    if (format === 'json') {
      res.json({ header, rows: data });
      return;
    }
    const file = await renderFile(v.fileFormat, header, data);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="sample_v${v.versionNo}.${file.ext}"`);
    res.send(file.buf);
  }

  /* ---------------- Batches ---------------- */

  @Get('delivery/batches')
  @RequirePermissions('delivery.view')
  async batches(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string, @Query('status') status?: string) {
    const conds = [campaignScopeSql(me)];
    if (campaignId) conds.push(sql`b.campaign_id = ${campaignId}`);
    if (status) conds.push(sql`b.status = ${status}`);
    return rows(
      this.db,
      sql`select b.id, b.code, b.status, b.lead_count "leadCount", b.delivery_method "deliveryMethod", b.client_status "clientStatus", b.file_name "fileName", b.released_at "releasedAt", b.created_at "createdAt",
            c.id "campaignId", c.code "campaignCode", c.name "campaignName", cl.name client, g.full_name "generatedBy", a.full_name "approvedBy", v.version_no "schemaVersionNo", s.name "schemaName",
            (select count(*)::int from delivery_batch_leads bl where bl.batch_id = b.id and bl.client_decision = 'accepted') accepted,
            (select count(*)::int from delivery_batch_leads bl where bl.batch_id = b.id and bl.client_decision = 'rejected') rejected
          from delivery_batches b join campaigns c on c.id = b.campaign_id join clients cl on cl.id = c.client_id
          join delivery_schema_versions v on v.id = b.schema_version_id join delivery_schemas s on s.id = v.schema_id
          left join users g on g.id = b.generated_by left join users a on a.id = b.approved_by
          where ${sql.join(conds, sql` and `)} order by b.created_at desc limit 300`,
    );
  }

  @Get('delivery/batches/:id')
  @RequirePermissions('delivery.view')
  async batch(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const b = await this.loadBatch(me, id);
    const items = await rows(
      this.db,
      sql`select bl.lead_id "leadId", bl.lead_version_no "leadVersionNo", bl.status, bl.client_decision "clientDecision", bl.reason_code "reasonCode", bl.note, bl.decided_at "decidedAt",
            l.code, ct.first_name || ' ' || coalesce(ct.last_name,'') name, ct.job_title "jobTitle", a.name company, ct.country
          from delivery_batch_leads bl join leads l on l.id = bl.lead_id join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id
          where bl.batch_id = ${id} order by l.code`,
    );
    return { ...b, items };
  }

  @Get('delivery/eligibility')
  @RequirePermissions('delivery.batch.create')
  async eligibility(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId: string) {
    const c = await loadCampaign(this.db, me, campaignId);
    return this.evaluate(this.db, me, c, 10000, false);
  }

  private async evaluate(ex: Executor, me: RequestUser, c: typeof campaigns.$inferSelect, maxLeads: number, record: boolean) {
    if (!c.deliverySchemaVersionId) return { included: [], excluded: [], blocked: 'Attach a delivery format to this campaign first', capRemaining: null };
    const settings = await tenantSettings(this.db, me.tenantId);
    const maps = await mappingsOf(ex, c.deliverySchemaVersionId);
    const candidates = await rows<{ id: string; stage: string; stage_status: string; is_dnc: boolean; delivered: boolean; fatigue: boolean; contact_id: string }>(
      ex,
      sql`select l.id, l.stage, l.stage_status, ct.is_dnc, l.contact_id,
            exists (select 1 from delivery_batch_leads bl where bl.lead_id = l.id and bl.status <> 'voided') delivered,
            exists (select 1 from leads o join campaigns oc on oc.id = o.campaign_id where o.contact_id = l.contact_id and o.id <> l.id and oc.client_id = ${c.clientId}
                    and o.delivered_at > now() - make_interval(days => ${settings.contactFatigueDays})) fatigue
          from leads l join contacts ct on ct.id = l.contact_id where l.campaign_id = ${c.id} and l.stage = 'delivery' and l.stage_status = 'pending'
          order by l.updated_at asc limit 10000`,
    );
    // Pre-delivery screening against the DNC and suppression vaults; anything not clear is excluded (fail closed).
    const screened = await this.screening.screenLeadContacts(ex, { tenantId: me.tenantId, scope: { clientId: c.clientId, campaignId: c.id }, items: candidates.map((x) => ({ contactId: x.contact_id, leadId: x.id })), stage: 'pre_delivery', actorId: me.id, record });
    const complianceExcluded: Array<{ leadId: string; reason: string }> = [];
    const screenedOk = candidates.filter((x) => {
      const r = screened.get(x.contact_id)?.result ?? 'error';
      if (r === 'clear' || (r === 'dnc' && x.is_dnc)) return true; // contact-flag DNC is reported by the existing rule
      complianceExcluded.push({ leadId: x.id, reason: r === 'dnc' ? 'Contact is on the do-not-contact list' : r === 'suppressed' ? 'Contact is on a suppression list' : 'Compliance screening could not complete' });
      return false;
    });
    const recs = await deliveryRecords(ex, screenedOk.map((x) => x.id), c);
    const cap = await capRemaining(ex, c);
    const result = selectDeliverable(
      screenedOk.map((x) => ({ id: x.id, stage: x.stage as never, stageStatus: x.stage_status as never, contactIsDnc: x.is_dnc, alreadyDelivered: x.delivered, recentlyDeliveredToClient: x.fatigue, missingMandatory: missingMandatoryValues(maps, recs.get(x.id) ?? {}) })),
      { campaignStatus: c.status as never, maxLeads, capRemaining: cap },
    );
    return { ...result, excluded: [...complianceExcluded, ...result.excluded], capRemaining: cap };
  }

  @Post('delivery/batches')
  @RequirePermissions('delivery.batch.create')
  async createBatch(@CurrentUser() me: RequestUser, @Body(new ZodPipe(batchCreateSchema)) body: z.infer<typeof batchCreateSchema>) {
    return this.db.transaction(async (tx) => {
      await lockCampaign(tx, body.campaignId);
      const c = await loadCampaign(tx, me, body.campaignId);
      const ev = await this.evaluate(tx, me, c, body.maxLeads, true);
      if (ev.blocked) throw new AppError('DELIVERY_BLOCKED', ev.blocked);
      if (!ev.included.length) throw new AppError('NOTHING_ELIGIBLE', 'No leads are eligible for delivery right now', 422, ev.excluded.slice(0, 50));
      const id = uuidv7();
      const code = await nextCode(tx, me.tenantId, 'batch', 'DB');
      const versions = await tx.select({ id: leads.id, v: leads.currentVersionNo }).from(leads).where(inArray(leads.id, ev.included));
      await tx.insert(deliveryBatches).values({ id, tenantId: me.tenantId, code, campaignId: c.id, schemaVersionId: c.deliverySchemaVersionId!, status: 'pending_approval', leadCount: ev.included.length, deliveryMethod: body.deliveryMethod, excluded: ev.excluded.slice(0, 500), generatedBy: me.id });
      await tx.insert(deliveryBatchLeads).values(versions.map((x) => ({ batchId: id, leadId: x.id, leadVersionNo: x.v })));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: c.id, actorId: me.id, type: 'batch_created', note: `${code}: ${ev.included.length} leads` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery.batch_create', entityType: 'delivery_batch', entityId: id, summary: `${code} with ${ev.included.length} leads for ${c.code}` });
      return { id, code, included: ev.included.length, excluded: ev.excluded.length };
    });
  }

  /** Release: builds the file from the frozen versions, stores it, freezes the format version and marks leads delivered. */
  @Post('delivery/batches/:id/release')
  @HttpCode(200)
  @RequirePermissions('delivery.batch.release')
  async release(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select id from delivery_batches where id = ${id} for update`);
      const b = await this.loadBatch(me, id, tx);
      if (b.status !== 'pending_approval') throw new AppError('NOT_PENDING', `Batch is ${b.status}`);
      const c = (await tx.select().from(campaigns).where(eq(campaigns.id, b.campaignId)))[0];
      const client = (await tx.select().from(clients).where(eq(clients.id, c.clientId)))[0];
      const v = (await tx.select().from(deliverySchemaVersions).where(eq(deliverySchemaVersions.id, b.schemaVersionId)))[0];
      const items = await tx.select().from(deliveryBatchLeads).where(and(eq(deliveryBatchLeads.batchId, id), eq(deliveryBatchLeads.status, 'included')));
      // Re-check at release: anything that changed since the batch was built (DNC, closure) is voided, not delivered.
      const still = await rows<{ id: string }>(tx, sql`select l.id from leads l join contacts ct on ct.id = l.contact_id where l.id in (${sql.join(items.map((i) => sql`${i.leadId}::uuid`), sql`, `)}) and l.stage = 'delivery' and l.stage_status = 'pending' and not ct.is_dnc`);
      const stillLeads = still.length ? await rows<{ id: string; contact_id: string }>(tx, sql`select id, contact_id from leads where id in (${sql.join(still.map((x) => sql`${x.id}::uuid`), sql`, `)})`) : [];
      const rescreen = await this.screening.screenLeadContacts(tx, { tenantId: me.tenantId, scope: { clientId: c.clientId, campaignId: c.id }, items: stillLeads.map((x) => ({ contactId: x.contact_id, leadId: x.id })), stage: 'pre_delivery', actorId: me.id });
      const ok = new Set(stillLeads.filter((x) => rescreen.get(x.contact_id)?.result === 'clear').map((x) => x.id));
      const dropped = items.filter((i) => !ok.has(i.leadId));
      for (const d of dropped) await tx.update(deliveryBatchLeads).set({ status: 'voided', note: 'No longer eligible at release' }).where(and(eq(deliveryBatchLeads.batchId, id), eq(deliveryBatchLeads.leadId, d.leadId)));
      const finalIds = items.filter((i) => ok.has(i.leadId)).map((i) => i.leadId);
      if (!finalIds.length) throw new AppError('NOTHING_ELIGIBLE', 'None of the batch leads are still eligible');
      const maps = await mappingsOf(tx, v.id);
      const recs = await deliveryRecords(tx, finalIds, c);
      const { header, rows: data } = buildDeliveryRows(maps, finalIds.map((lid) => recs.get(lid) ?? {}));
      const file = await renderFile(v.fileFormat, header, data);
      const fileName = buildFileName(v.fileNamePattern, { client: client.name, campaign: c.code, batch: b.code, date: new Date() }, file.ext);
      const key = this.storage.newKey(me, 'deliveries', file.ext);
      await this.storage.put(key, file.buf, file.mime);
      const now = new Date();
      await tx.update(deliveryBatches).set({ status: 'released', fileKey: key, fileName, fileSha256: sha256(file.buf), approvedBy: me.id, releasedAt: now, leadCount: finalIds.length }).where(eq(deliveryBatches.id, id));
      if (!v.frozenAt) await tx.update(deliverySchemaVersions).set({ frozenAt: now }).where(eq(deliverySchemaVersions.id, v.id));
      await tx.update(leads).set({ stage: 'client_review', stageStatus: 'pending', deliveredAt: now, updatedAt: now }).where(inArray(leads.id, finalIds));
      for (const lid of finalIds) await leadEvent(tx, { tenantId: me.tenantId, leadId: lid, campaignId: c.id, type: 'delivered', actorId: me.id, from: { stage: 'delivery', status: 'pending' }, to: { stage: 'client_review', status: 'pending' }, payload: { batch: b.code } });
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: c.id, actorId: me.id, type: 'batch_released', note: `${b.code}: ${finalIds.length} leads${dropped.length ? `, ${dropped.length} voided` : ''}` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery.batch_release', entityType: 'delivery_batch', entityId: id, summary: `${b.code}: ${finalIds.length} leads released to ${client.name}` });
      await notify(tx, me.tenantId, [c.accountManagerId, c.campaignManagerId, b.generatedBy], { title: `Delivered ${b.code}`, body: `${finalIds.length} leads for ${c.code}`, link: `/delivery/${id}` });
      return { released: finalIds.length, voided: dropped.length, fileName };
    });
  }

  @Post('delivery/batches/:id/void')
  @HttpCode(200)
  @RequirePermissions('delivery.batch.create')
  async void(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const b = await this.loadBatch(me, id);
    if (b.status !== 'pending_approval') throw new AppError('NOT_PENDING', 'Only batches awaiting release can be voided');
    await this.db.transaction(async (tx) => {
      await tx.update(deliveryBatches).set({ status: 'voided' }).where(eq(deliveryBatches.id, id));
      await tx.update(deliveryBatchLeads).set({ status: 'voided' }).where(eq(deliveryBatchLeads.batchId, id));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery.batch_void', entityType: 'delivery_batch', entityId: id, summary: b.code });
    });
    return { ok: true };
  }

  @Get('delivery/batches/:id/file')
  @RequirePermissions('delivery.view', 'leads.export')
  async file(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const b = await this.loadBatch(me, id);
    if (!b.fileKey) throw new AppError('NO_FILE', 'This batch has not been released');
    const settings = await tenantSettings(this.db, me.tenantId);
    if (b.leadCount > settings.exportRowLimit && !me.permissions['delivery.batch.release']) throw new AppError('EXPORT_LIMIT', `Files over ${settings.exportRowLimit} rows need release rights`, 403);
    const buf = await this.storage.get(b.fileKey);
    await audit(this.db, { tenantId: me.tenantId, actorId: me.id, action: 'export.download', entityType: 'delivery_batch', entityId: id, summary: `${b.code} (${b.leadCount} rows) downloaded` });
    res.setHeader('Content-Type', b.fileName?.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(b.fileName ?? b.code)}"`);
    res.send(buf);
  }

  /** Client acceptance and rejection, per lead. Rejections inside the window become replacement work. */
  @Post('delivery/batches/:id/feedback')
  @HttpCode(200)
  @RequirePermissions('delivery.feedback')
  async feedback(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(feedbackSchema)) body: z.infer<typeof feedbackSchema>) {
    return this.db.transaction(async (tx) => {
      const b = await this.loadBatch(me, id, tx);
      if (b.status !== 'released') throw new AppError('NOT_RELEASED', 'Feedback can only be recorded on released batches');
      const c = (await tx.select().from(campaigns).where(eq(campaigns.id, b.campaignId)))[0];
      let accepted = 0;
      let rejected = 0;
      for (const it of body.items) {
        if (it.decision === 'rejected' && !it.reasonCode) throw new AppError('REASON_REQUIRED', 'Every rejection needs a reason');
        const bl = (await tx.select().from(deliveryBatchLeads).where(and(eq(deliveryBatchLeads.batchId, id), eq(deliveryBatchLeads.leadId, it.leadId))))[0];
        if (!bl || bl.status !== 'included') continue;
        await tx.update(deliveryBatchLeads).set({ clientDecision: it.decision, reasonCode: it.reasonCode ?? null, note: it.note ?? null, decidedBy: me.id, decidedAt: new Date() }).where(and(eq(deliveryBatchLeads.batchId, id), eq(deliveryBatchLeads.leadId, it.leadId)));
        await tx.update(leads).set({ stageStatus: it.decision === 'accepted' ? 'passed' : 'failed', clientDecision: it.decision, clientReasonCode: it.reasonCode ?? null, updatedAt: new Date() }).where(eq(leads.id, it.leadId));
        await leadEvent(tx, { tenantId: me.tenantId, leadId: it.leadId, campaignId: c.id, type: 'client_decided', actorId: me.id, from: { stage: 'client_review', status: 'pending' }, to: { stage: 'client_review', status: it.decision === 'accepted' ? 'passed' : 'failed' }, payload: { reasonCode: it.reasonCode, note: it.note } });
        it.decision === 'accepted' ? accepted++ : rejected++;
      }
      const [t] = await rows<{ total: number; acc: number; rej: number }>(tx, sql`select count(*)::int total, count(*) filter (where client_decision = 'accepted')::int acc, count(*) filter (where client_decision = 'rejected')::int rej from delivery_batch_leads where batch_id = ${id} and status = 'included'`);
      const clientStatus = t.acc + t.rej < t.total ? 'partial' : t.rej === 0 ? 'accepted' : t.acc === 0 ? 'rejected' : 'partially_accepted';
      await tx.update(deliveryBatches).set({ clientStatus }).where(eq(deliveryBatches.id, id));
      await campaignEvent(tx, { tenantId: me.tenantId, campaignId: c.id, actorId: me.id, type: 'client_feedback', note: `${b.code}: ${accepted} accepted, ${rejected} rejected` });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'delivery.feedback', entityType: 'delivery_batch', entityId: id, summary: `${b.code}: ${accepted} accepted, ${rejected} rejected` });
      if (rejected) await notify(tx, me.tenantId, [c.campaignManagerId, c.operationsManagerId, c.accountManagerId], { title: `${rejected} rejected in ${b.code}`, body: 'Replacements are now due', link: `/delivery/${id}` });
      return { accepted, rejected, clientStatus };
    });
  }

  private async loadBatch(me: RequestUser, id: string, ex: Executor = this.db) {
    const b = (await ex.select().from(deliveryBatches).where(and(eq(deliveryBatches.id, id), eq(deliveryBatches.tenantId, me.tenantId))))[0];
    if (!b) throw notFound('Batch');
    await loadCampaign(ex, me, b.campaignId);
    const camp = (await ex.select({ code: campaigns.code, name: campaigns.name }).from(campaigns).where(eq(campaigns.id, b.campaignId)))[0];
    return { ...b, campaignCode: camp.code, campaignName: camp.name, leadCount: num(b.leadCount) };
  }
}

@Module({ controllers: [DeliveryController] })
export class DeliveryModule {}
