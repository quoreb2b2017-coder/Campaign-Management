/** Transparent 100-point data-quality score. Suppression and DNC are eligibility gates, not deductions. */
import { DiceRules } from './config';
import { EmailStatus } from './email';
import { PhoneStatus } from './phone';

export interface ScoreLine {
  category: 'email' | 'phone' | 'contact' | 'company' | 'title' | 'location';
  weight: number;
  earned: number;
  reasons: string[];
}
export interface QualityScore {
  total: number;
  grade: 'Excellent' | 'Good' | 'Needs Improvement' | 'Poor';
  breakdown: ScoreLine[];
}

const EMAIL_FACTOR: Record<EmailStatus, [number, string]> = {
  PROVIDER_VERIFIED: [1, 'verified by a provider'],
  MX_AVAILABLE: [0.9, 'valid syntax, domain has a mail server (mailbox not verified)'],
  VALID_DOMAIN: [0.75, 'valid syntax, domain exists (no MX confirmation)'],
  VALID_SYNTAX: [0.6, 'valid syntax only (domain not checked)'],
  UNKNOWN_DELIVERABILITY: [0.6, 'valid syntax; domain lookup could not be completed'],
  FREE_PROVIDER: [0.4, 'free email provider'],
  ROLE_BASED: [0.3, 'role-based address'],
  RISKY: [0.3, 'risky: probable typo or no mail server'],
  DUPLICATE: [0.5, 'duplicate address'],
  DISPOSABLE: [0, 'disposable domain'],
  INVALID: [0, 'invalid'],
  MISSING: [0, 'missing'],
};
const PHONE_FACTOR: Record<PhoneStatus, [number, string]> = {
  VALID: [1, 'matches a numbering plan (line not verified as active)'],
  POSSIBLE: [0.5, 'possible length but no plan match'],
  UNKNOWN: [0.3, 'cannot be interpreted without a country'],
  INVALID: [0, 'invalid'],
  MISSING: [0, 'missing'],
};

export function gradeFor(total: number, g: DiceRules['scoring']['grades']): QualityScore['grade'] {
  return total >= g.excellent ? 'Excellent' : total >= g.good ? 'Good' : total >= g.needsImprovement ? 'Needs Improvement' : 'Poor';
}

/**
 * Scores the record's CURRENT values (raw + standardised + approved corrections/enrichment). Unapproved
 * enrichment candidates are not part of current values, so they never earn points.
 */
export function qualityScore(v: Record<string, string | null | undefined>, emailSt: EmailStatus, phoneSt: PhoneStatus, rules: DiceRules['scoring']): QualityScore {
  const w = rules.weights;
  const lines: ScoreLine[] = [];
  const [ef, er] = EMAIL_FACTOR[emailSt];
  lines.push({ category: 'email', weight: w.email, earned: round(w.email * ef), reasons: [`Email ${er}`] });
  const [pf, pr] = PHONE_FACTOR[phoneSt];
  const directOrMobile = !!(v.direct_phone || v.mobile_phone);
  const phoneFactor = directOrMobile ? pf : pf * 0.5;
  lines.push({ category: 'phone', weight: w.phone, earned: round(w.phone * phoneFactor), reasons: [`Phone ${pr}`, ...(directOrMobile || phoneSt === 'MISSING' ? [] : ['only a company switchboard number (half credit)'])] });

  const contactParts: Array<[string, boolean]> = [['first name', !!v.first_name], ['last name', !!v.last_name], ['LinkedIn profile', !!v.linkedin_url]];
  const contactEarned = (v.first_name ? 0.4 : 0) + (v.last_name ? 0.4 : 0) + (v.linkedin_url ? 0.2 : 0);
  lines.push({ category: 'contact', weight: w.contact, earned: round(w.contact * contactEarned), reasons: contactParts.map(([n, ok]) => `${ok ? 'has' : 'missing'} ${n}`) });

  const companyEarned = (v.company_name ? 0.4 : 0) + (v.company_domain ? 0.3 : 0) + (v.industry ? 0.1 : 0) + (v.employee_size ? 0.1 : 0) + (v.revenue_range ? 0.1 : 0);
  lines.push({
    category: 'company', weight: w.company, earned: round(w.company * companyEarned),
    reasons: [['company name', v.company_name], ['company domain', v.company_domain], ['industry', v.industry], ['employee size', v.employee_size], ['revenue', v.revenue_range]].map(([n, x]) => `${x ? 'has' : 'missing'} ${n}`),
  });

  const titleEarned = (v.job_title ? 0.6 : 0) + (v.seniority ? 0.2 : 0) + (v.department || v.job_function ? 0.2 : 0);
  lines.push({ category: 'title', weight: w.title, earned: round(w.title * titleEarned), reasons: [['job title', v.job_title], ['seniority', v.seniority], ['department/function', v.department || v.job_function]].map(([n, x]) => `${x ? 'has' : 'missing'} ${n}`) });

  const locEarned = (v.country_code ? 0.5 : v.country ? 0.25 : 0) + (v.state ? 0.2 : 0) + (v.city ? 0.2 : 0) + (v.postal_code ? 0.1 : 0);
  lines.push({ category: 'location', weight: w.location, earned: round(w.location * locEarned), reasons: [v.country_code ? 'recognised country' : v.country ? 'unrecognised country' : 'missing country', ...[['state', v.state], ['city', v.city], ['postal code', v.postal_code]].map(([n, x]) => `${x ? 'has' : 'missing'} ${n}`)] });

  const totalWeight = Object.values(w).reduce((a, b) => a + b, 0) || 100;
  const total = Math.round((lines.reduce((a, l) => a + l.earned, 0) / totalWeight) * 100);
  return { total, grade: gradeFor(total, rules.grades), breakdown: lines };
}

function round(n: number) {
  return Math.round(n * 10) / 10;
}

/** Share of fields in `targets` that have a value (enrichment completeness indicator). */
export function completeness(v: Record<string, unknown>, targets: string[]): number {
  if (!targets.length) return 1;
  return targets.filter((t) => v[t] !== null && v[t] !== undefined && String(v[t]).trim() !== '').length / targets.length;
}

/** How much of the record is backed by an actual check rather than format alone (0–1). */
export function verificationConfidence(emailSt: EmailStatus, phoneSt: PhoneStatus, domainChecked: boolean): number {
  const e = emailSt === 'PROVIDER_VERIFIED' ? 1 : emailSt === 'MX_AVAILABLE' ? 0.7 : emailSt === 'VALID_DOMAIN' ? 0.5 : ['VALID_SYNTAX', 'UNKNOWN_DELIVERABILITY', 'FREE_PROVIDER'].includes(emailSt) ? 0.3 : 0;
  const p = phoneSt === 'VALID' ? 0.6 : phoneSt === 'POSSIBLE' ? 0.3 : 0;
  return Math.round(((e * 0.6 + p * 0.3 + (domainChecked ? 0.1 : 0)) / 1) * 100) / 100;
}
