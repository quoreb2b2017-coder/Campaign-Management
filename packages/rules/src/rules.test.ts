import { describe, expect, it } from 'vitest';
import {
  applyTransform,
  basicVerification,
  buildFileName,
  campaignMetrics,
  canMove,
  checkAllocationLimit,
  dispositionEffect,
  goLiveChecklist,
  nextStage,
  pacing,
  resolveCampaignTransition,
  selectDeliverable,
  splitAllocation,
  toCsv,
  unmappedMandatory,
  workflowForType,
  normalizeDomain,
} from './index';

describe('campaign lifecycle', () => {
  it('approves into scheduled when the start date is in the future', () => {
    expect(resolveCampaignTransition('approve', 'pending_approval', { startsOn: '2027-01-10', today: '2026-11-13' })).toEqual({ ok: true, to: 'scheduled' });
    expect(resolveCampaignTransition('approve', 'pending_approval', { startsOn: '2026-11-01', today: '2026-11-13' })).toEqual({ ok: true, to: 'approved' });
  });
  it('rejects transitions from the wrong state', () => {
    const r = resolveCampaignTransition('go_live', 'draft', { startsOn: '2026-11-01', today: '2026-11-13' });
    expect(r.ok).toBe(false);
  });
  it('requires a reason to pause', () => {
    expect(resolveCampaignTransition('pause', 'live', { startsOn: 'x', today: 'y' }).ok).toBe(false);
    expect(resolveCampaignTransition('pause', 'live', { startsOn: 'x', today: 'y', reason: 'client hold' }).to).toBe('paused');
  });
  it('blocks go-live until every checklist item passes', () => {
    const items = goLiveChecklist({
      hasLockedSpec: true,
      deliverySchema: { attached: true, unmappedMandatory: 2 },
      allocationCount: 1,
      approvedAssetCount: 0,
      needsAsset: false,
      endsOn: '2026-12-31',
      today: '2026-11-13',
    });
    expect(items.find((i) => i.key === 'schema')?.passed).toBe(false);
    expect(items.filter((i) => !i.passed)).toHaveLength(1);
  });
});

describe('lead workflow', () => {
  const tm = workflowForType('telemarketing');
  const cs = workflowForType('content_syndication');
  it('skips stages a campaign type does not use', () => {
    expect(nextStage(cs, 'verified')).toBe('engaged');
    expect(nextStage(tm, 'verified')).toBe('assigned');
  });
  it('only allows configured moves', () => {
    expect(canMove(tm, { stage: 'qa', status: 'pending' }, 'validation')).toBe(true);
    expect(canMove(tm, { stage: 'qa', status: 'pending' }, 'engaged')).toBe(true);
    expect(canMove(tm, { stage: 'sourced', status: 'pending' }, 'delivery')).toBe(false);
    expect(canMove(tm, { stage: 'closed', status: 'failed' }, 'sourced')).toBe(false);
  });
  it('sends a qualified call to QA with a frozen submission', () => {
    expect(dispositionEffect(tm, 'qualified')).toEqual({ stage: 'qa', status: 'pending', submit: true });
    expect(dispositionEffect(tm, 'do_not_contact').markDnc).toBe(true);
  });
});

