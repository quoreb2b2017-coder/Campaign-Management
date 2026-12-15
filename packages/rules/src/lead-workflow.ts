import type { Disposition, LeadStage, StageStatus } from '@leadsmatics/contracts';

/** Pipeline order of the working stages (closed is the exit, outside the order). */
export const PIPELINE: LeadStage[] = [
  'sourced',
  'enriched',
  'verified',
  'assigned',
  'engaged',
  'qualified',
  'qa',
  'validation',
  'delivery',
  'client_review',
];

const ALL = PIPELINE;

/**
 * Workflow template for a campaign type: which stages run. A catalogue type can define its own stage list
 * (`configured`); otherwise the built-in template for the historical type codes applies. Editable per campaign.
 */
export function workflowForType(type: string, configured?: readonly string[] | null): LeadStage[] {
  if (configured?.length) return normalizeWorkflow(configured.filter((s): s is LeadStage => (PIPELINE as string[]).includes(s)));
  switch (type) {
    case 'content_syndication':
    case 'email_marketing':
      return ['sourced', 'enriched', 'verified', 'engaged', 'qualified', 'qa', 'validation', 'delivery', 'client_review'];
    case 'mql':
      return ['sourced', 'verified', 'engaged', 'qualified', 'qa', 'delivery', 'client_review'];
    default:
      return [...ALL];
  }
}

/** Keeps the pipeline order and the stages that are always needed. */
export function normalizeWorkflow(stages: LeadStage[]): LeadStage[] {
  const required: LeadStage[] = ['sourced', 'qualified', 'delivery', 'client_review'];
  const set = new Set<LeadStage>([...stages, ...required]);
  return PIPELINE.filter((s) => set.has(s));
}

export function nextStage(workflow: LeadStage[], current: LeadStage): LeadStage | null {
  const wf = normalizeWorkflow(workflow);
  const idx = wf.indexOf(current);
  if (idx === -1) {
    // Current stage not in workflow: move to the first enabled stage after it in pipeline order.
    const pIdx = PIPELINE.indexOf(current);
    return wf.find((s) => PIPELINE.indexOf(s) > pIdx) ?? null;
  }
  return wf[idx + 1] ?? null;
}

/** The stage QA rework returns a lead to: the last working stage before qualified. */
export function reworkStage(workflow: LeadStage[]): LeadStage {
  const wf = normalizeWorkflow(workflow);
  return wf.includes('engaged') ? 'engaged' : 'qualified';
}

export interface LeadState {
  stage: LeadStage;
  status: StageStatus;
}

/** Every allowed manual move. Anything else is rejected by the API. */
export function canMove(workflow: LeadStage[], from: LeadState, to: LeadStage): boolean {
  if (from.stage === 'closed') return false;
  if (to === 'closed') return from.stage !== 'client_review' || from.status === 'pending';
  if (to === from.stage) return true;
  const next = nextStage(workflow, from.stage);
  if (to === next) return true;
  if (from.stage === 'qa' && to === reworkStage(workflow)) return true;
  if (from.stage === 'validation' && to === 'qa') return true;
  return false;
}

export interface DispositionEffect {
  stage: LeadStage;
  status: StageStatus;
  closeReason?: string;
  /** Freeze the submission as a new lead version and send it on. */
  submit?: boolean;
  markDnc?: boolean;
}

/** What a call disposition does to the lead. */
export function dispositionEffect(workflow: LeadStage[], d: Disposition): DispositionEffect {
  switch (d) {
    case 'no_answer':
    case 'busy':
    case 'voicemail':
      return { stage: 'engaged', status: 'in_progress' };
    case 'callback':
      return { stage: 'engaged', status: 'on_hold' };
    case 'interested':
      return { stage: 'engaged', status: 'in_progress' };
    case 'qualified': {
      const after = nextStage(workflow, 'qualified') ?? 'delivery';
      return { stage: after, status: 'pending', submit: true };
    }
    case 'not_interested':
      return { stage: 'closed', status: 'failed', closeReason: 'not_interested' };
    case 'disqualified':
      return { stage: 'closed', status: 'failed', closeReason: 'disqualified' };
    case 'invalid_number':
      return { stage: 'closed', status: 'failed', closeReason: 'invalid_number' };
    case 'do_not_contact':
      return { stage: 'closed', status: 'failed', closeReason: 'do_not_contact', markDnc: true };
  }
}

/** True when the contact's local time is inside the calling window. */
export function insideCallingWindow(now: Date, timeZone: string | null | undefined, start = '09:00', end = '18:00'): boolean {
  if (!timeZone) return true;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
    if (wd === 'Sat' || wd === 'Sun') return false;
    const t = `${hh === '24' ? '00' : hh}:${mm}`;
    return t >= start && t < end;
  } catch {
    return true;
  }
}
