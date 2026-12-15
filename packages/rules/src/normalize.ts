export const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'aol.com', 'icloud.com', 'me.com',
  'protonmail.com', 'proton.me', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com', 'rediffmail.com', 'msn.com',
  'googlemail.com', 'yahoo.co.in', 'yahoo.co.uk', 'yahoo.in', 'hotmail.co.uk', 'outlook.in', 'live.in', 'gmx.de', 'gmx.net',
  'web.de', 'mail.ru', 'qq.com', '163.com', '126.com', 'naver.com', 'tutanota.com', 'fastmail.com', 'hey.com', 'mac.com', 'ymail.com',
]);
const FREE_MAIL = FREE_MAIL_DOMAINS;

export function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
}

export function emailDomain(email: string | null | undefined): string | null {
  const e = normalizeEmail(email);
  return e ? e.split('@')[1] : null;
}

export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
}

export function isFreeMail(email: string | null | undefined): boolean {
  const d = emailDomain(email);
  return d ? FREE_MAIL.has(d) : false;
}

export interface VerificationResult {
  passed: boolean;
  reasons: string[];
}

/** Built-in checks run before a lead is marked Verified. Provider checks (SMTP, phone) plug in later. */
export function basicVerification(
  r: { email?: string | null; firstName?: string | null; lastName?: string | null; company?: string | null; country?: string | null },
  opts: { businessEmail: boolean; targetCountries: string[] },
): VerificationResult {
  const reasons: string[] = [];
  const email = normalizeEmail(r.email);
  if (!email) reasons.push('Email missing or malformed');
  else if (opts.businessEmail && isFreeMail(email)) reasons.push('Free-mail address where a business email is required');
  if (!r.firstName?.trim() || !r.lastName?.trim()) reasons.push('Name incomplete');
  if (!r.company?.trim()) reasons.push('Company missing');
  if (opts.targetCountries.length && r.country) {
    const c = r.country.trim().toLowerCase();
    if (!opts.targetCountries.some((t) => t.trim().toLowerCase() === c)) reasons.push(`Country ${r.country} outside target geography`);
  }
  return { passed: reasons.length === 0, reasons };
}

/** Header auto-matching for imports. */
export function matchHeader(header: string, aliases: Record<string, string[]>): string | null {
  const h = header.trim().toLowerCase().replace(/[_-]+/g, ' ');
  for (const [key, list] of Object.entries(aliases)) {
    if (key.replace(/_/g, ' ') === h || list.includes(h)) return key;
  }
  return null;
}
