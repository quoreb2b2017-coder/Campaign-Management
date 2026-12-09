export interface CampaignCounts {
  targetQuantity: number;
  cpl: number;
  generated: number;
  approved: number;
  delivered: number;
  accepted: number;
  rejected: number;
}

export interface CampaignMetrics {
  campaignValue: number;
  deliveredValue: number;
  acceptedValue: number;
  remaining: number;
  completionPct: number;
  rejectionRatePct: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Brief formulas: Remaining = Target - Accepted; Value = Target x CPL; Delivered value = Accepted x CPL. */
export function campaignMetrics(c: CampaignCounts): CampaignMetrics {
  const remaining = Math.max(0, c.targetQuantity - c.accepted);
  const completionPct = c.targetQuantity > 0 ? Math.min(100, (c.accepted / c.targetQuantity) * 100) : 0;
  const decided = c.accepted + c.rejected;
  return {
    campaignValue: round2(c.targetQuantity * c.cpl),
    deliveredValue: round2(c.delivered * c.cpl),
    acceptedValue: round2(c.accepted * c.cpl),
    remaining,
    completionPct: round2(completionPct),
    rejectionRatePct: decided > 0 ? round2((c.rejected / decided) * 100) : 0,
  };
}

/** Weekdays from `from` (inclusive) to `to` (inclusive). */
export function businessDaysBetween(from: string, to: string, includeWeekends = false): number {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  if (b < a) return 0;
  let n = 0;
  for (let d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (includeWeekends || (wd !== 0 && wd !== 6)) n++;
  }
  return n;
}

export interface PacingInput {
  remaining: number;
  today: string;
  endsOn: string;
  /** Leads accepted or approved in each of the last 7 days. */
  last7Days: number;
  weekendDelivery?: boolean;
}

export interface Pacing {
  requiredPerDay: number;
  runRatePerDay: number;
  daysLeft: number;
  status: 'on_track' | 'at_risk' | 'behind' | 'done';
  projectedDaysToFinish: number | null;
}

export function pacing(p: PacingInput): Pacing {
  const daysLeft = businessDaysBetween(p.today, p.endsOn, p.weekendDelivery);
  const runRatePerDay = round2(p.last7Days / (p.weekendDelivery ? 7 : 5));
  if (p.remaining <= 0) return { requiredPerDay: 0, runRatePerDay, daysLeft, status: 'done', projectedDaysToFinish: 0 };
  const requiredPerDay = daysLeft > 0 ? round2(p.remaining / daysLeft) : p.remaining;
  const projectedDaysToFinish = runRatePerDay > 0 ? Math.ceil(p.remaining / runRatePerDay) : null;
  let status: Pacing['status'] = 'on_track';
  if (daysLeft === 0 || runRatePerDay < requiredPerDay * 0.7) status = 'behind';
  else if (runRatePerDay < requiredPerDay) status = 'at_risk';
  return { requiredPerDay, runRatePerDay, daysLeft, status, projectedDaysToFinish };
}

/** Health score 0-100 from pacing, QA pass rate and client rejection rate. */
export function healthScore(i: { pacing: Pacing['status']; qaPassRatePct: number | null; rejectionRatePct: number }): number {
  const pace = { on_track: 100, done: 100, at_risk: 60, behind: 25 }[i.pacing];
  const qa = i.qaPassRatePct ?? 100;
  const rej = Math.max(0, 100 - i.rejectionRatePct * 4);
  return Math.round(pace * 0.5 + qa * 0.25 + rej * 0.25);
}