describe('allocation', () => {
  it('splits equally and the parts add up', () => {
    const r = splitAllocation('equal', 1000, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    expect(Object.values(r.quantities).reduce((a, b) => a + b, 0)).toBe(1000);
  });
  it('rejects percentages that do not add to 100', () => {
    expect(splitAllocation('percentage', 100, [{ id: 'a', percentage: 50 }, { id: 'b', percentage: 40 }]).ok).toBe(false);
  });
  it('matches the brief example: 200 / 200 / 600', () => {
    const r = splitAllocation('quantity', 1000, [
      { id: 'db', quantity: 200 },
      { id: 'email', quantity: 200 },
      { id: 'tm', quantity: 600 },
    ]);
    expect(r).toEqual({ ok: true, quantities: { db: 200, email: 200, tm: 600 } });
  });
  it('blocks over-allocation unless an exception covers it', () => {
    expect(checkAllocationLimit({ target: 1000, alreadyAllocated: 900, requested: 200, approvedExtra: 0 })).toEqual({ ok: false, excess: 100, available: 100 });
    expect(checkAllocationLimit({ target: 1000, alreadyAllocated: 900, requested: 200, approvedExtra: 100 }).ok).toBe(true);
  });
});

describe('delivery gate', () => {
  const base = { stage: 'delivery' as const, stageStatus: 'pending' as const, contactIsDnc: false, alreadyDelivered: false, recentlyDeliveredToClient: false, missingMandatory: [] };
  it('never includes a lead that has not passed validation', () => {
    const r = selectDeliverable([{ ...base, id: '1', stage: 'qa' }], { campaignStatus: 'live', maxLeads: 10, capRemaining: null });
    expect(r.included).toEqual([]);
    expect(r.excluded[0].reason).toMatch(/validation/);
  });
  it('respects caps, DNC and duplicates', () => {
    const r = selectDeliverable(
      [
        { ...base, id: '1' },
        { ...base, id: '2', contactIsDnc: true },
        { ...base, id: '3', alreadyDelivered: true },
        { ...base, id: '4' },
        { ...base, id: '5' },
      ],
      { campaignStatus: 'live', maxLeads: 10, capRemaining: 2 },
    );
    expect(r.included).toEqual(['1', '4']);
    expect(r.excluded.map((e) => e.leadId)).toEqual(['2', '3', '5']);
  });
  it('blocks draft campaigns entirely', () => {
    expect(selectDeliverable([{ ...base, id: '1' }], { campaignStatus: 'draft', maxLeads: 10, capRemaining: null }).blocked).toBeTruthy();
  });
  it('flags unmapped mandatory columns', () => {
    expect(unmappedMandatory([{ clientColumn: 'Email', isMandatory: true, sourceFieldKey: null, staticValue: null }])).toEqual(['Email']);
  });
  it('applies transforms and escapes CSV', () => {
    expect(applyTransform('2026-11-13T10:00:00Z', { clientColumn: 'Opt-In Date', sourceFieldKey: 'd', transform: { dateFormat: 'MM/dd/yyyy' }, isMandatory: false })).toBe('11/13/2026');
    expect(applyTransform('US', { clientColumn: 'Country', sourceFieldKey: 'c', transform: { countryFormat: 'name' }, isMandatory: false })).toBe('United States');
    expect(toCsv(['A'], [['=cmd'], ['a,b']])).toBe("A\r\n'=cmd\r\n\"a,b\"\r\n");
    expect(toCsv(['Phone', 'Bad'], [['+1 512 555 1003', '+SUM(A1)']])).toBe("Phone,Bad\r\n+1 512 555 1003,'+SUM(A1)\r\n");
    expect(buildFileName('{client}_{campaign}_{date}', { client: 'Acme Inc', campaign: 'LM-2026-00001', batch: 'B1', date: new Date('2026-11-13T00:00:00Z') }, 'csv')).toBe('Acme_Inc_LM-2026-00001_20261113.csv');
  });
});

describe('metrics and verification', () => {
  it('computes the brief formulas', () => {
    const m = campaignMetrics({ targetQuantity: 1000, cpl: 45, generated: 600, approved: 500, delivered: 400, accepted: 380, rejected: 20 });
    expect(m).toMatchObject({ campaignValue: 45000, acceptedValue: 17100, remaining: 620, completionPct: 38, rejectionRatePct: 5 });
  });
  it('flags a campaign that is behind pace', () => {
    expect(pacing({ remaining: 500, today: '2026-11-16', endsOn: '2026-11-20', last7Days: 50 }).status).toBe('behind');
  });
  it('rejects free-mail when business email is required', () => {
    const r = basicVerification({ email: 'a@gmail.com', firstName: 'A', lastName: 'B', company: 'C', country: 'United States' }, { businessEmail: true, targetCountries: ['United States'] });
    expect(r.passed).toBe(false);
    expect(normalizeDomain('https://www.Example.com/about')).toBe('example.com');
  });
});
