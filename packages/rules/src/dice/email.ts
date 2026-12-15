/** Email standardisation and offline checks. DNS/MX checks run in the API worker (they need the network). */
import disposableList from 'disposable-email-domains';
import { FREE_MAIL_DOMAINS } from '../normalize';
import { cleanText } from './text';

const DISPOSABLE = new Set<string>(disposableList as string[]);

const ROLE_LOCAL_PARTS = new Set([
  'admin', 'administrator', 'info', 'sales', 'support', 'help', 'helpdesk', 'contact', 'contactus', 'enquiries', 'enquiry', 'inquiries',
  'office', 'hello', 'hr', 'careers', 'jobs', 'recruitment', 'billing', 'accounts', 'accounting', 'finance', 'marketing', 'noreply',
  'no-reply', 'donotreply', 'webmaster', 'postmaster', 'hostmaster', 'abuse', 'security', 'privacy', 'legal', 'compliance', 'team',
  'service', 'services', 'customerservice', 'feedback', 'media', 'press', 'pr', 'it', 'tech', 'ops', 'operations', 'reception', 'mail',
]);

/** Frequent misspellings of large mailbox providers and TLDs, mapped to the likely intended domain. */
const DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com',
  'gmaill.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.cm': 'gmail.com', 'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com',
  'yahoo.co': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmail.co': 'hotmail.com',
  'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com', 'outlook.co': 'outlook.com', 'outloo.com': 'outlook.com', 'iclod.com': 'icloud.com',
};
const TLD_TYPOS: Record<string, string> = { con: 'com', cmo: 'com', ocm: 'com', vom: 'com', comm: 'com', nte: 'net', nett: 'net', ogr: 'org', orgg: 'org' };

export interface EmailCheck {
  original: string | null;
  normalized: string | null;
  local: string | null;
  domain: string | null;
  syntaxValid: boolean;
  syntaxReason: string | null;
  roleBased: boolean;
  freeProvider: boolean;
  disposable: boolean;
  /** A suggested correction; never applied automatically. */
  suggestion: string | null;
}

/**
 * Syntax check aligned with what mail systems accept in practice: one @, local part 1–64 chars of the
 * unquoted RFC 5322 set without leading/trailing/double dots, domain of LDH labels with a 2+ letter TLD.
 * Quoted local parts and IP-literal domains are reported as invalid for B2B use.
 */
export function checkEmail(input: unknown): EmailCheck {
  const original = cleanText(input);
  const out: EmailCheck = { original, normalized: null, local: null, domain: null, syntaxValid: false, syntaxReason: null, roleBased: false, freeProvider: false, disposable: false, suggestion: null };
  if (!original) return { ...out, syntaxReason: 'empty' };
  let e = original.replace(/^mailto:/i, '').replace(/^<(.*)>$/, '$1').trim();
  if (/\s/.test(e)) return { ...out, syntaxReason: 'contains spaces' };
  const at = e.split('@');
  if (at.length !== 2) return { ...out, syntaxReason: at.length < 2 ? 'missing @' : 'more than one @' };
  const [localRaw, domainRaw] = at;
  const local = localRaw;
  const domain = domainRaw.toLowerCase().replace(/\.$/, '');
  e = `${local}@${domain}`;
  out.local = local;
  out.domain = domain;
  if (!local || local.length > 64) return { ...out, syntaxReason: 'local part empty or longer than 64 characters' };
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return { ...out, syntaxReason: 'local part has invalid characters' };
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return { ...out, syntaxReason: 'misplaced dot in local part' };
  if (domain.length > 253) return { ...out, syntaxReason: 'domain too long' };
  const labels = domain.split('.');
  if (labels.length < 2) return { ...out, syntaxReason: 'domain has no top-level domain' };
  for (const l of labels) {
    if (!l || l.length > 63 || !/^[a-z0-9-]+$/.test(l) || l.startsWith('-') || l.endsWith('-')) return { ...out, syntaxReason: 'invalid domain label' };
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) return { ...out, syntaxReason: 'invalid top-level domain' };
  out.syntaxValid = true;
  // Matching uses the lower-cased address. The local part is technically case-sensitive, but no mainstream
  // provider treats it so; the original stays in the raw record.
  out.normalized = e.toLowerCase();
  out.roleBased = ROLE_LOCAL_PARTS.has(local.toLowerCase().split('+')[0]);
  out.freeProvider = FREE_MAIL_DOMAINS.has(domain);
  out.disposable = isDisposableDomain(domain);
  const fixed = suggestDomain(domain);
  if (fixed) out.suggestion = `${local.toLowerCase()}@${fixed}`;
  return out;
}

export function isDisposableDomain(domain: string): boolean {
  if (DISPOSABLE.has(domain)) return true;
  // subdomains of disposable services
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) if (DISPOSABLE.has(parts.slice(i).join('.'))) return true;
  return false;
}

export function suggestDomain(domain: string): string | null {
  if (DOMAIN_TYPOS[domain]) return DOMAIN_TYPOS[domain];
  const parts = domain.split('.');
  const tld = parts[parts.length - 1];
  if (TLD_TYPOS[tld]) return [...parts.slice(0, -1), TLD_TYPOS[tld]].join('.');
  return null;
}

/** Email validation statuses (individual check results are stored too; this is the summary). */
export const EMAIL_STATUSES = [
  'VALID_SYNTAX', 'VALID_DOMAIN', 'MX_AVAILABLE', 'INVALID', 'DISPOSABLE', 'ROLE_BASED', 'FREE_PROVIDER', 'DUPLICATE', 'RISKY',
  'UNKNOWN_DELIVERABILITY', 'PROVIDER_VERIFIED', 'MISSING',
] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export interface DomainLookup {
  /** null when the lookup could not be completed (network/DNS error, timeout). */
  domainExists: boolean | null;
  mx: boolean | null;
  error?: string | null;
}

/**
 * Summary status from offline checks and an optional DNS result. Never claims deliverability:
 * MX_AVAILABLE is the strongest status without a verification provider.
 */
export function emailStatus(c: EmailCheck, dns: DomainLookup | null, duplicate = false): EmailStatus {
  if (!c.original) return 'MISSING';
  if (!c.syntaxValid) return 'INVALID';
  if (c.disposable) return 'DISPOSABLE';
  if (dns && dns.domainExists === false) return 'INVALID';
  if (duplicate) return 'DUPLICATE';
  if (c.roleBased) return 'ROLE_BASED';
  if (c.suggestion) return 'RISKY';
  if (c.freeProvider) return 'FREE_PROVIDER';
  if (dns?.mx === true) return 'MX_AVAILABLE';
  if (dns && dns.domainExists === true && dns.mx === false) return 'RISKY';
  if (dns && dns.domainExists === true) return 'VALID_DOMAIN';
  if (dns && dns.domainExists === null) return 'UNKNOWN_DELIVERABILITY';
  return 'VALID_SYNTAX';
}
