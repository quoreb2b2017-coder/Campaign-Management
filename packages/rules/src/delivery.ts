import type { CampaignStatus, LeadStage, MappingInput, StageStatus } from '@leadsmatics/contracts';

export interface EligibilityLead {
  id: string;
  stage: LeadStage;
  stageStatus: StageStatus;
  contactIsDnc: boolean;
  alreadyDelivered: boolean;
  /** Delivered to the same client within the fatigue window. */
  recentlyDeliveredToClient: boolean;
  missingMandatory: string[];
}

export interface EligibilityContext {
  campaignStatus: CampaignStatus;
  maxLeads: number;
  /** Remaining capacity under daily/weekly/monthly caps; null = no cap. */
  capRemaining: number | null;
}

export interface Exclusion {
  leadId: string;
  reason: string;
}

export interface EligibilityResult {
  included: string[];
  excluded: Exclusion[];
  blocked?: string;
}

const DELIVERABLE_CAMPAIGN: CampaignStatus[] = ['live', 'paused', 'delivery_complete'];

/** The single delivery gate: decides which leads may go into a batch, and why the others may not. */
export function selectDeliverable(leads: EligibilityLead[], ctx: EligibilityContext): EligibilityResult {
  if (!DELIVERABLE_CAMPAIGN.includes(ctx.campaignStatus)) {
    return { included: [], excluded: [], blocked: `Campaign is ${ctx.campaignStatus.replace(/_/g, ' ')}; deliveries need a live, paused or completing campaign` };
  }
  const limit = Math.min(ctx.maxLeads, ctx.capRemaining ?? Number.POSITIVE_INFINITY);
  const included: string[] = [];
  const excluded: Exclusion[] = [];
  for (const l of leads) {
    let reason: string | null = null;
    if (l.stage !== 'delivery' || l.stageStatus !== 'pending') reason = 'Not ready for delivery (validation not passed)';
    else if (l.alreadyDelivered) reason = 'Already delivered';
    else if (l.contactIsDnc) reason = 'Contact is on the do-not-contact list';
    else if (l.recentlyDeliveredToClient) reason = 'Delivered to this client recently (contact fatigue rule)';
    else if (l.missingMandatory.length) reason = `Missing mandatory fields: ${l.missingMandatory.join(', ')}`;
    else if (included.length >= limit) reason = ctx.capRemaining !== null && ctx.capRemaining < ctx.maxLeads ? 'Delivery cap reached' : 'Over requested batch size';
    if (reason) excluded.push({ leadId: l.id, reason });
    else included.push(l.id);
  }
  return { included, excluded };
}

/** Columns marked mandatory but with no source field and no static value. */
export function unmappedMandatory(mappings: Array<Pick<MappingInput, 'isMandatory' | 'sourceFieldKey' | 'staticValue' | 'clientColumn'>>): string[] {
  return mappings.filter((m) => m.isMandatory && !m.sourceFieldKey && !(m.staticValue ?? '').length).map((m) => m.clientColumn);
}

/** Mandatory mapped source fields that are empty on a lead. */
export function missingMandatoryValues(mappings: MappingInput[], record: Record<string, unknown>): string[] {
  return mappings
    .filter((m) => m.isMandatory && m.sourceFieldKey)
    .filter((m) => {
      const v = record[m.sourceFieldKey as string];
      return v === undefined || v === null || String(v).trim() === '';
    })
    .map((m) => m.clientColumn);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDate(value: unknown, pattern = 'yyyy-MM-dd'): string {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return pattern
    .replace('yyyy', String(d.getUTCFullYear()))
    .replace('MM', pad(d.getUTCMonth() + 1))
    .replace('dd', pad(d.getUTCDate()))
    .replace('HH', pad(d.getUTCHours()))
    .replace('mm', pad(d.getUTCMinutes()));
}

const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States', GB: 'United Kingdom', UK: 'United Kingdom', CA: 'Canada', IN: 'India', AU: 'Australia',
  DE: 'Germany', FR: 'France', NL: 'Netherlands', SG: 'Singapore', AE: 'United Arab Emirates', IE: 'Ireland',
  ES: 'Spain', IT: 'Italy', SE: 'Sweden', JP: 'Japan', BR: 'Brazil', MX: 'Mexico', ZA: 'South Africa', NZ: 'New Zealand',
};

export function applyTransform(value: unknown, m: MappingInput): string {
  if (!m.sourceFieldKey) return m.staticValue ?? '';
  let v = value === null || value === undefined ? '' : String(value);
  if (!v && m.staticValue) v = m.staticValue;
  const t = m.transform;
  if (!t) return v;
  if (t.dateFormat) v = formatDate(v, t.dateFormat);
  if (t.countryFormat === 'name' && v.length === 2) v = COUNTRY_NAMES[v.toUpperCase()] ?? v;
  if (t.countryFormat === 'iso2' && v.length > 2) {
    const hit = Object.entries(COUNTRY_NAMES).find(([, name]) => name.toLowerCase() === v.toLowerCase());
    if (hit) v = hit[0];
  }
  if (t.phoneFormat === 'digits') v = v.replace(/\D/g, '');
  if (t.phoneFormat === 'e164') {
    const digits = v.replace(/\D/g, '');
    v = digits ? `+${digits}` : '';
  }
  if (t.case === 'upper') v = v.toUpperCase();
  if (t.case === 'lower') v = v.toLowerCase();
  if (t.case === 'title') v = v.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return v;
}

export function buildDeliveryRows(mappings: MappingInput[], records: Array<Record<string, unknown>>): { header: string[]; rows: string[][] } {
  const header = mappings.map((m) => m.clientColumn);
  const rows = records.map((r) => mappings.map((m) => applyTransform(m.sourceFieldKey ? r[m.sourceFieldKey] : undefined, m)));
  return { header, rows };
}

/**
 * True when a cell could be read as a spreadsheet formula. Phone numbers and signed numbers
 * (+1 512 555 1003, -42.5) are data, not formulas, and pass through unchanged.
 */
export function isFormulaLike(s: string): boolean {
  if (/^[=@\t\r]/.test(s)) return true;
  if (/^[+-]/.test(s)) return !/^[+-][\d\s().-]*$/.test(s);
  return false;
}

export function toCsv(header: string[], rows: string[][]): string {
  const esc = (s: string) => {
    // Neutralise spreadsheet formula injection, then quote.
    const safe = isFormulaLike(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

export function buildFileName(pattern: string, vars: { client: string; campaign: string; batch: string; date: Date }, ext: string): string {
  const slug = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '');
  const name = pattern
    .replace('{client}', slug(vars.client))
    .replace('{campaign}', slug(vars.campaign))
    .replace('{batch}', slug(vars.batch))
    .replace('{date}', formatDate(vars.date, 'yyyyMMdd'));
  return `${name}.${ext}`;
}
