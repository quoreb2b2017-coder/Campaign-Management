import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { callAttemptSchema, LeadStage, qaReviewSchema, StageStatus, validationSchema } from '@leadsmatics/contracts';
import { accounts, callAttempts, campaignQuestions, campaigns, campaignSpecVersions, contacts, Database, deliverySchemaVersions, fieldMappings, leads, leadVersions, qaReviews, specAcknowledgments, suppressions, validationResults } from '@leadsmatics/db';
import { dispositionEffect, insideCallingWindow, missingMandatoryValues, nextStage, reworkStage } from '@leadsmatics/rules';
import { and, desc, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { CurrentUser, RequestUser, RequirePermissions } from '../common/auth';
import { DB, Executor, num, rows } from '../common/db';
import { AppError, notFound, ZodPipe } from '../common/http';
import { deliveryRecords, flattenLead } from '../common/lead-record';
import { leadScopeSql } from '../common/scope';
import { audit, leadEvent, notify } from '../common/services';
import { tenantSettings } from './auth';
import { hashEmail, loadLead } from './leads';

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

async function validationChecks(ex: Executor, l: Lead, camp: Campaign, fatigueDays: number) {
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
  checks.push({ key: 'dnc', label: 'Contact is not do-not-contact', passed: !c.isDnc });

  const [sup] = await rows<{ n: number }>(ex, sql`select count(*)::int n from suppressions s where s.tenant_id = ${l.tenantId} and (s.client_id is null or s.client_id = ${camp.clientId}) and ((s.kind = 'email' and s.value = ${c.email ? hashEmail(c.email) : ''}) or (s.kind = 'domain' and s.value = ${c.email?.split('@')[1] ?? ''}))`);
  checks.push({ key: 'suppression', label: 'Not on a suppression list', passed: num(sup.n) === 0 });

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
  constructor(@Inject(DB) private db: Database) {}

  /* ---------------- Calling workspace ---------------- */

  @Get('calling/queue')
  @RequirePermissions('leads.work')
  async queue(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    const settings = await tenantSettings(this.db, me.tenantId);
    const cond = campaignId ? sql` and l.campaign_id = ${campaignId}` : sql``;
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select l.id, l.code, l.stage, l.stage_status, l.attempts, l.last_disposition, l.next_follow_up_at, l.updated_at,
            ct.first_name, ct.last_name, ct.job_title, ct.country, ct.timezone, a.name company, c.id campaign_id, c.code campaign_code, c.name campaign_name, c.priority
          from leads l join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id join campaigns c on c.id = l.campaign_id
          where l.assigned_user_id = ${me.id} and l.stage in ('assigned','engaged') and l.stage_status in ('pending','in_progress','on_hold','rework') and c.status = 'live'${cond}
          order by (l.stage_status = 'rework') desc, (l.next_follow_up_at is not null and l.next_follow_up_at <= now()) desc,
            case c.priority when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, l.attempts asc, l.created_at asc
          limit 300`,
    );
    const now = new Date();
    return list.map((r) => ({
      id: r.id, code: r.code, stage: r.stage, stageStatus: r.stage_status, attempts: r.attempts, lastDisposition: r.last_disposition, nextFollowUpAt: r.next_follow_up_at,
      name: [r.first_name, r.last_name].filter(Boolean).join(' '), jobTitle: r.job_title, company: r.company, country: r.country, timezone: r.timezone,
      campaignId: r.campaign_id, campaignCode: r.campaign_code, campaignName: r.campaign_name, priority: r.priority,
      callbackDue: !!r.next_follow_up_at && new Date(r.next_follow_up_at as string) <= now,
      insideCallingWindow: insideCallingWindow(now, r.timezone as string | null, settings.callingWindowStart, settings.callingWindowEnd),
    }));
  }

  @Post('leads/:id/calls')
  @RequirePermissions('leads.work')
  async logCall(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(callAttemptSchema)) body: CallInput) {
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

  @Get('qa/queue')
  @RequirePermissions('qa.review')
  async qaQueue(@CurrentUser() me: RequestUser, @Query('campaignId') campaignId?: string) {
    const settings = await tenantSettings(this.db, me.tenantId);
    return this.reviewQueue(me, 'qa', ['pending', 'on_hold'], campaignId, settings.qaSlaHours);
  }

  @Post('leads/:id/qa')
  @HttpCode(200)
  @RequirePermissions('qa.review')
  async qa(@CurrentUser() me: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(qaReviewSchema)) body: z.infer<typeof qaReviewSchema>) {
    return this.db.transaction(async (tx) => {
      const l = await loadLead(tx, me, id, true);
      if (l.stage !== 'qa') throw new AppError('NOT_IN_QA', `This lead is at ${l.stage}, not QA`);
      if (l.submittedBy === me.id) throw new ForbiddenException('You cannot QA a lead you submitted');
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
    return validationChecks(this.db, l, camp, settings.contactFatigueDays);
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
      if (lastQa?.reviewerId === me.id || l.submittedBy === me.id) throw new ForbiddenException('Final validation must be done by someone other than the agent and the QA reviewer');
      const camp = (await tx.select().from(campaigns).where(eq(campaigns.id, l.campaignId)))[0];
      const checks = await validationChecks(tx, l, camp, settings.contactFatigueDays);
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

  private async reviewQueue(me: RequestUser, stage: 'qa' | 'validation', statuses: string[], campaignId: string | undefined, slaHours: number | null) {
    const cond = campaignId ? sql` and l.campaign_id = ${campaignId}` : sql``;
    const list = await rows<Record<string, unknown>>(
      this.db,
      sql`select l.id, l.code, l.stage_status, l.current_version_no, l.qualification_score, l.updated_at,
            (select max(occurred_at) from lead_events e where e.lead_id = l.id and e.to_stage = ${stage}) entered_at,
            ct.first_name, ct.last_name, ct.job_title, ct.country, a.name company, c.id campaign_id, c.code campaign_code, c.name campaign_name, s.full_name submitted_by
          from leads l join contacts ct on ct.id = l.contact_id left join accounts a on a.id = l.account_id join campaigns c on c.id = l.campaign_id left join users s on s.id = l.submitted_by
          where ${leadScopeSql(me)} and l.stage = ${stage} and l.stage_status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})${cond}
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
        slaBreached: slaHours !== null && ageHours > slaHours,
      };
    });
  }
}

@Module({ controllers: [WorkController] })
export class WorkModule {}

