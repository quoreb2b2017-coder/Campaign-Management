/** Text and person-name standardisation. Deterministic; the original value is always kept by the caller. */

/** Trims, collapses internal whitespace, removes control and zero-width characters. Returns null for empty. */
export function cleanText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‍﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length ? s : null;
}

/** Values that mean "empty" in exported spreadsheets. */
const PLACEHOLDERS = new Set(['n/a', 'na', 'null', 'none', '-', '--', '.', 'unknown', 'not available', 'tbd', '#n/a', 'nil', '0']);
export function isPlaceholder(v: string | null | undefined): boolean {
  return !!v && PLACEHOLDERS.has(v.trim().toLowerCase());
}

/** Particles kept lower case inside a name ("van der Berg", "de la Cruz", "bin Rashid"). */
const PARTICLES = new Set(['van', 'der', 'den', 'de', 'del', 'della', 'di', 'da', 'dos', 'das', 'du', 'la', 'le', 'von', 'zu', 'bin', 'binti', 'al', 'el', 'ibn', 'ter', 'ten', 'y']);

function capWord(w: string, first: boolean): string {
  if (!w) return w;
  const lower = w.toLowerCase();
  if (!first && PARTICLES.has(lower)) return lower;
  // Mc/Mac prefixes: McDonald, MacArthur (only when followed by a capitalisable rest of 3+ letters for Mac)
  if (/^mc[a-z]{2,}$/i.test(w)) return 'Mc' + lower.charAt(2).toUpperCase() + lower.slice(3);
  // O'Brien, D'Souza
  if (/^[a-z]'[a-z]{2,}$/i.test(w)) return lower.charAt(0).toUpperCase() + "'" + lower.charAt(2).toUpperCase() + lower.slice(3);
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Standardises capitalisation of a person name only when the input is entirely upper or entirely lower case.
 * Mixed-case input is assumed to be intentional ("DeShawn", "McKenzie", "da Silva") and is kept.
 * Scripts without letter case (Devanagari, CJK, Arabic) are returned unchanged.
 */
export function standardizePersonName(v: unknown): string | null {
  const s = cleanText(v);
  if (!s || isPlaceholder(s)) return null;
  const hasCase = s.toLowerCase() !== s.toUpperCase();
  if (!hasCase) return s;
  const allUpper = s === s.toUpperCase();
  const allLower = s === s.toLowerCase();
  if (!allUpper && !allLower) return s;
  return s
    .split(' ')
    .map((part, i) => part.split('-').map((seg, j) => capWord(seg, i === 0 && j === 0)).join('-'))
    .join(' ');
}

export interface NameFlags {
  suspicious: string[];
  possibleReversal: boolean;
}

const COMMON_FIRST = new Set([
  'james', 'john', 'robert', 'michael', 'william', 'david', 'richard', 'joseph', 'thomas', 'charles', 'mary', 'patricia', 'jennifer',
  'linda', 'elizabeth', 'barbara', 'susan', 'jessica', 'sarah', 'karen', 'daniel', 'matthew', 'anthony', 'mark', 'paul', 'steven',
  'andrew', 'kevin', 'brian', 'george', 'emily', 'michelle', 'laura', 'amit', 'rahul', 'priya', 'anita', 'rohit', 'sanjay', 'neha',
  'vikram', 'pooja', 'arjun', 'deepak', 'ravi', 'sunil', 'anil', 'kiran', 'mohammed', 'ahmed', 'ali', 'fatima', 'wei', 'li', 'chen',
]);
const COMMON_LAST = new Set([
  'smith', 'johnson', 'williams', 'brown', 'jones', 'garcia', 'miller', 'davis', 'rodriguez', 'martinez', 'hernandez', 'lopez',
  'wilson', 'anderson', 'thomas', 'taylor', 'moore', 'jackson', 'martin', 'lee', 'thompson', 'white', 'harris', 'clark', 'lewis',
  'sharma', 'patel', 'singh', 'kumar', 'gupta', 'reddy', 'iyer', 'nair', 'shah', 'mehta', 'joshi', 'khan', 'wang', 'zhang', 'liu',
]);

/** Flags names that look wrong. Flags never change data; they create review items. */
export function checkPersonName(first: string | null, last: string | null): NameFlags {
  const suspicious: string[] = [];
  for (const [label, v] of [['first name', first], ['last name', last]] as const) {
    if (!v) continue;
    if (/\d/.test(v)) suspicious.push(`${label} contains digits`);
    if (/[@#$%^*=<>{}[\]|\\/~`_]/.test(v)) suspicious.push(`${label} contains symbols`);
    if (/^(test|asdf|qwerty|abc|xxx+|dummy|sample|none|unknown|mr|mrs|ms|dr)\.?$/i.test(v)) suspicious.push(`${label} looks like a placeholder`);
    if (v.length === 1) suspicious.push(`${label} is a single letter`);
    if (v.length > 40) suspicious.push(`${label} is unusually long`);
    if (/(.)\1{3,}/i.test(v)) suspicious.push(`${label} repeats a character`);
  }
  if (first && last && first.toLowerCase() === last.toLowerCase()) suspicious.push('first and last name are identical');
  const f = first?.toLowerCase() ?? '';
  const l = last?.toLowerCase() ?? '';
  const possibleReversal = !!(first && last && COMMON_LAST.has(f) && COMMON_FIRST.has(l) && !COMMON_FIRST.has(f));
  return { suspicious, possibleReversal };
}

/** Lower-case key for name matching: letters only, accents removed. */
export function nameKey(v: string | null | undefined): string | null {
  if (!v) return null;
  const k = v
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
  return k || null;
}

/** Splits "Jane Doe" when only a full-name column exists. Single token → first name only. */
export function splitFullName(full: string | null | undefined): { first: string | null; last: string | null } {
  const s = cleanText(full);
  if (!s) return { first: null, last: null };
  if (s.includes(',')) {
    const [last, first] = s.split(',').map((x) => x.trim());
    return { first: first || null, last: last || null };
  }
  const parts = s.split(' ');
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'in', 'on', 'at', 'to', 'de', 'la', 'del', 'da', 'van', 'von']);

/**
 * Proper-cases text that arrived all upper- or all lower-case ("austin" → "Austin", "NEW YORK" → "New York").
 * Mixed-case text is assumed to be intentional and is returned unchanged.
 */
export function properCaseIfUniform(v: string | null | undefined, keepUpper: string[] = []): string | null {
  const s = cleanText(v);
  if (!s || !/[a-z]/i.test(s)) return s;
  const uniform = s === s.toLowerCase() || (s === s.toUpperCase() && s.replace(/[^A-Z]/g, '').length > 3);
  if (!uniform) return s;
  const upper = new Set(keepUpper.map((k) => k.toLowerCase()));
  return s
    .toLowerCase()
    .split(/(\s+|-|\/)/)
    .map((w, i) => (upper.has(w) ? w.toUpperCase() : i > 0 && SMALL_WORDS.has(w) ? w : w.replace(/^\p{L}/u, (c) => c.toUpperCase())))
    .join('')
    .replace(/\b(Mc)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}
