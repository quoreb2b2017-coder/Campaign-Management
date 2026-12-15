/** Enrichment candidate evaluation: validation of returned values, confidence and source-priority resolution. */
import { rootDomain, standardizeEmployeeSize, standardizeLinkedIn, standardizeRevenue, standardizeWebsite } from './company';
import { standardizeCountry } from './geo';
import { looksLikeFormula } from './standardize';
import { cleanText } from './text';

export const ENRICHMENT_STATUSES = ['NOT_REQUIRED', 'PENDING', 'IN_PROGRESS', 'ENRICHED', 'PARTIALLY_ENRICHED', 'NEEDS_REVIEW', 'FAILED', 'PROVIDER_UNAVAILABLE', 'NO_MATCH_FOUND'] as const;
export type EnrichmentStatus = (typeof ENRICHMENT_STATUSES)[number];

/** Fields enrichment may fill. Contact identifiers (email, phones) are never produced by enrichment. */
export const ENRICHABLE_FIELDS = [
  'first_name', 'last_name', 'job_title', 'seniority', 'department', 'job_function', 'linkedin_url',
  'company_name', 'company_website', 'company_domain', 'industry', 'sub_industry', 'employee_size', 'revenue_range', 'company_linkedin_url',
  'company_description', 'company_phone', 'company_address', 'city', 'state', 'postal_code', 'country', 'timezone',
] as const;
export type EnrichableField = (typeof ENRICHABLE_FIELDS)[number];
export const NEVER_ENRICHED = ['business_email', 'direct_phone', 'mobile_phone', 'alternate_phone'];

export interface Candidate {
  field: string;
  value: string;
  provider: string;
  confidence: number;
  retrievedAt: Date;
  sourceRef?: string | null;
}

/** Validates and normalises a value returned by a provider; null means the value is rejected. */
export function validateCandidate(field: string, value: unknown): { ok: boolean; value: string | null; reason?: string } {
  if (NEVER_ENRICHED.includes(field)) return { ok: false, value: null, reason: 'contact identifiers are never enriched' };
  const v = cleanText(value);
  if (!v) return { ok: false, value: null, reason: 'empty' };
  if (v.length > 500) return { ok: false, value: null, reason: 'too long' };
  if (looksLikeFormula(v)) return { ok: false, value: null, reason: 'looks like a spreadsheet formula' };
  if (/[<>]|javascript:|data:text/i.test(v)) return { ok: false, value: null, reason: 'contains markup or a script URL' };
  switch (field) {
    case 'company_website': {
      const w = standardizeWebsite(v);
      return w ? { ok: true, value: w } : { ok: false, value: null, reason: 'not a URL' };
    }
    case 'company_domain': {
      const d = rootDomain(v);
      return d ? { ok: true, value: d } : { ok: false, value: null, reason: 'not a domain' };
    }
    case 'linkedin_url':
    case 'company_linkedin_url': {
      const li = standardizeLinkedIn(v);
      const want = field === 'linkedin_url' ? 'person' : 'company';
      return li.url && li.kind === want ? { ok: true, value: li.url } : { ok: false, value: null, reason: `not a LinkedIn ${want} URL` };
    }
    case 'country': {
      const c = standardizeCountry(v);
      return c.recognized ? { ok: true, value: c.name } : { ok: false, value: null, reason: 'unknown country' };
    }
    case 'employee_size': {
      const r = standardizeEmployeeSize(v);
      return { ok: true, value: r.value };
    }
    case 'revenue_range': {
      const r = standardizeRevenue(v);
      return { ok: true, value: r.value };
    }
    default:
      return { ok: true, value: v };
  }
}

/**
 * Confidence of a candidate: the provider's own confidence, reduced for stale data and for values that
 * conflict with an existing value. Range 0–1.
 */
export function candidateConfidence(base: number, opts: { ageDays: number; conflictsWithExisting: boolean; matchedOn: 'email' | 'domain' | 'name_company' | 'manual' | 'file_key' }): number {
  let c = Math.max(0, Math.min(1, base));
  const keyFactor = { manual: 1, email: 1, file_key: 0.95, domain: 0.9, name_company: 0.75 }[opts.matchedOn];
  c *= keyFactor;
  if (opts.ageDays > 365) c *= 0.7;
  else if (opts.ageDays > 180) c *= 0.85;
  if (opts.conflictsWithExisting) c *= 0.9;
  return Math.round(c * 1000) / 1000;
}

/** Orders candidates for one field: higher source priority first, then confidence, then recency. */
export function rankCandidates(cands: Candidate[], priority: string[]): Candidate[] {
  const pr = (p: string) => {
    const i = priority.indexOf(p);
    return i === -1 ? priority.length : i;
  };
  return [...cands].sort((a, b) => pr(a.provider) - pr(b.provider) || b.confidence - a.confidence || b.retrievedAt.getTime() - a.retrievedAt.getTime());
}

export type Proposal = 'fill_empty' | 'conflict' | 'same_as_existing';
export function classifyCandidate(existing: string | null | undefined, candidate: string): Proposal {
  if (!existing) return 'fill_empty';
  return existing.trim().toLowerCase() === candidate.trim().toLowerCase() ? 'same_as_existing' : 'conflict';
}
