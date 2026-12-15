/** Duplicate scoring between two records (candidates come from indexed blocking in the database). */

export interface MatchInput {
  emailNorm: string | null;
  phones: string[];
  linkedinPerson: string | null;
  firstKey: string | null;
  lastKey: string | null;
  companyKey: string | null;
  companyDomain: string | null;
  jobTitle: string | null;
  countryIso2: string | null;
}

export type MatchLevel = 'exact' | 'fuzzy' | 'composite';
export interface MatchResult {
  confidence: number;
  level: MatchLevel;
  matchFields: string[];
  conflictFields: string[];
  /** True only for an exact verified identity (same normalised email or same person LinkedIn URL). */
  exactIdentity: boolean;
}

/** Jaro-Winkler similarity (0–1). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array<boolean>(a.length).fill(false);
  const bm = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  for (let i = 0, k = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Trigram similarity compatible in spirit with PostgreSQL pg_trgm (padded word trigrams, Jaccard). */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    for (const w of s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
    }
    return set;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

const sim = (a: string | null, b: string | null) => (a && b ? jaroWinkler(a, b) : null);

/**
 * Scores how likely two records are the same person. Weights favour identity-bearing fields; conflicts on them
 * (different emails at the same domain, different person LinkedIn URLs) pull the score down.
 */
function initialStyle(r: MatchInput): boolean {
  if (!r.emailNorm || !r.firstKey || !r.lastKey) return false;
  const local = r.emailNorm.split('@')[0].replace(/[^a-z]/g, '');
  const f = r.firstKey.replace(/[^a-z]/g, '');
  const l = r.lastKey.replace(/[^a-z]/g, '');
  return !!f && !!l && (local === f[0] + l || local === l + f[0]);
}

export function compareRecords(a: MatchInput, b: MatchInput): MatchResult {
  const matchFields: string[] = [];
  const conflictFields: string[] = [];
  if (a.emailNorm && a.emailNorm === b.emailNorm) {
    return { confidence: 1, level: 'exact', matchFields: ['business_email'], conflictFields: [], exactIdentity: true };
  }
  if (a.linkedinPerson && a.linkedinPerson === b.linkedinPerson) {
    return { confidence: 0.99, level: 'exact', matchFields: ['linkedin_url'], conflictFields: a.emailNorm && b.emailNorm ? ['business_email'] : [], exactIdentity: true };
  }
  const sharedPhone = a.phones.some((p) => b.phones.includes(p));
  const first = sim(a.firstKey, b.firstKey);
  const last = sim(a.lastKey, b.lastKey);
  const sameDomain = !!(a.companyDomain && a.companyDomain === b.companyDomain);
  const company = sameDomain ? 1 : a.companyKey && b.companyKey ? trigramSimilarity(a.companyKey, b.companyKey) : null;
  const title = a.jobTitle && b.jobTitle ? trigramSimilarity(a.jobTitle, b.jobTitle) : null;

  let score = 0;
  let weight = 0;
  const add = (w: number, s: number | null, field: string, matchAt = 0.9, conflictBelow = 0.6) => {
    if (s === null) return;
    weight += w;
    score += w * s;
    if (s >= matchAt) matchFields.push(field);
    else if (s < conflictBelow) conflictFields.push(field);
  };
  add(0.2, first, 'first_name', 0.92, 0.7);
  add(0.3, last, 'last_name', 0.92, 0.7);
  add(0.25, company, 'company', 0.85, 0.4);
  add(0.1, title, 'job_title', 0.6, 0.15);
  if (a.countryIso2 && b.countryIso2) add(0.05, a.countryIso2 === b.countryIso2 ? 1 : 0, 'country');
  if (a.phones.length && b.phones.length) add(0.25, sharedPhone ? 1 : 0, 'phone', 1, 0.5);
  if (!weight) return { confidence: 0, level: 'composite', matchFields, conflictFields, exactIdentity: false };
  let confidence = score / weight;
  // Different full-name addresses at the same company are strong evidence of two different people. An initial-style
  // address (jsmith@, smithj@) is a common alias of the same person, so it does not count against the match.
  if (a.emailNorm && b.emailNorm && sameDomain && !initialStyle(a) && !initialStyle(b)) {
    conflictFields.push('business_email');
    confidence -= 0.15;
  }
  // A shared direct/mobile number with a matching surname is strong evidence of the same person.
  if (sharedPhone && (last ?? 0) >= 0.92) confidence = Math.max(confidence, 0.92);
  // Without any name evidence a record is never a duplicate candidate.
  if (first === null && last === null) confidence = Math.min(confidence, 0.6);
  confidence = Math.max(0, Math.min(0.98, confidence));
  const level: MatchLevel = sharedPhone || (matchFields.includes('first_name') && matchFields.includes('last_name') && sameDomain) ? 'fuzzy' : 'composite';
  return { confidence: Math.round(confidence * 1000) / 1000, level, matchFields, conflictFields, exactIdentity: false };
}

export type DuplicateBand = 'auto' | 'strong' | 'review' | 'separate';
export function duplicateBand(m: MatchResult, t: { strongMin: number; reviewMin: number; autoClassifyExact: boolean }): DuplicateBand {
  if (m.exactIdentity && t.autoClassifyExact) return 'auto';
  if (m.confidence >= t.strongMin) return 'strong';
  if (m.confidence >= t.reviewMin) return 'review';
  return 'separate';
}
