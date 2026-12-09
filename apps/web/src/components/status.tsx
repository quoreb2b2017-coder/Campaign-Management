import { CAMPAIGN_STATUS_LABELS, CampaignStatus, LEAD_STAGE_LABELS, LeadStage } from '@leadsmatics/contracts';
import { Badge, Tone } from './ui/badge';
import { humanize } from '@/lib/format';

const CAMPAIGN_TONE: Record<CampaignStatus, Tone> = {
  draft: 'gray', pending_approval: 'amber', approved: 'blue', scheduled: 'blue', live: 'green', paused: 'violet',
  delivery_complete: 'brand', reconciled: 'green', archived: 'gray', cancelled: 'red',
};

export function CampaignStatusBadge({ status }: { status: string }) {
  return <Badge tone={CAMPAIGN_TONE[status as CampaignStatus] ?? 'gray'} dot>{CAMPAIGN_STATUS_LABELS[status as CampaignStatus] ?? humanize(status)}</Badge>;
}

const STAGE_TONE: Partial<Record<LeadStage, Tone>> = {
  sourced: 'gray', enriched: 'gray', verified: 'blue', assigned: 'blue', engaged: 'blue', qualified: 'brand', qa: 'amber', validation: 'amber', delivery: 'green', client_review: 'violet', closed: 'red',
};

export function LeadStageBadge({ stage, status }: { stage: string; status?: string }) {
  let tone = STAGE_TONE[stage as LeadStage] ?? 'gray';
  let label = LEAD_STAGE_LABELS[stage as LeadStage] ?? humanize(stage);
  if (stage === 'client_review' && status === 'passed') { tone = 'green'; label = 'Client accepted'; }
  if (stage === 'client_review' && status === 'failed') { tone = 'red'; label = 'Client rejected'; }
  if (status === 'rework') { tone = 'amber'; label = `${label} · rework`; }
  if (status === 'on_hold') label = `${label} · on hold`;
  return <Badge tone={tone}>{label}</Badge>;
}

export function PacingBadge({ status }: { status: string }) {
  const map: Record<string, [Tone, string]> = { on_track: ['green', 'On track'], at_risk: ['amber', 'At risk'], behind: ['red', 'Behind'], done: ['brand', 'Target met'] };
  const [tone, label] = map[status] ?? ['gray', humanize(status)];
  return <Badge tone={tone} dot>{label}</Badge>;
}

export function StatusBadge({ value }: { value: string | null | undefined }) {
  const v = value ?? '';
  const tone: Tone = /approved|active|released|accepted|completed|passed|live/.test(v) ? 'green' : /pending|processing|queued|partial|draft/.test(v) ? 'amber' : /rejected|failed|voided|inactive|cancelled/.test(v) ? 'red' : 'gray';
  return <Badge tone={tone}>{humanize(v)}</Badge>;
}

export function PriorityBadge({ value }: { value: string }) {
  const tone: Tone = value === 'critical' ? 'red' : value === 'high' ? 'amber' : value === 'low' ? 'gray' : 'blue';
  return <Badge tone={tone}>{humanize(value)}</Badge>;
}
