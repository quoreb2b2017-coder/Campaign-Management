/**
 * Record-level cleansing: turns mapped source values into standardised values, individual check results,
 * quality issues and matching keys. Pure and deterministic; DNS results are passed in by the caller.
 */
import { DiceRules } from './config';
import { companyKey, rootDomain, standardizeCompanyName, standardizeEmployeeSize, standardizeIndustry, standardizeLinkedIn, standardizeRevenue, standardizeWebsite } from './company';
import { checkEmail, DomainLookup, EmailCheck, emailStatus, EmailStatus } from './email';
import { standardizeCountry, standardizePostal, standardizeState } from './geo';
import { standardizeJobTitle } from './jobtitle';
import { checkPhone, PhoneCheck, PhoneStatus } from './phone';
import { checkPersonName, cleanText, isPlaceholder, nameKey, splitFullName, standardizePersonName, properCaseIfUniform } from './text';

export type CheckOutcome = 'pass' | 'fail' | 'warn' | 'unknown' | 'skip';
export interface CheckResult {
  field: string;
  check: string;
  result: CheckOutcome;
  detail?: string;
}
export type IssueSeverity = 'error' | 'warning' | 'info';
export interface Issue {
  field: string;
  code: string;
  severity: IssueSeverity;
  message: string;
  /** Proposed correction; applied only through an approved correction. */
  suggestion?: string;
}

export const PHONE_FIELDS = ['direct_phone', 'mobile_phone', 'company_phone', 'alternate_phone'] as const;

export interface MatchKeys {
  emailNorm: string | null;
  emailDomain: string | null;
  phones: string[];
  companyDomain: string | null;
  linkedinPerson: string | null;
  firstKey: string | null;
  lastKey: string | null;
  companyKey: string | null;
  countryIso2: string | null;
}

export interface StandardizeResult {
  values: Record<string, string | null>;
  checks: CheckResult[];
  issues: Issue[];
  keys: MatchKeys;
  emailStatus: EmailStatus;
  phoneStatus: PhoneStatus;
  email: EmailCheck;
  phones: Record<string, PhoneCheck>;
}

const pick = (src: Record<string, unknown>, k: string) => {
  const v = cleanText(src[k]);
  return v && !isPlaceholder(v) ? v : null;
};

/** Spreadsheet formula prefixes: the value is kept as text and flagged; it is never evaluated. */
export function looksLikeFormula(v: string | null): boolean {
  return !!v && /^[=+\-@\t\r]/.test(v) && !/^\+\d[\d\s()-]{5,}$/.test(v) && !/^-?\d+(\.\d+)?$/.test(v);
}

