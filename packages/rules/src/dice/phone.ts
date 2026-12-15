/** Phone standardisation with libphonenumber-js (port of Google's libphonenumber, same metadata as Python `phonenumbers`). */
import { CountryCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { cleanText, isPlaceholder } from './text';

export const PHONE_STATUSES = ['VALID', 'POSSIBLE', 'INVALID', 'UNKNOWN', 'MISSING'] as const;
export type PhoneStatus = (typeof PHONE_STATUSES)[number];

export interface PhoneCheck {
  original: string | null;
  e164: string | null;
  extension: string | null;
  callingCode: string | null;
  /** ISO 3166-1 alpha-2 of the number itself (from its prefix), not of the contact. */
  numberCountry: string | null;
  /** MOBILE, FIXED_LINE, FIXED_LINE_OR_MOBILE, TOLL_FREE, VOIP, … when the metadata can tell. */
  type: string | null;
  status: PhoneStatus;
  reason: string | null;
  /** True when the number's country differs from the record's country. */
  countryMismatch: boolean;
}

/**
 * Parses a phone using the record's country as the default region when the number has no international prefix.
 * VALID means the number matches a real numbering plan pattern; it does NOT mean the line is active or belongs to
 * the person.
 */
export function checkPhone(input: unknown, recordCountry: string | null): PhoneCheck {
  const original = cleanText(input);
  const base: PhoneCheck = { original, e164: null, extension: null, callingCode: null, numberCountry: null, type: null, status: 'MISSING', reason: null, countryMismatch: false };
  if (!original || isPlaceholder(original)) return { ...base, original: original ?? null, status: 'MISSING' };
  const region = recordCountry && isSupportedCountry(recordCountry as CountryCode) ? (recordCountry as CountryCode) : undefined;
  // Spreadsheet artefacts: numbers stored as floats ("15125550123.0"), leading apostrophes, "00" international prefix.
  let s = original.replace(/^'/, '').replace(/\.0$/, '');
  if (/^00[1-9]/.test(s)) s = '+' + s.slice(2);
  if (!/\d{4,}/.test(s.replace(/\D/g, ''))) return { ...base, status: 'INVALID', reason: 'too few digits' };
  const p = parsePhoneNumberFromString(s, region ? { defaultCountry: region } : undefined);
  if (!p) return { ...base, status: region || s.startsWith('+') ? 'INVALID' : 'UNKNOWN', reason: region || s.startsWith('+') ? 'cannot be parsed' : 'no country to interpret a national number' };
  const valid = p.isValid();
  const possible = p.isPossible();
  const numberCountry = p.country ?? null;
  return {
    original,
    e164: valid || possible ? p.number : null,
    extension: p.ext ?? null,
    callingCode: p.countryCallingCode ? `+${p.countryCallingCode}` : null,
    numberCountry,
    type: valid ? (p.getType() ?? null) : null,
    status: valid ? 'VALID' : possible ? 'POSSIBLE' : 'INVALID',
    reason: valid ? null : possible ? 'length is possible but no numbering plan matches' : 'does not match the numbering plan',
    countryMismatch: !!(region && numberCountry && numberCountry !== region),
  };
}

/** Normalised E.164 for matching, or null. Accepts VALID and POSSIBLE numbers only. */
export function phoneKey(input: unknown, recordCountry: string | null): string | null {
  const c = checkPhone(input, recordCountry);
  return c.status === 'VALID' || c.status === 'POSSIBLE' ? c.e164 : null;
}
