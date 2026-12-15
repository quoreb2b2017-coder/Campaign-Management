/** Country, state and postal-code standardisation. Never infers values that are not in the record. */
import countries from 'i18n-iso-countries';
import en from 'i18n-iso-countries/langs/en.json';
import { cleanText, isPlaceholder } from './text';

countries.registerLocale(en as countries.LocaleData);

/** Common names and abbreviations the ISO library does not resolve on its own. */
const COUNTRY_ALIASES: Record<string, string> = {
  usa: 'US', 'u.s.a.': 'US', 'u.s.': 'US', us: 'US', 'united states of america': 'US', america: 'US', 'the united states': 'US',
  uk: 'GB', 'u.k.': 'GB', 'great britain': 'GB', britain: 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB',
  uae: 'AE', 'u.a.e.': 'AE', emirates: 'AE', 'south korea': 'KR', korea: 'KR', 'north korea': 'KP', russia: 'RU', 'czech republic': 'CZ',
  holland: 'NL', 'the netherlands': 'NL', 'hong kong sar': 'HK', 'ivory coast': 'CI', vietnam: 'VN', 'viet nam': 'VN', bharat: 'IN',
  ksa: 'SA', turkey: 'TR', 'türkiye': 'TR', taiwan: 'TW', 'republic of ireland': 'IE', eire: 'IE', 'new zealand': 'NZ', nz: 'NZ', aus: 'AU',
};

export interface CountryResult {
  original: string | null;
  iso2: string | null;
  name: string | null;
  recognized: boolean;
}

export function standardizeCountry(v: unknown): CountryResult {
  const original = cleanText(v);
  if (!original || isPlaceholder(original)) return { original, iso2: null, name: null, recognized: false };
  const key = original.toLowerCase().replace(/\s+/g, ' ');
  let iso2: string | null = COUNTRY_ALIASES[key] ?? null;
  if (!iso2 && /^[a-z]{2}$/i.test(original) && countries.isValid(original.toUpperCase())) iso2 = original.toUpperCase();
  if (!iso2 && /^[a-z]{3}$/i.test(original)) iso2 = countries.alpha3ToAlpha2(original.toUpperCase()) ?? null;
  if (!iso2) iso2 = countries.getAlpha2Code(original, 'en') ?? null;
  if (!iso2) {
    // "United States (US)", "India - IN"
    const m = original.match(/\b([A-Z]{2})\b/);
    if (m && countries.isValid(m[1])) iso2 = m[1];
  }
  if (!iso2) return { original, iso2: null, name: null, recognized: false };
  const name = iso2 === 'US' ? 'United States' : iso2 === 'GB' ? 'United Kingdom' : (countries.getName(iso2, 'en', { select: 'official' }) ?? null);
  return { original, iso2, name, recognized: true };
}

const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};
const CA_PROVINCES: Record<string, string> = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia',
  NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
};
const IN_STATES: Record<string, string> = {
  AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh', AS: 'Assam', BR: 'Bihar', CT: 'Chhattisgarh', GA: 'Goa', GJ: 'Gujarat', HR: 'Haryana',
  HP: 'Himachal Pradesh', JH: 'Jharkhand', KA: 'Karnataka', KL: 'Kerala', MP: 'Madhya Pradesh', MH: 'Maharashtra', MN: 'Manipur',
  ML: 'Meghalaya', MZ: 'Mizoram', NL: 'Nagaland', OR: 'Odisha', PB: 'Punjab', RJ: 'Rajasthan', SK: 'Sikkim', TN: 'Tamil Nadu',
  TG: 'Telangana', TR: 'Tripura', UP: 'Uttar Pradesh', UT: 'Uttarakhand', WB: 'West Bengal', DL: 'Delhi', JK: 'Jammu and Kashmir',
  LA: 'Ladakh', CH: 'Chandigarh', PY: 'Puducherry',
};
const AU_STATES: Record<string, string> = {
  NSW: 'New South Wales', VIC: 'Victoria', QLD: 'Queensland', WA: 'Western Australia', SA: 'South Australia', TAS: 'Tasmania',
  ACT: 'Australian Capital Territory', NT: 'Northern Territory',
};
const STATE_TABLES: Record<string, Record<string, string>> = { US: US_STATES, CA: CA_PROVINCES, IN: IN_STATES, AU: AU_STATES };

export interface StateResult {
  original: string | null;
  code: string | null;
  name: string | null;
  recognized: boolean;
}

/** Normalises a state/province for US, CA, IN and AU. Other countries keep the cleaned original. */
export function standardizeState(v: unknown, countryIso2: string | null): StateResult {
  const original = cleanText(v);
  if (!original || isPlaceholder(original)) return { original, code: null, name: null, recognized: false };
  const table = countryIso2 ? STATE_TABLES[countryIso2] : undefined;
  if (!table) return { original, code: null, name: original, recognized: false };
  const up = original.toUpperCase().replace(/\./g, '');
  if (table[up]) return { original, code: up, name: table[up], recognized: true };
  const hit = Object.entries(table).find(([, name]) => name.toLowerCase() === original.toLowerCase());
  if (hit) return { original, code: hit[0], name: hit[1], recognized: true };
  return { original, code: null, name: original, recognized: false };
}

export interface PostalResult {
  original: string | null;
  formatted: string | null;
  valid: boolean | null;
}

/** Formats and checks postal codes for countries with well-defined formats; others are cleaned only (valid = null). */
export function standardizePostal(v: unknown, countryIso2: string | null): PostalResult {
  const original = cleanText(v);
  if (!original || isPlaceholder(original)) return { original, formatted: null, valid: null };
  let s = original.toUpperCase();
  switch (countryIso2) {
    case 'US': {
      s = s.replace(/\.0$/, '');
      if (/^\d{3,4}$/.test(s)) s = s.padStart(5, '0'); // leading zeros dropped by spreadsheets
      const m = s.match(/^(\d{5})(?:[-\s]?(\d{4}))?$/);
      return m ? { original, formatted: m[2] ? `${m[1]}-${m[2]}` : m[1], valid: true } : { original, formatted: s, valid: false };
    }
    case 'CA': {
      const m = s.replace(/\s/g, '').match(/^([A-Z]\d[A-Z])(\d[A-Z]\d)$/);
      return m ? { original, formatted: `${m[1]} ${m[2]}`, valid: true } : { original, formatted: s, valid: false };
    }
    case 'GB': {
      const c = s.replace(/\s/g, '');
      const ok = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(c);
      return ok ? { original, formatted: `${c.slice(0, -3)} ${c.slice(-3)}`, valid: true } : { original, formatted: s, valid: false };
    }
    case 'IN': {
      const c = s.replace(/\s/g, '');
      return /^[1-9]\d{5}$/.test(c) ? { original, formatted: c, valid: true } : { original, formatted: s, valid: false };
    }
    case 'AU':
    case 'DE':
    case 'FR':
    case 'ES':
    case 'IT': {
      const len = countryIso2 === 'AU' ? 4 : 5;
      const c = s.replace(/\s/g, '');
      const padded = /^\d+$/.test(c) && c.length === len - 1 ? '0' + c : c;
      return new RegExp(`^\\d{${len}}$`).test(padded) ? { original, formatted: padded, valid: true } : { original, formatted: s, valid: false };
    }
    default:
      return { original, formatted: s.replace(/\s+/g, ' '), valid: null };
  }
}
