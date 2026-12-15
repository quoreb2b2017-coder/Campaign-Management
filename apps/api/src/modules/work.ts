import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { callAttemptSchema, LeadStage, qaAssignSchema, qaReviewSchema, StageStatus, validationSchema } from '@leadsmatics/contracts';
import { accounts, callAttempts, campaignQuestions, campaigns, campaignSpecVersions, contacts, Database, deliverySchemaVersions, dncEntries, fieldMappings, leads, leadVersions, qaReviews, specAcknowledgments, suppressions, validationResults } from '@leadsmatics/db';
import { dispositionEffect, insideCallingWindow, missingMandatoryValues, nextStage, reworkStage } from '@leadsmatics/rules';
import { and, desc, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { can, CurrentUser, loadRequestUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { deliveryRecords, flattenLead } from '../common/lead-record';
import { leadScopeSql } from '../common/scope';
import { audit, leadEvent, notify } from '../common/services';
import { tenantSettings } from './auth';
import { hashEmail, loadLead } from './leads';
import { ScreeningService } from './data-intelligence/screening';
import { displayHint, matchKey } from './data-intelligence/shared';

type CallInput = z.infer<typeof callAttemptSchema>;
type Lead = typeof leads.$inferSelect;
type Campaign = typeof campaigns.$inferSelect;
type Answers = CallInput['answers'];

async function getSpec(ex: Executor, camp: Campaign) {
  return camp.activeSpecVersionId ? (await ex.select().from(campaignSpecVersions).where(eq(campaignSpecVersions.id, camp.activeSpecVersionId)))[0] ?? null : null;
}

/** Scores answers by question weight and checks mandatory and disqualifying answers. */
async function scoreAnswers(ex: Executor, campaignId: string, touchpoint: number, answers: Answers) {
  const qs = await ex.select().from(campaignQuestions).where(and(eq(campaignQuestions.campaignId, campaignId), eq(campaignQuestions.isActive, true)));
  const relevant = qs.filter((q) => q.touchpointNumber === touchpoint || touchpoint === 0);
  const missing = relevant.filter((q) => q.mandatory && (answers[q.id] === undefined || answers[q.id] === '' || (Array.isArray(answers[q.id]) && !(answers[q.id] as string[]).length)));
  let score = 0;
  const disqualified: string[] = [];
  for (const q of relevant) {
    const a = answers[q.id];
    if (a === undefined || a === '') continue;
    const vals = Array.isArray(a) ? a.map(String) : [String(a)];
    if ((q.disqualifyOn as string[]).some((d) => vals.includes(d))) disqualified.push(q.text);
    else score += num(q.weight);
  }
  return { missing: missing.map((q) => q.text), score, disqualified };
}

/** Freezes the agent's submission as a new lead version. QA and validation never edit it. */
async function freezeSubmission(tx: Executor, me: RequestUser, l: Lead, camp: Campaign, answers: Answers, corrections: Record<string, string>, reason: string) {
  const c = (await tx.select().from(contacts).where(eq(contacts.id, l.contactId)))[0];
  const a = l.accountId ? (await tx.select().from(accounts).where(eq(accounts.id, l.accountId)))[0] : null;
  const lastCall = (await tx.select().from(callAttempts).where(eq(callAttempts.leadId, l.id)).orderBy(desc(callAttempts.createdAt)).limit(1))[0];
  const data = { ...flattenLead(l, c, a, camp, lastCall ?? null), ...corrections, submitted_at: new Date().toISOString() };
  const versionNo = l.currentVersionNo + 1;
  await tx.insert(leadVersions).values({ leadId: l.id, versionNo, tenantId: me.tenantId, data, answers, reason, createdBy: me.id });
  return versionNo;
}

async function validationChecks(ex: Executor, l: Lead, camp: Campaign, fatigueDays: number, screening: ScreeningService, actorId: string | null, recordHistory: boolean) {
  const spec = await getSpec(ex, camp);
  const record = (await deliveryRecords(ex, [l.id], camp)).get(l.id) ?? {};
  const c = (await ex.select().from(contacts).where(eq(contacts.id, l.contactId)))[0];
  const checks: Array<{ key: string; label: string; passed: boolean; detail?: string }> = [];

  if (camp.deliverySchemaVersionId) {
    const maps = await ex.select().from(fieldMappings).where(eq(fieldMappings.schemaVersionId, camp.deliverySchemaVersionId));
    const missing = missingMandatoryValues(maps.map((m) => ({ ...m, transform: m.transform as never })), record);
    checks.push({ key: 'delivery_fields', label: 'Every mandatory delivery column has a value', passed: !missing.length, detail: missing.length ? `Missing: ${missing.join(', ')}` : undefined });
  } else {
    checks.push({ key: 'delivery_fields', label: 'Delivery format attached to campaign', passed: false, detail: 'No delivery format attached' });
  }
  const required = Object.entries((spec?.leadFields as Record<string, string>) ?? {}).filter(([, v]) => v === 'required').map(([k]) => k);
  const missingSpec = required.filter((k) => record[k] === null || record[k] === undefined || String(record[k]).trim() === '');
  checks.push({ key: 'spec_fields', label: 'Required specification fields present', passed: !missingSpec.length, detail: missingSpec.length ? `Missing: ${missingSpec.join(', ')}` : undefined });
  // Suppression and DNC vaults (global, client and campaign scope). A screening failure fails both checks.
  const sc = (await screening.screenLeadContacts(ex, { tenantId: l.tenantId, scope: { clientId: camp.clientId, campaignId: camp.id }, items: [{ contactId: c.id, leadId: l.id }], stage: 'pre_delivery', actorId, record: recordHistory })).get(c.id)!;
  const isDnc = sc.matches.some((m) => m.vault === 'dnc' || m.vault === 'contact_flag');
  const isSup = sc.matches.some((m) => m.vault === 'suppression');
  checks.push({ key: 'dnc', label: 'Contact is not do-not-contact', passed: sc.result !== 'error' && !isDnc && !c.isDnc, detail: sc.result === 'error' ? 'Screening could not complete' : undefined });
  checks.push({ key: 'suppression', label: 'Not on a suppression list', passed: sc.result !== 'error' && !isSup, detail: sc.result === 'error' ? 'Screening could not complete' : undefined });

  const [dup] = await rows<{ n: number }>(ex, sql`select count(*)::int n from leads o join campaigns oc on oc.id = o.campaign_id where o.contact_id = ${l.contactId} and o.id <> ${l.id} and oc.client_id = ${camp.clientId} and o.delivered_at > now() - make_interval(days => ${fatigueDays})`);
  checks.push({ key: 'fatigue', label: `Not delivered to this client in the last ${fatigueDays} days`, passed: num(dup.n) === 0 });

  const op = (spec?.operational as Record<string, unknown>) ?? {};
  if (op.oneContactPerOrganization && l.accountId) {
    const [same] = await rows<{ n: number }>(ex, sql`select count(*)::int n from leads where campaign_id = ${camp.id} and account_id = ${l.accountId} and id <> ${l.id} and stage in ('delivery','client_review')`);
    checks.push({ key: 'one_per_org', label: 'One contact per organisation', passed: num(same.n) === 0, detail: num(same.n) ? 'Another contact from this company is already approved' : undefined });
  }
  const val = (spec?.validation as Record<string, boolean>) ?? {};
  const countries = ((camp.targeting as Record<string, string[]>) ?? {}).countries ?? [];
  if (val.geographyValidation && countries.length) {
    const country = String(record.country ?? '');
    checks.push({ key: 'geography', label: 'Inside target geography', passed: countries.some((x) => x.toLowerCase() === country.toLowerCase()), detail: country || 'No country' });
  }
  return checks;
}

@Controller()
export class WorkController {
  constructor(@Inject(DB) private db: Database, private screening: ScreeningService) {}

  /* ---------------- Calling workspace ---------------- */

  @Get('calling/queue')
  @RequirePermissions('leads.work')
  async queue(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    const settings = await tenantSettings(this.db, me.tenantId);
    const cond = campaignId ? sql` and l.campaign_id = ${campaignId}` : sql``;
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select l.id, l.code, l.stage, l.stage_status, l.attempts, l.last_disposition, l.next_follow_up_at, l.updated_at, l.contact_id, c.client_id,
            ct.first_name, ct.last_name, ct.job_title, ct.country, ct.timezone, a.name company, c.id campaign_id, c.code campaign_code, c.name campaign_name, c.priority
          from leads l join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id join campaigns c on c.id = l.campaign_id
          where l.assigned_user_id = ${me.id} and not ct.is_dnc and l.stage in ('assigned','engaged') and l.stage_status in ('pending','in_progress','on_hold','rework') and c.status = 'live'${cond}
          order by (l.stage_status = 'rework') desc, (l.next_follow_up_at is not null and l.next_follow_up_at <= now()) desc,
            case c.priority when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, l.attempts asc, l.created_at asc
          limit 300`,
    );
    // Leads whose contact is on a DNC or suppression list (or cannot be screened) never reach the dialer.
    const byCampaign = new Map<string, typeof list>();
    for (const r of list) byCampaign.set(r.campaign_id as string, [...(byCampaign.get(r.campaign_id as string) ?? []), r]);
    const allowed = new Set<string>();
    for (const [cid, group] of byCampaign) {
      const res = await this.screening.screenLeadContacts(this.db, { tenantId: me.tenantId, scope: { clientId: group[0].client_id as string, campaignId: cid }, items: group.map((g) => ({ contactId: g.contact_id as string, leadId: g.id as string })), stage: 'pre_call', actorId: me.id, record: false });
      for (const g of group) if (res.get(g.contact_id as string)?.result === 'clear') allowed.add(g.id as string);
    }
    const now = new Date();
    return list.filter((r) => allowed.has(r.id as string)).map((r) => ({
      id: r.id, code: r.code, stage: r.stage, stageStatus: r.stage_status, attempts: r.attempts, lastDisposition: r.last_disposition, nextFollowUpAt: r.next_follow_up_at,
      name: [r.first_name, r.last_name].filter(Boolean).join(' '), jobTitle: r.job_title, company: r.company, country: r.country, timezone: r.timezone,
      campaignId: r.campaign_id, campaignCode: r.campaign_code, campaignName: r.campaign_name, priority: r.priority,
      callbackDue: !!r.next_follow_up_at && new Date(r.next_follow_up_at as string) <= now,
      insideCallingWindow: insideCallingWindow(now, r.timezone as string | null, settings.callingWindowStart, settings.callingWindowEnd),
    }));
  }

  /**
   * Screens the lead's contact before a call. DNC or suppressed contacts close the lead (with an event) and are
   * refused; if screening cannot complete the call is refused without changing the lead.
   */
  private async callGate(me: RequestUser, id: string): Promise<{ allowed: boolean; code?: string; message?: string; result: string }> {
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.assignedUserId !== me.id) throw new ForbiddenException('Only the assigned agent can call this lead');
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      const sc = (await this.screening.screenLeadContacts(tx, { tenantId: me.tenantId, scope: { clientId: camp.clientId, campaignId: camp.id }, items: [{ contactId: l.contactId, leadId: l.id }], stage: 'pre_call', actorId: me.id })).get(l.contactId)!;
      if (sc.result === 'clear') return { allowed: true, result: sc.result };
      if (sc.result === 'error') return { allowed: false, code: 'SCREENING_UNAVAILABLE', message: 'Do-not-call screening could not complete, so this call is blocked. Try again shortly or tell your team leader.', result: sc.result };
      const reason = sc.result === 'dnc' ? 'do_not_contact' : 'suppressed';
      if (l.stage !== 'closed') {
        await tx.update(leads).set({ stage: 'closed', stageStatus: 'failed', closeReason: reason, version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, l.id));
        await leadEvent(tx, { tenantId: me.tenantId, leadId: l.id, campaignId: l.campaignId, type: 'stage_changed', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to: { stage: 'closed', status: 'failed' }, payload: { reason: `pre-call screening: ${sc.result}` } });
      }
      return sc.result === 'dnc'
        ? { allowed: false, code: 'DNC', message: 'This contact is on a do-not-call list. The lead has been closed; do not call.', result: sc.result }
        : { allowed: false, code: 'SUPPRESSED', message: 'This contact is on a suppression list for this campaign or client. The lead has been closed; do not call.', result: sc.result };
    });
  }

  /** Called by the calling workspace before the number is dialled. */
  @Post('leads/:id/call-check')
  @HttpCode(200)
  @RequirePermissions('leads.work')
  async callCheck(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const g = await this.callGate(me, id);
    return { allowed: g.allowed, result: g.result, code: g.code ?? null, message: g.message ?? null };
  }

  @Post('leads/:id/calls')
  @RequirePermissions('leads.work')
  async logCall(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(callAttemptSchema)) body: CallInput) {
    // Pre-call compliance gate (fail closed). Recording an opt-out is always allowed, since it only adds protection.
    if (body.disposition !== 'do_not_contact') {
      const gate = await this.callGate(me, id);
      if (!gate.allowed) throw new AppError(gate.code!, gate.message!, gate.code === 'SCREENING_UNAVAILABLE' ? 503 : 409);
    }
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.assignedUserId !== me.id) throw new ForbiddenException('Only the assigned agent can log calls on this lead');
      if (!['assigned', 'engaged'].includes(l.stage)) throw new AppError('NOT_WORKABLE', `This lead is at ${l.stage} and cannot take calls`);
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      if (camp.status !== 'live') throw new AppError('CAMPAIGN_NOT_LIVE', `${camp.code} is ${camp.status.replace(/_/g, ' ')}; work is paused`);
      await this.requireSpecAck(tx, me, camp);
      const spec = await getSpec(tx, camp);
      const workflow = camp.workflow as LeadStage[];
      let effect = dispositionEffect(workflow, body.disposition);
      let score: number | null = null;

      if (effect.submit) {
        const s = await scoreAnswers(tx, camp.id, l.touchpointNumber, body.answers);
        if (s.missing.length) throw new AppError('ANSWERS_MISSING', `Answer the mandatory questions: ${s.missing.join('; ')}`);
        if ((spec?.validation as Record<string, boolean>)?.callRecordingRequired && !body.recordingRef) throw new AppError('RECORDING_REQUIRED', 'This campaign needs a call recording reference');
        const threshold = num((spec?.qualification as Record<string, unknown>)?.scoreThreshold ?? 0);
        score = s.score;
        if (s.disqualified.length) effect = { stage: 'closed', status: 'failed', closeReason: 'disqualified' };
        else if (threshold && s.score < threshold) throw new AppError('BELOW_THRESHOLD', `Qualification score ${s.score} is below the campaign threshold of ${threshold}`);
        else if (effect.stage === 'qa' && (spec?.validation as Record<string, boolean>)?.manualQaRequired === false) effect = { ...effect, stage: nextStage(workflow, 'qa') ?? 'validation' };
      }

      await tx.insert(callAttempts).values({ id: uuidv7(), tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, agentId: me.id, disposition: body.disposition, notes: body.notes ?? null, durationSeconds: body.durationSeconds ?? null, followUpAt: body.followUpAt ? new Date(body.followUpAt) : null, recordingRef: body.recordingRef ?? null, answers: body.answers });

      let versionNo = l.currentVersionNo;
      if (effect.submit && effect.stage !== 'closed') versionNo = await freezeSubmission(tx, me, l, camp, body.answers, body.corrections, 'Agent submission');
      if (effect.markDnc) {
        const c = (await tx.select().from(contacts).where(eq(contacts.id, l.contactId)))[0];
        await tx.update(contacts).set({ isDnc: true }).where(eq(contacts.id, l.contactId));
        if (c.email) await tx.insert(suppressions).values({ id: uuidv7(), tenantId: me.tenantId, kind: 'email', value: hashEmail(c.email), reason: 'Do-not-contact requested on call', createdBy: me.id });
        // Opt-out on a call goes into the DNC vault for every identifier of the contact (hashed; never deleted).
        const v = this.screening.contactValues(c);
        const entries = [...v.phones.map((p) => ({ kind: 'phone', n: p })), ...v.emails.map((e) => ({ kind: 'email', n: e }))];
        if (entries.length) {
          await tx.insert(dncEntries).values(entries.map((e) => ({ id: uuidv7(), tenantId: me.tenantId, scope: 'global', kind: e.kind, matchKey: matchKey(e.kind as 'phone' | 'email', e.n), displayHint: displayHint(e.kind as 'phone' | 'email', e.n), country: c.country, source: 'call_opt_out', reason: `Opt-out on call for lead ${l.code}`, createdBy: me.id }))).onConflictDoNothing();
        }
        await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'dnc.add', entityType: 'contact', entityId: c.id, summary: `call opt-out: ${entries.length} identifiers added to the DNC vault` });
      }
      await tx
        .update(leads)
        .set({
          stage: effect.stage, stageStatus: effect.status, closeReason: effect.closeReason ?? null, attempts: l.attempts + 1, lastDisposition: body.disposition,
          nextFollowUpAt: body.disposition === 'callback' && body.followUpAt ? new Date(body.followUpAt) : null,
          ...(effect.submit && effect.stage !== 'closed' ? { submittedBy: me.id, currentVersionNo: versionNo, qualificationScore: score === null ? null : String(score) } : {}),
          version: l.version + 1, updatedAt: new Date(),
        })
        .where(eq(leads.id, id));
      await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: 'call_logged', actorId: me.id, payload: { disposition: body.disposition, durationSeconds: body.durationSeconds } });
      if (effect.stage !== l.stage || effect.status !== l.stageStatus) {
        await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: effect.submit ? 'submitted' : 'stage_changed', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to: { stage: effect.stage, status: effect.status }, payload: effect.submit ? { versionNo } : {} });
      }
      return { stage: effect.stage, stageStatus: effect.status, versionNo };
    });
  }

  /** Submission without a call (content syndication, email touches): freezes the record and sends it on. */
  @Post('leads/:id/submit')
  @HttpCode(200)
  @RequirePermissions('leads.work')
  async submit(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(callAttemptSchema.pick({ answers: true, corrections: true, notes: true }))) body: Pick<CallInput, 'answers' | 'corrections' | 'notes'>) {
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.assignedUserId && l.assignedUserId !== me.id) throw new ForbiddenException('This lead is assigned to someone else');
      if (!['verified', 'assigned', 'engaged'].includes(l.stage)) throw new AppError('NOT_WORKABLE', `This lead is at ${l.stage}`);
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      if (camp.status !== 'live') throw new AppError('CAMPAIGN_NOT_LIVE', 'Campaign is not live');
      await this.requireSpecAck(tx, me, camp);
      const s = await scoreAnswers(tx, camp.id, l.touchpointNumber, body.answers);
      if (s.missing.length) throw new AppError('ANSWERS_MISSING', `Answer the mandatory questions: ${s.missing.join('; ')}`);
      const workflow = camp.workflow as LeadStage[];
      const spec = await getSpec(tx, camp);
      let to = nextStage(workflow, 'qualified') ?? 'delivery';
      if (to === 'qa' && (spec?.validation as Record<string, boolean>)?.manualQaRequired === false) to = nextStage(workflow, 'qa') ?? 'validation';
      if (s.disqualified.length) to = 'closed';
      const versionNo = to === 'closed' ? l.currentVersionNo : await freezeSubmission(tx, me, l, camp, body.answers, body.corrections, 'Submission');
      await tx.update(leads).set({ stage: to, stageStatus: to === 'closed' ? 'failed' : 'pending', closeReason: to === 'closed' ? 'disqualified' : null, submittedBy: me.id, assignedUserId: l.assignedUserId ?? me.id, currentVersionNo: versionNo, qualificationScore: String(s.score), version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, id));
      await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: 'submitted', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to: { stage: to, status: to === 'closed' ? 'failed' : 'pending' }, payload: { versionNo, notes: body.notes } });
      return { stage: to, versionNo };
    });
  }

  private async requireSpecAck(tx: Executor, me: RequestUser, camp: Campaign) {
    if (!camp.activeSpecVersionId) return;
    const ack = (await tx.select().from(specAcknowledgments).where(and(eq(specAcknowledgments.specVersionId, camp.activeSpecVersionId), eq(specAcknowledgments.userId, me.id))))[0];
    if (!ack) throw new AppError('SPEC_ACK_REQUIRED', `Read and acknowledge the ${camp.code} specification before working its leads`, 428);
  }

  @Get('calling/stats')
  @RequirePermissions('leads.work')
  async stats(@CurrentUser() me: RequestUser) {
    const [r] = await rows<Record<string, number>>(
      this.db,
      sql`select
          (select count(*)::int from leads l join campaigns c on c.id = l.campaign_id where l.assigned_user_id = ${me.id} and l.stage in ('assigned','engaged') and c.status = 'live') queue,
          (select count(*)::int from leads where assigned_user_id = ${me.id} and next_follow_up_at <= now() and stage = 'engaged') callbacks_due,
          (select count(*)::int from leads where assigned_user_id = ${me.id} and stage_status = 'rework') rework,
          (select count(*)::int from call_attempts where agent_id = ${me.id} and created_at >= date_trunc('day', now())) calls_today,
          (select count(*)::int from lead_events where actor_id = ${me.id} and event_type = 'submitted' and occurred_at >= date_trunc('week', now())) submitted_week,
          (select count(*)::int from lead_events e join leads l on l.id = e.lead_id where l.submitted_by = ${me.id} and e.to_stage = 'delivery' and e.occurred_at >= date_trunc('week', now())) approved_week`,
    );
    return { queue: r.queue, callbacksDue: r.callbacks_due, rework: r.rework, callsToday: r.calls_today, submittedThisWeek: r.submitted_week, approvedThisWeek: r.approved_week };
  }

  /* ---------------- QA ---------------- */

  /**
   * QA queue within the reviewer's lead scope. Reviewers see unassigned leads and leads assigned to them; QA managers
   * (`qa.assign`) see everything in scope and can filter by view. Escalated leads (on hold) are resolved by QA managers.
   */
  @Get('qa/queue')
  async qaQueue(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string, @Query('view') view?: string) {
    if (!can(me, 'qa.review') && !can(me, 'qa.assign')) throw new ForbiddenException('QA queue needs qa.review or qa.assign');
    const settings = await tenantSettings(this.db, me.tenantId);
    const manager = can(me, 'qa.assign');
    const v = ['mine', 'unassigned', 'escalated', 'all'].includes(view ?? '') ? view : manager ? 'all' : 'available';
    const extra = v === 'mine' ? sql` and l.qa_assignee_id = ${me.id}` : v === 'unassigned' ? sql` and l.qa_assignee_id is null and l.stage_status = 'pending'` : v === 'escalated' ? sql` and l.stage_status = 'on_hold'`
      : manager ? sql`` : sql` and (l.qa_assignee_id is null or l.qa_assignee_id = ${me.id})`;
    return this.reviewQueue(me, 'qa', ['pending', 'on_hold'], campaignId, settings.qaSlaHours, extra);
  }

  /** Assign (or release with reviewerId null) QA work. The reviewer must hold qa.review, see the lead, and not be its agent. */
  @Post('qa/assign')
  @HttpCode(200)
  @RequirePermissions('qa.assign')
  async qaAssign(@CurrentUser() me: RequestUser, @Body(new ZodPipe(qaAssignSchema)) b: z.infer<typeof qaAssignSchema>) {
    const ids = sql.join(b.leadIds.map((i) => sql`${i}::uuid`), sql`, `);
    const list = await rows<{ id: string; code: string; campaign_id: string; submitted_by: string | null; qa_assignee_id: string | null }>(this.db, sql`select l.id, l.code, l.campaign_id, l.submitted_by, l.qa_assignee_id from leads l where l.id in (${ids}) and ${leadScopeSql(me)} and l.stage = 'qa'`);
    if (list.length !== new Set(b.leadIds).size) throw new AppError('NOT_IN_QA', 'Some leads are not in QA or are outside your access', 422);
    let reviewerName = 'the shared queue';
    if (b.reviewerId) {
      const reviewer = await loadRequestUser(this.db, b.reviewerId);
      if (!reviewer || reviewer.tenantId !== me.tenantId || !reviewer.permissions['qa.review']) throw new AppError('NOT_A_REVIEWER', 'That person is not an active QA reviewer', 422);
      const visible = await rows<{ id: string }>(this.db, sql`select l.id from leads l where l.id in (${ids}) and ${leadScopeSql(reviewer)}`);
      if (visible.length !== list.length) throw new AppError('OUTSIDE_REVIEWER_SCOPE', `${reviewer.fullName} is not assigned to every campaign of these leads; add them to the campaign for QA first`, 422);
      const own = list.filter((l) => l.submitted_by === reviewer.id);
      if (own.length) throw new AppError('OWN_SUBMISSION', `${reviewer.fullName} submitted ${own.map((l) => l.code).join(', ')} and cannot review it`, 422);
      reviewerName = reviewer.fullName;
    }
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`update leads set qa_assignee_id = ${b.reviewerId}, updated_at = now(), version = version + 1 where id in (${ids})`);
      for (const l of list) await leadEvent(tx, { tenantId: me.tenantId, leadId: l.id, campaignId: l.campaign_id, type: 'qa_assigned', actorId: me.id, payload: { from: l.qa_assignee_id, to: b.reviewerId } });
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'qa.assign', entityType: 'lead', entityId: list[0].id, summary: `${list.length} lead(s) assigned to ${reviewerName}`, after: { leadIds: b.leadIds, reviewerId: b.reviewerId } });
      if (b.reviewerId && b.reviewerId !== me.id) await notify(tx, me.tenantId, [b.reviewerId], { title: `${list.length} lead(s) assigned to you for QA`, body: list.slice(0, 5).map((l) => l.code).join(', '), link: '/qa?view=mine' });
    });
    return { assigned: list.length };
  }

  /** Reviewer workload and outcomes over the last 30 days, for leads in the caller's scope. */
  @Get('qa/workload')
  async qaWorkload(@CurrentUser() me: RequestUser) {
    if (!can(me, 'qa.assign') && !can(me, 'qa.reports.view')) throw new ForbiddenException('Reviewer workload needs qa.assign or qa.reports.view');
    const list = await rows<Record<string, unknown>>(this.db, sql`
      with reviewers as (
        select distinct u.id, u.full_name from users u join user_roles ur on ur.user_id = u.id join role_permissions rp on rp.role_id = ur.role_id
        where u.tenant_id = ${me.tenantId} and u.is_active and rp.permission_key = 'qa.review'
      ), decided as (
        select q.reviewer_id, q.decision, q.created_at,
          extract(epoch from (q.created_at - (select max(e.occurred_at) from lead_events e where e.lead_id = q.lead_id and e.to_stage = 'qa' and e.occurred_at <= q.created_at))) / 3600 hours
        from qa_reviews q join leads l on l.id = q.lead_id where q.tenant_id = ${me.tenantId} and q.created_at >= now() - interval '30 days' and ${leadScopeSql(me)}
      )
      select r.id, r.full_name "fullName",
        (select count(*)::int from leads l where l.qa_assignee_id = r.id and l.stage = 'qa' and ${leadScopeSql(me)}) assigned,
        count(d.*) filter (where d.created_at >= date_trunc('day', now()))::int today,
        count(d.*)::int decided30,
        count(d.*) filter (where d.decision = 'approved')::int approved,
        count(d.*) filter (where d.decision = 'rework')::int rework,
        count(d.*) filter (where d.decision = 'rejected')::int rejected,
        count(d.*) filter (where d.decision = 'escalated')::int escalated,
        round(avg(d.hours)::numeric, 1) "avgTurnaroundHours"
      from reviewers r left join decided d on d.reviewer_id = r.id group by r.id, r.full_name order by r.full_name`);
    const [totals] = await rows<Record<string, number>>(this.db, sql`select count(*) filter (where l.stage_status = 'pending')::int pending, count(*) filter (where l.stage_status = 'pending' and l.qa_assignee_id is null)::int unassigned,
      count(*) filter (where l.stage_status = 'on_hold')::int escalated from leads l where l.stage = 'qa' and ${leadScopeSql(me)}`);
    return { reviewers: list.map((r) => ({ ...r, avgTurnaroundHours: r.avgTurnaroundHours === null ? null : Number(r.avgTurnaroundHours) })), totals };
  }

  @Post('leads/:id/qa')
  @HttpCode(200)
  @RequirePermissions('qa.review')
  async qa(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(qaReviewSchema)) body: z.infer<typeof qaReviewSchema>) {
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.stage !== 'qa') throw new AppError('NOT_IN_QA', `This lead is at ${l.stage}, not QA`);
      if (l.submittedBy === me.id) throw new ForbiddenException('You cannot QA a lead you submitted');
      if (l.qaAssigneeId && l.qaAssigneeId !== me.id && !can(me, 'qa.assign')) throw new AppError('ASSIGNED_TO_OTHER', 'This lead is assigned to another QA reviewer', 403);
      if (l.stageStatus === 'on_hold') {
        // Escalations go to a QA manager who did not raise them; the escalation itself stays on record.
        if (!can(me, 'qa.assign')) throw new AppError('ESCALATED', 'This lead is escalated; a QA manager decides it', 403);
        const [esc] = await rows<{ reviewer_id: string }>(tx, sql`select reviewer_id from qa_reviews where lead_id = ${id} and decision = 'escalated' order by created_at desc limit 1`);
        if (esc?.reviewer_id === me.id) throw new AppError('OWN_ESCALATION', 'Someone other than the person who escalated this lead must resolve it', 403);
      }
      if (body.decision === 'approved' && body.checklist.some((c) => c.result === 'fail')) throw new AppError('CHECKLIST_FAILED', 'A lead with failed checklist items cannot be approved');
      if (body.decision !== 'approved' && !body.comment && !body.checklist.some((c) => c.result === 'fail')) throw new AppError('COMMENT_REQUIRED', 'Explain the decision or mark the failing items');
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      const workflow = camp.workflow as LeadStage[];
      const to: { stage: string; status: StageStatus; closeReason?: string } =
        body.decision === 'approved' ? { stage: nextStage(workflow, 'qa') ?? 'validation', status: 'pending' }
        : body.decision === 'rework' ? { stage: reworkStage(workflow), status: 'rework' }
        : body.decision === 'rejected' ? { stage: 'closed', status: 'failed', closeReason: 'qa_rejected' }
        : { stage: 'qa', status: 'on_hold' };
      await tx.insert(qaReviews).values({ id: uuidv7(), tenantId: me.tenantId, leadId: id, leadVersionNo: l.currentVersionNo, reviewerId: me.id, decision: body.decision, checklist: body.checklist, comment: body.comment ?? null });
      await tx.update(leads).set({ stage: to.stage, stageStatus: to.status, closeReason: to.closeReason ?? null, version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, id));
      await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: 'qa_decided', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to, payload: { decision: body.decision, comment: body.comment } });
      if (body.decision === 'rework') await notify(tx, me.tenantId, [l.submittedBy], { title: `Rework needed: ${l.code}`, body: body.comment ?? 'See the failed QA items', link: `/leads/${id}` });
      return to;
    });
  }

  /* ---------------- Final validation ---------------- */

  @Get('validation/queue')
  @RequirePermissions('validation.review')
  async validationQueue(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    return this.reviewQueue(me, 'validation', ['pending'], campaignId, null);
  }

  @Get('leads/:id/validation-checks')
  @RequirePermissions('validation.review')
  async checks(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    const l = await loadLead(this.db, me, id);
    const camp = (await this.db.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
    const settings = await tenantSettings(this.db, me.tenantId);
    return validationChecks(this.db, l, camp, settings.contactFatigueDays, this.screening, me.id, false);
  }

  @Post('leads/:id/validation')
  @HttpCode(200)
  @RequirePermissions('validation.review')
  async validate(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(validationSchema)) body: z.infer<typeof validationSchema>) {
    const settings = await tenantSettings(this.db, me.tenantId);
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.stage !== 'validation') throw new AppError('NOT_IN_VALIDATION', `This lead is at ${l.stage}, not validation`);
      const lastQa = (await tx.select().from(qaReviews).where(eq(qaReviews.leadId, id)).orderBy(desc(qaReviews.createdAt)).limit(1))[0];
      const qaReviewers = await rows<{ reviewer_id: string }>(tx, sql`select distinct reviewer_id from qa_reviews where lead_id = ${id}`);
      if (lastQa?.reviewerId === me.id || qaReviewers.some((r) => r.reviewer_id === me.id) || l.submittedBy === me.id) throw new ForbiddenException('Final validation must be done by someone other than the agent and anyone who reviewed the lead in QA');
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      const checks = await validationChecks(tx, l, camp, settings.contactFatigueDays, this.screening, me.id, true);
      const failed = checks.filter((c) => !c.passed);
      if (body.decision === 'approved' && failed.length) throw new AppError('CHECKS_FAILED', `Cannot approve: ${failed.map((f) => f.detail ? `${f.label} (${f.detail})` : f.label).join('; ')}`, 422, failed);
      const to: { stage: string; status: StageStatus; closeReason?: string } =
        body.decision === 'approved' ? { stage: 'delivery', status: 'pending' }
        : body.decision === 'send_back' ? { stage: 'qa', status: 'pending' }
        : { stage: 'closed', status: 'failed', closeReason: 'validation_rejected' };
      await tx.insert(validationResults).values({ id: uuidv7(), tenantId: me.tenantId, leadId: id, validatorId: me.id, decision: body.decision, checks: Object.fromEntries(checks.map((c) => [c.key, c.passed])), comment: body.comment ?? null });
      await tx.update(leads).set({ stage: to.stage, stageStatus: to.status, closeReason: to.closeReason ?? null, version: l.version + 1, updatedAt: new Date() }).where(eq(leads.id, id));
      await leadEvent(tx, { tenantId: me.tenantId, leadId: id, campaignId: l.campaignId, type: 'validated', actorId: me.id, from: { stage: l.stage, status: l.stageStatus }, to, payload: { decision: body.decision, failed: failed.map((f) => f.key) } });
      return { ...to, checks };
    });
  }

  private async reviewQueue(me: RequestUser, stage: 'qa' | 'validation', statuses: string[], campaignId: string | undefined, slaHours: number | null, extra = sql``) {
    const cond = campaignId ? sql` and l.campaign_id = ${campaignId}` : sql``;
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select l.id, l.code, l.stage_status, l.current_version_no, l.qualification_score, l.updated_at,
            (select max(occurred_at) from lead_events e where e.lead_id = l.id and e.to_stage = ${stage}) entered_at,
            ct.first_name, ct.last_name, ct.job_title, ct.country, a.name company, c.id campaign_id, c.code campaign_code, c.name campaign_name, s.full_name submitted_by,
            l.qa_assignee_id, qa.full_name qa_assignee,
            (select concat_ws(' · ', eu.full_name, q.comment) from qa_reviews q join users eu on eu.id = q.reviewer_id where q.lead_id = l.id and q.decision = 'escalated' order by q.created_at desc limit 1) escalation
          from leads l join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id join campaigns c on c.id = l.campaign_id left join users s on s.id = l.submitted_by left join users qa on qa.id = l.qa_assignee_id
          where ${leadScopeSql(me)} and l.stage = ${stage} and l.stage_status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})${cond}${extra}
          order by entered_at asc nulls first limit 500`,
    );
    const now = Date.now();
    return list.map((r) => {
      const entered = r.entered_at ? new Date(r.entered_at as string).getTime() : now;
      const ageHours = Math.round(((now - entered) / 3_600_000) * 10) / 10;
      return {
        id: r.id, code: r.code, stageStatus: r.stage_status, versionNo: r.current_version_no, qualificationScore: r.qualification_score === null ? null : num(r.qualification_score),
        name: [r.first_name, r.last_name].filter(Boolean).join(' '), jobTitle: r.job_title, company: r.company, country: r.country,
        campaignId: r.campaign_id, campaignCode: r.campaign_code, campaignName: r.campaign_name, submittedBy: r.submitted_by, enteredAt: r.entered_at, ageHours,
        qaAssigneeId: r.qa_assignee_id ?? null, qaAssignee: r.qa_assignee ?? null, escalation: r.stage_status === 'on_hold' ? r.escalation ?? null : null,
        slaBreached: slaHours !== null && ageHours > slaHours,
      };
    });
  }
}

@Module({ controllers: [WorkController] })
export class WorkModule {}

