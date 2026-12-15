import { describe, expect, it } from 'vitest';
import { workflowForType } from './index';

describe('workflow templates from the campaign-type catalogue', () => {
  it('keeps the historical templates for known codes', () => {
    expect(workflowForType('mql')).toEqual(['sourced', 'verified', 'engaged', 'qualified', 'qa', 'delivery', 'client_review']);
    expect(workflowForType('telemarketing')).toContain('assigned');
  });
  it('uses the full pipeline for new catalogue codes without a configured workflow', () => {
    expect(workflowForType('pql')).toHaveLength(10);
  });
  it('uses a configured stage list, ignoring unknown stages and keeping the required ones', () => {
    const wf = workflowForType('pql', ['verified', 'qa', 'bogus']);
    expect(wf).toEqual(['sourced', 'verified', 'qualified', 'qa', 'delivery', 'client_review']);
  });
});