export function standardizeRecord(source: Record<string, unknown>, rules: DiceRules, dns: DomainLookup | null): StandardizeResult {
  const values: Record<string, string | null> = {};
  const checks: CheckResult[] = [];
  const issues: Issue[] = [];
  for (const [k, raw] of Object.entries(source)) values[k] = pick(source, k);

  for (const [k, v] of Object.entries(values)) {
    if (looksLikeFormula(v)) {
      issues.push({ field: k, code: 'FORMULA_LIKE', severity: 'warning', message: 'Starts like a spreadsheet formula; kept as text and will be neutralised on export' });
    }
  }

  // Names
  if (!values.first_name && !values.last_name && values.full_name) {
    const sp = splitFullName(values.full_name);
    values.first_name = sp.first;
    values.last_name = sp.last;
    checks.push({ field: 'full_name', check: 'split', result: 'pass', detail: 'first and last name taken from full name' });
  }
  if (rules.checks.names) {
    values.first_name = standardizePersonName(values.first_name);
    values.last_name = standardizePersonName(values.last_name);
    const f = checkPersonName(values.first_name, values.last_name);
    checks.push({ field: 'name', check: 'plausibility', result: f.suspicious.length ? 'warn' : values.first_name || values.last_name ? 'pass' : 'skip', detail: f.suspicious.join('; ') || undefined });
    for (const s of f.suspicious) issues.push({ field: s.startsWith('last') ? 'last_name' : 'first_name', code: 'SUSPICIOUS_NAME', severity: 'warning', message: s });
    if (f.possibleReversal) issues.push({ field: 'first_name', code: 'NAME_REVERSED', severity: 'warning', message: 'First and last name may be swapped', suggestion: `${values.last_name} ${values.first_name}` });
  }
  if (!values.first_name) issues.push({ field: 'first_name', code: 'MISSING', severity: 'warning', message: 'First name missing' });
  if (!values.last_name) issues.push({ field: 'last_name', code: 'MISSING', severity: 'warning', message: 'Last name missing' });

  // Country first: phones and postal codes depend on it.
  const country = standardizeCountry(values.country);
  if (rules.checks.country && values.country) {
    checks.push({ field: 'country', check: 'iso_3166', result: country.recognized ? 'pass' : 'fail', detail: country.recognized ? country.iso2! : 'not recognised' });
    if (country.recognized) {
      values.country = country.name;
      values.country_code = country.iso2;
    } else issues.push({ field: 'country', code: 'UNKNOWN_COUNTRY', severity: 'warning', message: `Country "${values.country}" not recognised` });
  }
  if (!values.country) issues.push({ field: 'country', code: 'MISSING', severity: 'warning', message: 'Country missing' });
  const iso2 = country.iso2;

  if (rules.checks.state && values.state) {
    const st = standardizeState(values.state, iso2);
    if (st.recognized) {
      values.state = st.name;
      values.state_code = st.code;
    }
    checks.push({ field: 'state', check: 'known_region', result: st.recognized ? 'pass' : iso2 && ['US', 'CA', 'IN', 'AU'].includes(iso2) ? 'warn' : 'skip' });
  }
  if (values.city) values.city = properCaseIfUniform(values.city);
  if (rules.checks.postal && values.postal_code) {
    const pc = standardizePostal(values.postal_code, iso2);
    values.postal_code = pc.formatted;
    checks.push({ field: 'postal_code', check: 'format', result: pc.valid === null ? 'skip' : pc.valid ? 'pass' : 'fail' });
    if (pc.valid === false) issues.push({ field: 'postal_code', code: 'INVALID_POSTAL', severity: 'warning', message: `Postal code does not match the ${iso2} format` });
  }

  // Email
  const email = checkEmail(values.business_email);
  let eStatus: EmailStatus = 'MISSING';
  if (rules.checks.email) {
    if (email.original) {
      checks.push({ field: 'business_email', check: 'syntax', result: email.syntaxValid ? 'pass' : 'fail', detail: email.syntaxReason ?? undefined });
      if (email.syntaxValid) {
        checks.push({ field: 'business_email', check: 'disposable', result: email.disposable ? 'fail' : 'pass' });
        checks.push({ field: 'business_email', check: 'role_based', result: email.roleBased ? 'warn' : 'pass' });
        checks.push({ field: 'business_email', check: 'free_provider', result: email.freeProvider ? 'warn' : 'pass' });
        checks.push({ field: 'business_email', check: 'typo', result: email.suggestion ? 'warn' : 'pass', detail: email.suggestion ?? undefined });
        if (rules.checks.emailDns) {
          if (!dns) checks.push({ field: 'business_email', check: 'mx', result: 'skip', detail: 'DNS lookup not run' });
          else {
            checks.push({ field: 'business_email', check: 'domain_exists', result: dns.domainExists === null ? 'unknown' : dns.domainExists ? 'pass' : 'fail', detail: dns.error ?? undefined });
            checks.push({ field: 'business_email', check: 'mx', result: dns.mx === null ? 'unknown' : dns.mx ? 'pass' : 'fail', detail: dns.error ?? undefined });
          }
        }
      }
      values.business_email = email.normalized ?? email.original;
    }
    eStatus = emailStatus(email, rules.checks.emailDns ? dns : null);
    if (!email.original) issues.push({ field: 'business_email', code: 'MISSING', severity: 'warning', message: 'Email missing' });
    else if (!email.syntaxValid) issues.push({ field: 'business_email', code: 'INVALID_EMAIL', severity: 'error', message: `Invalid email: ${email.syntaxReason}` });
    else {
      if (email.disposable) issues.push({ field: 'business_email', code: 'DISPOSABLE_EMAIL', severity: 'error', message: 'Disposable email domain' });
      if (email.roleBased) issues.push({ field: 'business_email', code: 'ROLE_EMAIL', severity: 'warning', message: 'Role-based address (not a person)' });
      if (email.freeProvider && rules.checks.flagFreeMail) issues.push({ field: 'business_email', code: 'FREE_EMAIL', severity: 'warning', message: 'Free email provider, not a business address' });
      if (email.suggestion) issues.push({ field: 'business_email', code: 'EMAIL_TYPO', severity: 'warning', message: 'Domain looks misspelled', suggestion: email.suggestion });
      if (dns && dns.domainExists === false) issues.push({ field: 'business_email', code: 'DOMAIN_NOT_FOUND', severity: 'error', message: 'Email domain does not exist' });
      else if (dns && dns.domainExists && dns.mx === false) issues.push({ field: 'business_email', code: 'NO_MX', severity: 'warning', message: 'Domain has no mail server (MX) record' });
    }
  }

  // Phones: each field is checked on its own; one field never replaces another.
  const phones: Record<string, PhoneCheck> = {};
  const phoneKeys: string[] = [];
  let best: PhoneStatus = 'MISSING';
  const rank: Record<PhoneStatus, number> = { VALID: 4, POSSIBLE: 3, UNKNOWN: 2, INVALID: 1, MISSING: 0 };
  for (const f of PHONE_FIELDS) {
    if (!values[f]) continue;
    const p = checkPhone(values[f], iso2);
    phones[f] = p;
    if (rules.checks.phone) {
      checks.push({ field: f, check: 'numbering_plan', result: p.status === 'VALID' ? 'pass' : p.status === 'POSSIBLE' || p.status === 'UNKNOWN' ? 'warn' : 'fail', detail: p.reason ?? p.type ?? undefined });
      if (p.countryMismatch) {
        checks.push({ field: f, check: 'country_match', result: 'warn', detail: `number is from ${p.numberCountry}` });
        issues.push({ field: f, code: 'PHONE_COUNTRY_MISMATCH', severity: 'warning', message: `Number belongs to ${p.numberCountry}, record country is ${iso2}` });
      }
      if (p.status === 'INVALID') issues.push({ field: f, code: 'INVALID_PHONE', severity: 'error', message: `Invalid phone: ${p.reason}` });
      if (p.status === 'UNKNOWN') issues.push({ field: f, code: 'PHONE_NEEDS_COUNTRY', severity: 'warning', message: 'National number without a country; cannot be interpreted' });
      if (p.e164) {
        values[f] = p.extension ? `${p.e164} ext. ${p.extension}` : p.e164;
        values[`${f}_type`] = p.type;
        phoneKeys.push(p.e164);
      }
    }
    if (f !== 'company_phone' && rank[p.status] > rank[best]) best = p.status;
  }
  if (best === 'MISSING' && phones.company_phone) best = phones.company_phone.status;
  if (!values.direct_phone && !values.mobile_phone) issues.push({ field: 'direct_phone', code: 'MISSING', severity: 'info', message: 'No direct or mobile phone' });

  // Company
  if (rules.checks.company) values.company_name = standardizeCompanyName(values.company_name);
  if (!values.company_name) issues.push({ field: 'company_name', code: 'MISSING', severity: 'warning', message: 'Company name missing' });
  const website = rules.checks.website ? standardizeWebsite(values.company_website) : values.company_website;
  if (values.company_website) {
    checks.push({ field: 'company_website', check: 'url', result: website ? 'pass' : 'fail' });
    if (!website) issues.push({ field: 'company_website', code: 'INVALID_URL', severity: 'warning', message: 'Website is not a valid URL' });
    else values.company_website = website;
  }
  const webDomain = rootDomain(website ?? values.company_website);
  const mailDomain = email.syntaxValid && !email.freeProvider && !email.disposable ? rootDomain(email.domain) : null;
  values.company_domain = webDomain ?? mailDomain;
  if (webDomain && mailDomain && webDomain !== mailDomain) {
    checks.push({ field: 'company_domain', check: 'email_matches_website', result: 'warn', detail: `${mailDomain} vs ${webDomain}` });
    issues.push({ field: 'company_website', code: 'DOMAIN_MISMATCH', severity: 'info', message: `Email domain ${mailDomain} differs from website ${webDomain}` });
  }
  if (rules.checks.linkedin) {
    for (const f of ['linkedin_url', 'company_linkedin_url'] as const) {
      if (!values[f]) continue;
      const li = standardizeLinkedIn(values[f]);
      const expected = f === 'linkedin_url' ? 'person' : 'company';
      const ok = !!li.url && li.kind === expected;
      checks.push({ field: f, check: 'linkedin_url', result: ok ? 'pass' : 'fail' });
      if (ok) values[f] = li.url;
      else issues.push({ field: f, code: 'INVALID_LINKEDIN', severity: 'warning', message: li.url ? `Not a ${expected} profile URL` : 'Not a LinkedIn URL' });
    }
  }
  if (rules.checks.employeeSize && values.employee_size) {
    const r = standardizeEmployeeSize(values.employee_size);
    values.employee_size = r.value;
    checks.push({ field: 'employee_size', check: 'band', result: r.recognized ? 'pass' : 'warn' });
  }
  if (rules.checks.revenue && values.revenue_range) {
    const r = standardizeRevenue(values.revenue_range);
    values.revenue_range = r.value;
    checks.push({ field: 'revenue_range', check: 'band', result: r.recognized ? 'pass' : 'warn' });
  }
  if (rules.checks.industry && values.industry) {
    const r = standardizeIndustry(values.industry, rules.dictionaries.industries);
    values.industry = r.value;
    checks.push({ field: 'industry', check: 'dictionary', result: r.recognized ? 'pass' : 'warn' });
  }

  // Job title
  if (rules.checks.jobTitle && values.job_title) {
    const t = standardizeJobTitle(values.job_title, rules.dictionaries.titles);
    values.job_title = t.standard;
    values.seniority = values.seniority ?? t.seniority;
    values.department = values.department ?? t.department;
    values.job_function = values.job_function ?? t.jobFunction;
    checks.push({ field: 'job_title', check: 'dictionary', result: t.method === 'alias' ? 'pass' : 'warn', detail: t.method ?? undefined });
  }
  if (!values.job_title) issues.push({ field: 'job_title', code: 'MISSING', severity: 'warning', message: 'Job title missing' });

  const li = values.linkedin_url ? standardizeLinkedIn(values.linkedin_url) : null;
  return {
    values,
    checks,
    issues,
    email,
    phones,
    emailStatus: eStatus,
    phoneStatus: best,
    keys: {
      emailNorm: email.normalized,
      emailDomain: email.domain,
      phones: [...new Set(phoneKeys)],
      companyDomain: values.company_domain,
      linkedinPerson: li?.kind === 'person' ? li.url : null,
      firstKey: nameKey(values.first_name),
      lastKey: nameKey(values.last_name),
      companyKey: companyKey(values.company_name),
      countryIso2: iso2,
    },
  };
}
