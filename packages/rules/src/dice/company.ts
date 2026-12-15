/** Company, domain, URL and firmographic standardisation. */
import { cleanText, isPlaceholder } from './text';

/** Second-level public suffixes common in B2B data. Domains under these keep three labels as the root. */
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in',
  'gov.in', 'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz', 'com.sg', 'com.my', 'com.hk', 'com.cn', 'com.tw', 'co.jp',
  'ne.jp', 'or.jp', 'co.kr', 'com.br', 'com.mx', 'com.ar', 'co.za', 'com.tr', 'com.sa', 'com.eg', 'co.il', 'com.ph', 'co.id', 'com.vn',
  'com.pk', 'com.ng', 'co.ke', 'com.co', 'com.pe', 'com.es', 'co.th', 'ae.org', 'com.pl',
]);

/** Root (registrable) domain from a URL, host or email domain. Null when not a domain. */
export function rootDomain(input: unknown): string | null {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return null;
  let d = s.toLowerCase();
  if (d.includes('@')) d = d.split('@').pop()!;
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^www\d?\./, '').split(/[/?#:]/)[0].replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) || d.includes('..')) return null;
  const parts = d.split('.');
  if (parts.length <= 2) return d;
  const last2 = parts.slice(-2).join('.');
  return MULTI_PART_SUFFIXES.has(last2) ? parts.slice(-3).join('.') : last2;
}

/** Canonical https URL for a company website (scheme + host, no path), or null. */
export function standardizeWebsite(input: unknown): string | null {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return null;
  const host = s.toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  return `https://${host.replace(/^www\d?\./, 'www.')}`;
}

export interface LinkedInResult {
  url: string | null;
  kind: 'person' | 'company' | null;
  handle: string | null;
}

/** Canonical LinkedIn profile or company URL. Only parses the URL; nothing is fetched. */
export function standardizeLinkedIn(input: unknown): LinkedInResult {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return { url: null, kind: null, handle: null };
  const m = s.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(in|pub|company|school)\/([^/?#\s]+)/i);
  if (!m) return { url: null, kind: null, handle: null };
  let handle: string;
  try {
    handle = decodeURIComponent(m[2]).toLowerCase();
  } catch {
    handle = m[2].toLowerCase();
  }
  const kind = m[1].toLowerCase() === 'company' || m[1].toLowerCase() === 'school' ? 'company' : 'person';
  const seg = kind === 'company' ? m[1].toLowerCase() : 'in';
  return { url: `https://www.linkedin.com/${seg}/${encodeURIComponent(handle)}`, kind, handle };
}

const LEGAL_SUFFIXES = [
  'incorporated', 'inc', 'corporation', 'corp', 'company', 'co', 'limited', 'ltd', 'llc', 'l.l.c', 'llp', 'lp', 'plc', 'gmbh', 'ag', 'sa',
  'sas', 'sarl', 'srl', 'spa', 'bv', 'nv', 'oy', 'ab', 'as', 'pty', 'pte', 'pvt', 'private', 'kk', 'sdn bhd', 'bhd', 'ltda', 'sl', 'kg',
];

/** Display name: cleaned, upper-case-only names title-cased, legal suffix kept. */
export function standardizeCompanyName(input: unknown): string | null {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return null;
  if (s === s.toUpperCase() && s.toLowerCase() !== s && s.replace(/[^A-Za-z]/g, '').length > 4) {
    return s
      .toLowerCase()
      .split(' ')
      .map((w) => (LEGAL_SUFFIXES.includes(w.replace(/[.,]/g, '')) && w.length <= 4 ? w.toUpperCase().replace('INC', 'Inc').replace('LTD', 'Ltd').replace('CORP', 'Corp') : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }
  return s;
}

/** Matching key: lower case, accents and punctuation removed, legal suffixes and a leading "the" dropped. */
export function companyKey(input: unknown): string | null {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return null;
  let k = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  k = k.replace(/^the /, '');
  for (let changed = true; changed; ) {
    changed = false;
    for (const suf of LEGAL_SUFFIXES) {
      const re = new RegExp(`\\s${suf.replace(/[.]/g, '\\.?').replace(' ', '\\s')}$`);
      if (re.test(k)) {
        k = k.replace(re, '').trim();
        changed = true;
      }
    }
  }
  return k || null;
}

export const EMPLOYEE_RANGES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000', '5001-10000', '10000+'] as const;
const EMP_BOUNDS: Array<[number, number, (typeof EMPLOYEE_RANGES)[number]]> = [
  [1, 10, '1-10'], [11, 50, '11-50'], [51, 200, '51-200'], [201, 500, '201-500'], [501, 1000, '501-1000'], [1001, 5000, '1001-5000'],
  [5001, 10000, '5001-10000'], [10001, Number.MAX_SAFE_INTEGER, '10000+'],
];

function parseCount(s: string): number | null {
  const m = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([km])?/i);
  if (!m) return null;
  const n = Number(m[1]) * (m[2]?.toLowerCase() === 'k' ? 1000 : m[2]?.toLowerCase() === 'm' ? 1_000_000 : 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Maps "250", "200-500", "1,001 to 5,000", "10K+" to a standard band. A range that straddles bands is kept as is and flagged. */
export function standardizeEmployeeSize(input: unknown): { value: string | null; recognized: boolean } {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return { value: null, recognized: false };
  const nums = s.match(/\d[\d,.]*\s*[km]?/gi)?.map(parseCount).filter((n): n is number => n !== null) ?? [];
  if (!nums.length) return { value: s, recognized: false };
  const band = (n: number) => EMP_BOUNDS.find(([lo, hi]) => n >= lo && n <= hi)?.[2] ?? null;
  if (nums.length === 1 || /\+|more|over|above/i.test(s)) {
    const b = band(nums[0] + (/\+|more|over|above/i.test(s) && nums.length === 1 ? 1 : 0));
    return b ? { value: b, recognized: true } : { value: s, recognized: false };
  }
  const lo = band(nums[0]);
  const hi = band(nums[1]);
  if (lo && lo === hi) return { value: lo, recognized: true };
  // e.g. "200-500" → 51-200 vs 201-500: choose the band containing the upper bound minus one when the range aligns.
  const hiAdj = band(Math.max(nums[0], nums[1] - 1));
  const loAdj = band(nums[0] + 1);
  if (loAdj && loAdj === hiAdj) return { value: loAdj, recognized: true };
  return { value: s, recognized: false };
}

export const REVENUE_RANGES = ['<$1M', '$1M-$10M', '$10M-$50M', '$50M-$100M', '$100M-$500M', '$500M-$1B', '$1B-$10B', '$10B+'] as const;
const REV_BOUNDS: Array<[number, number, (typeof REVENUE_RANGES)[number]]> = [
  [0, 999_999, '<$1M'], [1e6, 1e7 - 1, '$1M-$10M'], [1e7, 5e7 - 1, '$10M-$50M'], [5e7, 1e8 - 1, '$50M-$100M'], [1e8, 5e8 - 1, '$100M-$500M'],
  [5e8, 1e9 - 1, '$500M-$1B'], [1e9, 1e10 - 1, '$1B-$10B'], [1e10, Number.MAX_SAFE_INTEGER, '$10B+'],
];

function parseMoney(s: string): number | null {
  const m = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k|m|mn|mm|million|b|bn|billion|t|trillion)?/i);
  if (!m) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const mult = unit === 'k' ? 1e3 : ['m', 'mn', 'mm', 'million'].includes(unit) ? 1e6 : ['b', 'bn', 'billion'].includes(unit) ? 1e9 : ['t', 'trillion'].includes(unit) ? 1e12 : 1;
  return Number(m[1]) * mult;
}

/** Maps revenue text in USD to a band. Non-USD currencies are not converted and stay unrecognised. */
export function standardizeRevenue(input: unknown): { value: string | null; recognized: boolean } {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return { value: null, recognized: false };
  if (/[€£₹¥]|eur|gbp|inr|jpy|cny/i.test(s)) return { value: s, recognized: false };
  const parts = s.split(/\s*(?:-|to|–)\s*/i).map(parseMoney).filter((n): n is number => n !== null);
  if (!parts.length) return { value: s, recognized: false };
  const band = (n: number) => REV_BOUNDS.find(([lo, hi]) => n >= lo && n <= hi)?.[2] ?? null;
  if (parts.length === 1) {
    const b = band(parts[0] + (/\+|over|above/i.test(s) ? 1 : 0));
    return b ? { value: b, recognized: true } : { value: s, recognized: false };
  }
  const lo = band(parts[0]);
  const hi = band(parts[1] - 1);
  return lo && lo === hi ? { value: lo, recognized: true } : { value: s, recognized: false };
}

/** Industry labels normalised through an editable dictionary (alias → label). Unknown labels are kept. */
export function standardizeIndustry(input: unknown, dictionary: Record<string, string>): { value: string | null; recognized: boolean } {
  const s = cleanText(input);
  if (!s || isPlaceholder(s)) return { value: null, recognized: false };
  const hit = dictionary[s.toLowerCase()];
  return hit ? { value: hit, recognized: true } : { value: s, recognized: false };
}

export const DEFAULT_INDUSTRY_ALIASES: Record<string, string> = {
  it: 'Information Technology', 'information technology': 'Information Technology', 'it services': 'Information Technology',
  'information technology and services': 'Information Technology', 'computer software': 'Software', software: 'Software', saas: 'Software',
  'software development': 'Software', 'financial services': 'Financial Services', banking: 'Banking', 'bank': 'Banking', insurance: 'Insurance',
  healthcare: 'Healthcare', 'health care': 'Healthcare', 'hospital & health care': 'Healthcare', 'hospitals and health care': 'Healthcare',
  pharma: 'Pharmaceuticals', pharmaceuticals: 'Pharmaceuticals', manufacturing: 'Manufacturing', retail: 'Retail', education: 'Education',
  'higher education': 'Education', telecom: 'Telecommunications', telecommunications: 'Telecommunications', 'real estate': 'Real Estate',
  construction: 'Construction', 'oil & energy': 'Energy', energy: 'Energy', utilities: 'Utilities', government: 'Government',
  'government administration': 'Government', 'logistics and supply chain': 'Logistics', logistics: 'Logistics', transportation: 'Transportation',
  'marketing and advertising': 'Marketing & Advertising', advertising: 'Marketing & Advertising', 'professional services': 'Professional Services',
  consulting: 'Consulting', 'management consulting': 'Consulting', 'legal services': 'Legal', legal: 'Legal', media: 'Media',
  hospitality: 'Hospitality', automotive: 'Automotive', 'computer & network security': 'Cybersecurity', cybersecurity: 'Cybersecurity',
};
