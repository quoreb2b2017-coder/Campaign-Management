import type { AllocationModel } from '@leadsmatics/contracts';

export interface AllocationTarget {
  id: string;
  percentage?: number;
  quantity?: number;
  /** Recent accepted-lead rate, used by performance-based allocation. */
  performance?: number;
}

export interface SplitResult {
  ok: boolean;
  error?: string;
  quantities: Record<string, number>;
}

/** Largest-remainder rounding so the parts always add up to the total. */
function apportion(total: number, weights: Array<{ id: string; w: number }>): Record<string, number> {
  const sum = weights.reduce((a, b) => a + b.w, 0);
  if (sum <= 0) return Object.fromEntries(weights.map((x) => [x.id, 0]));
  const raw = weights.map((x) => ({ id: x.id, exact: (total * x.w) / sum }));
  const out: Record<string, number> = {};
  let used = 0;
  for (const r of raw) {
    out[r.id] = Math.floor(r.exact);
    used += out[r.id];
  }
  const rest = raw
    .map((r) => ({ id: r.id, frac: r.exact - Math.floor(r.exact) }))
    .sort((a, b) => b.frac - a.frac || a.id.localeCompare(b.id));
  for (let i = 0; i < total - used; i++) out[rest[i % rest.length].id] += 1;
  return out;
}

export function splitAllocation(model: AllocationModel, total: number, targets: AllocationTarget[]): SplitResult {
  if (targets.length === 0) return { ok: false, error: 'Add at least one team or person', quantities: {} };
  if (total <= 0) return { ok: false, error: 'Total must be above zero', quantities: {} };
  switch (model) {
    case 'equal':
      return { ok: true, quantities: apportion(total, targets.map((t) => ({ id: t.id, w: 1 }))) };
    case 'percentage': {
      const pct = targets.reduce((a, t) => a + (t.percentage ?? 0), 0);
      if (Math.abs(pct - 100) > 0.01) return { ok: false, error: `Percentages add up to ${pct}%, not 100%`, quantities: {} };
      return { ok: true, quantities: apportion(total, targets.map((t) => ({ id: t.id, w: t.percentage ?? 0 }))) };
    }
    case 'performance': {
      const weights = targets.map((t) => ({ id: t.id, w: Math.max(t.performance ?? 0, 0.0001) }));
      return { ok: true, quantities: apportion(total, weights) };
    }
    case 'quantity':
    case 'manual':
    case 'rule': {
      const q = Object.fromEntries(targets.map((t) => [t.id, Math.max(0, Math.floor(t.quantity ?? 0))]));
      const sum = Object.values(q).reduce((a, b) => a + b, 0);
      if (sum !== total) return { ok: false, error: `Quantities add up to ${sum}, not ${total}`, quantities: q };
      return { ok: true, quantities: q };
    }
  }
}

export interface AllocationGuardInput {
  target: number;
  alreadyAllocated: number;
  requested: number;
  approvedExtra: number;
}

/** Total allocation must stay within target plus approved exceptions. */
export function checkAllocationLimit(i: AllocationGuardInput): { ok: boolean; excess: number; available: number } {
  const limit = i.target + i.approvedExtra;
  const available = Math.max(0, limit - i.alreadyAllocated);
  const excess = i.alreadyAllocated + i.requested - limit;
  return { ok: excess <= 0, excess: Math.max(0, excess), available };
}
