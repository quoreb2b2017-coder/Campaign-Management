import type { CampaignStatus, PermissionKey } from '@leadsmatics/contracts';

export type CampaignAction =
  | 'submit'
  | 'approve'
  | 'reject'
  | 'go_live'
  | 'pause'
  | 'resume'
  | 'complete'
  | 'reconcile'
  | 'archive'
  | 'cancel';

interface ActionDef {
  from: CampaignStatus[];
  /** Resolved target status; approve depends on the start date. */
  to: (ctx: { startsOn: string; today: string }) => CampaignStatus;
  permission: PermissionKey;
  reasonRequired?: boolean;
  label: string;
}

export const CAMPAIGN_ACTIONS: Record<CampaignAction, ActionDef> = {
  submit: { from: ['draft'], to: () => 'pending_approval', permission: 'campaigns.edit', label: 'Submit for approval' },
  approve: {
    from: ['pending_approval'],
    to: ({ startsOn, today }) => (startsOn > today ? 'scheduled' : 'approved'),
    permission: 'campaigns.approve',
    label: 'Approve',
  },
  reject: { from: ['pending_approval'], to: () => 'draft', permission: 'campaigns.approve', reasonRequired: true, label: 'Return to draft' },
  go_live: { from: ['approved', 'scheduled'], to: () => 'live', permission: 'campaigns.golive', label: 'Go live' },
  pause: { from: ['live'], to: () => 'paused', permission: 'campaigns.pause', reasonRequired: true, label: 'Pause' },
  resume: { from: ['paused'], to: () => 'live', permission: 'campaigns.pause', label: 'Resume' },
  complete: { from: ['live', 'paused'], to: () => 'delivery_complete', permission: 'campaigns.golive', label: 'Mark delivery complete' },
  reconcile: { from: ['delivery_complete'], to: () => 'reconciled', permission: 'finance.manage', label: 'Reconcile' },
  archive: { from: ['reconciled', 'cancelled'], to: () => 'archived', permission: 'campaigns.approve', label: 'Archive' },
  cancel: {
    from: ['draft', 'pending_approval', 'approved', 'scheduled', 'paused'],
    to: () => 'cancelled',
    permission: 'campaigns.approve',
    reasonRequired: true,
    label: 'Cancel campaign',
  },
};

export interface TransitionResult {
  ok: boolean;
  to?: CampaignStatus;
  error?: string;
}

export function resolveCampaignTransition(
  action: CampaignAction,
  current: CampaignStatus,
  ctx: { startsOn: string; today: string; reason?: string },
): TransitionResult {
  const def = CAMPAIGN_ACTIONS[action];
  if (!def) return { ok: false, error: `Unknown action ${action}` };
  if (!def.from.includes(current)) {
    return { ok: false, error: `Cannot ${def.label.toLowerCase()} a campaign that is ${current.replace(/_/g, ' ')}` };
  }
  if (def.reasonRequired && !ctx.reason?.trim()) return { ok: false, error: 'A reason is required for this action' };
  return { ok: true, to: def.to(ctx) };
}

/** Actions available from a status, for showing buttons. */
export function availableCampaignActions(current: CampaignStatus): CampaignAction[] {
  return (Object.keys(CAMPAIGN_ACTIONS) as CampaignAction[]).filter((a) => CAMPAIGN_ACTIONS[a].from.includes(current));
}

export interface GoLiveInput {
  hasLockedSpec: boolean;
  deliverySchema: { attached: boolean; unmappedMandatory: number };
  allocationCount: number;
  approvedAssetCount: number;
  needsAsset: boolean;
  endsOn: string;
  today: string;
}

export interface CheckItem {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

/** The go-live checklist that blocks Live until every item passes. */
export function goLiveChecklist(i: GoLiveInput): CheckItem[] {
  return [
    { key: 'spec', label: 'Campaign specification saved', passed: i.hasLockedSpec },
    {
      key: 'schema',
      label: 'Delivery format attached with every mandatory column mapped',
      passed: i.deliverySchema.attached && i.deliverySchema.unmappedMandatory === 0,
      detail: !i.deliverySchema.attached
        ? 'No delivery format attached'
        : i.deliverySchema.unmappedMandatory > 0
          ? `${i.deliverySchema.unmappedMandatory} mandatory column(s) unmapped`
          : undefined,
    },
    { key: 'allocation', label: 'Work allocated to at least one team or person', passed: i.allocationCount > 0 },
    {
      key: 'assets',
      label: 'At least one approved asset (content campaigns)',
      passed: !i.needsAsset || i.approvedAssetCount > 0,
    },
    { key: 'dates', label: 'End date is today or later', passed: i.endsOn >= i.today },
  ];
}
