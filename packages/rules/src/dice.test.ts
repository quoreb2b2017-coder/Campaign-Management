import { describe, expect, it } from 'vitest';
import {
  candidateConfidence, checkEmail, checkPersonName, checkPhone, classifyCandidate, compareRecords, companyKey, DEFAULT_DICE_RULES, duplicateBand,
  emailStatus, jaroWinkler, looksLikeFormula, qualityScore, rankCandidates, resolveRules, rootDomain, splitFullName, standardizeCountry,
  standardizeEmployeeSize, standardizeJobTitle, standardizeLinkedIn, standardizePersonName, standardizePostal, standardizeRecord,
  standardizeRevenue, standardizeState, validateCandidate, properCaseIfUniform,
} from './index';

describe('names', () => {
  it('title-cases only all-upper or all-lower names and keeps particles and prefixes', () => {
    expect(standardizePersonName('  JOHN   SMITH ')).toBe('John Smith');
    expect(standardizePersonName("o'brien")).toBe("O'Brien");
    expect(standardizePersonName('MCDONALD')).toBe('McDonald');
    expect(standardizePersonName('maria de la cruz')).toBe('Maria de la Cruz');
    expect(standardizePersonName('DeShawn')).toBe('DeShawn');
    expect(standardizePersonName('अमित')).toBe('अमित');
    expect(standardizePersonName('N/A')).toBeNull();
  });
  it('flags suspicious names and possible reversal without changing them', () => {
    expect(checkPersonName('Test', 'User').suspicious).toContain('first name looks like a placeholder');
    expect(checkPersonName('J0hn', 'Doe').suspicious[0]).toMatch(/digits/);
    expect(checkPersonName('Smith', 'John').possibleReversal).toBe(true);
    expect(checkPersonName('John', 'Smith').possibleReversal).toBe(false);
  });
  it('splits full names', () => {
    expect(splitFullName('Doe, Jane')).toEqual({ first: 'Jane', last: 'Doe' });
    expect(splitFullName('Jane van Dyke')).toEqual({ first: 'Jane', last: 'van Dyke' });
  });
});

describe('email', () => {
  it('validates syntax and normalises case', () => {
    const e = checkEmail(' John.Smith@Acme.COM ');
    expect(e.syntaxValid).toBe(true);
    expect(e.normalized).toBe('john.smith@acme.com');
    expect(checkEmail('john..smith@acme.com').syntaxValid).toBe(false);
    expect(checkEmail('john@acme').syntaxReason).toBe('domain has no top-level domain');
    expect(checkEmail('a@b@c.com').syntaxReason).toBe('more than one @');
  });
  it('detects disposable, role, free and typo domains', () => {
    expect(checkEmail('x@mailinator.com').disposable).toBe(true);
    expect(checkEmail('info@acme.com').roleBased).toBe(true);
    expect(checkEmail('jane@gmail.com').freeProvider).toBe(true);
    expect(checkEmail('jane@gmial.com').suggestion).toBe('jane@gmail.com');
    expect(checkEmail('jane@acme.con').suggestion).toBe('jane@acme.com');
  });
  it('never claims deliverability from syntax or MX', () => {
    const e = checkEmail('jane@acme.com');
    expect(emailStatus(e, null)).toBe('VALID_SYNTAX');
    expect(emailStatus(e, { domainExists: true, mx: true })).toBe('MX_AVAILABLE');
    expect(emailStatus(e, { domainExists: null, mx: null, error: 'ETIMEOUT' })).toBe('UNKNOWN_DELIVERABILITY');
    expect(emailStatus(e, { domainExists: false, mx: false })).toBe('INVALID');
  });
});

describe('phone', () => {
  it('normalises to E.164 using the record country', () => {
    expect(checkPhone('(201) 555-0123', 'US')).toMatchObject({ e164: '+12015550123', status: 'VALID', callingCode: '+1' });
    expect(checkPhone('020 7946 0018', 'GB').e164).toBe('+442079460018');
    expect(checkPhone('0091 98201 23456', null).e164).toBe('+919820123456');
    expect(checkPhone('98201 23456', 'IN').type).toBe('MOBILE');
  });
  it('distinguishes invalid, unknown and missing', () => {
    expect(checkPhone('123', 'US').status).toBe('INVALID');
    expect(checkPhone('9820123456', null).status).toBe('UNKNOWN');
    expect(checkPhone('', 'US').status).toBe('MISSING');
  });
  it('flags country mismatch and keeps extensions', () => {
    expect(checkPhone('+44 20 7946 0018', 'US').countryMismatch).toBe(true);
    expect(checkPhone('201-555-0123 ext 45', 'US').extension).toBe('45');
  });
});

describe('location', () => {
  it('standardises countries', () => {
    expect(standardizeCountry('USA')).toMatchObject({ iso2: 'US', name: 'United States' });
    expect(standardizeCountry('uk').iso2).toBe('GB');
    expect(standardizeCountry('IND').iso2).toBe('IN');
    expect(standardizeCountry('Deutschland').recognized).toBe(false);
  });
  it('standardises states and postal codes without guessing', () => {
    expect(standardizeState('tx', 'US')).toMatchObject({ code: 'TX', name: 'Texas' });
    expect(standardizeState('Maharashtra', 'IN').code).toBe('MH');
    expect(standardizeState('Bavaria', 'DE')).toMatchObject({ recognized: false, name: 'Bavaria' });
    expect(standardizePostal('2108', 'US').formatted).toBe('02108');
    expect(standardizePostal('k1a0b1', 'CA').formatted).toBe('K1A 0B1');
    expect(standardizePostal('sw1a1aa', 'GB').formatted).toBe('SW1A 1AA');
    expect(standardizePostal('ABC', 'US').valid).toBe(false);
  });
});

describe('company', () => {
  it('extracts root domains including multi-part suffixes', () => {
    expect(rootDomain('https://www.shop.acme.co.uk/about')).toBe('acme.co.uk');
    expect(rootDomain('jane@mail.acme.com')).toBe('acme.com');
    expect(rootDomain('not a domain')).toBeNull();
  });
  it('builds company keys that ignore legal suffixes', () => {
    expect(companyKey('Acme Corporation')).toBe(companyKey('ACME, Inc.'));
    expect(companyKey('The Smith & Sons Ltd')).toBe('smith and sons');
  });
  it('canonicalises LinkedIn URLs', () => {
    expect(standardizeLinkedIn('linkedin.com/in/Jane-Doe-123/?trk=x')).toMatchObject({ url: 'https://www.linkedin.com/in/jane-doe-123', kind: 'person' });
    expect(standardizeLinkedIn('https://uk.linkedin.com/company/acme').kind).toBe('company');
  });
  it('maps employee sizes and revenue to bands', () => {
    expect(standardizeEmployeeSize('250').value).toBe('201-500');
    expect(standardizeEmployeeSize('201 to 500').value).toBe('201-500');
    expect(standardizeEmployeeSize('10K+').value).toBe('10000+');
    expect(standardizeRevenue('$25M').value).toBe('$10M-$50M');
    expect(standardizeRevenue('1 billion').value).toBe('$1B-$10B');
    expect(standardizeRevenue('€25M').recognized).toBe(false);
  });
});

describe('job titles', () => {
  it('uses the dictionary and derives seniority and department', () => {
    expect(standardizeJobTitle('Chief Information Officer')).toMatchObject({ standard: 'CIO', seniority: 'C-Level', department: 'Information Technology', method: 'alias' });
    expect(standardizeJobTitle('VP of Information Technology').standard).toBe('VP IT');
    expect(standardizeJobTitle('Head of Information Technology')).toMatchObject({ standard: 'Head of IT', seniority: 'Head' });
    expect(standardizeJobTitle('Sr. Software Engineer')).toMatchObject({ standard: 'Senior Software Engineer', department: 'Engineering' });
  });
  it('accepts administrator aliases through rule versions', () => {
    const rules = resolveRules({ dictionaries: { titles: { aliases: { 'it boss': 'Head of IT' } } } });
    expect(standardizeJobTitle('IT Boss', rules.dictionaries.titles).standard).toBe('Head of IT');
  });
});

describe('record standardisation', () => {
  const src = {
    first_name: 'JANE', last_name: 'DOE', business_email: 'Jane.Doe@Acme.com', direct_phone: '(201) 555-0123', mobile_phone: '+44 7911 123456',
    company_name: 'ACME CORPORATION', company_website: 'acme.com', job_title: 'Chief Information Officer', country: 'usa', state: 'nj', postal_code: '7030',
  };
  const r = standardizeRecord(src, DEFAULT_DICE_RULES, { domainExists: true, mx: true });
  it('standardises without losing fields and keeps phones separate', () => {
    expect(r.values).toMatchObject({ first_name: 'Jane', last_name: 'Doe', business_email: 'jane.doe@acme.com', direct_phone: '+12015550123', mobile_phone: '+447911123456', country: 'United States', country_code: 'US', state: 'New Jersey', postal_code: '07030', job_title: 'CIO', company_domain: 'acme.com' });
    expect(r.keys.phones).toEqual(['+12015550123', '+447911123456']);
    expect(r.emailStatus).toBe('MX_AVAILABLE');
    expect(r.issues.find((i) => i.code === 'PHONE_COUNTRY_MISMATCH')?.field).toBe('mobile_phone');
  });
  it('detects formula-like cells', () => {
    expect(looksLikeFormula('=HYPERLINK("http://x")')).toBe(true);
    expect(looksLikeFormula('+1 201 555 0123')).toBe(false);
    expect(looksLikeFormula('-15')).toBe(false);
  });
});

describe('quality score', () => {
  it('explains every point and is independent of suppression/DNC', () => {
    const s = qualityScore({ first_name: 'Jane', last_name: 'Doe', direct_phone: '+12015550123', company_name: 'Acme', company_domain: 'acme.com', job_title: 'CIO', seniority: 'C-Level', department: 'IT', country: 'United States', country_code: 'US', state: 'NJ', city: 'Hoboken', postal_code: '07030', industry: 'Software', employee_size: '51-200', revenue_range: '$10M-$50M', linkedin_url: 'x' }, 'MX_AVAILABLE', 'VALID', DEFAULT_DICE_RULES.scoring);
    expect(s.total).toBe(98);
    expect(s.grade).toBe('Excellent');
    expect(s.breakdown.find((b) => b.category === 'email')!.reasons[0]).toMatch(/mailbox not verified/);
    const weak = qualityScore({ first_name: 'Jane' }, 'INVALID', 'MISSING', DEFAULT_DICE_RULES.scoring);
    expect(weak.grade).toBe('Poor');
  });
});

describe('duplicate matching', () => {
  const base = { emailNorm: null, phones: [], linkedinPerson: null, firstKey: 'jane', lastKey: 'doe', companyKey: 'acme', companyDomain: 'acme.com', jobTitle: 'CIO', countryIso2: 'US' };
  it('classifies exact identity only on email or person LinkedIn', () => {
    const m = compareRecords({ ...base, emailNorm: 'jane@acme.com' }, { ...base, emailNorm: 'jane@acme.com' });
    expect(m).toMatchObject({ exactIdentity: true, confidence: 1 });
    expect(duplicateBand(m, DEFAULT_DICE_RULES.dedupe)).toBe('auto');
  });
  it('scores a shared phone and surname as a strong candidate', () => {
    const m = compareRecords({ ...base, phones: ['+12015550123'] }, { ...base, firstKey: 'janet', phones: ['+12015550123'], companyKey: 'acme inc', companyDomain: null });
    expect(m.confidence).toBeGreaterThanOrEqual(0.9);
  });
  it('keeps two different people at the same company apart', () => {
    const m = compareRecords({ ...base, emailNorm: 'jane@acme.com' }, { ...base, firstKey: 'john', lastKey: 'smith', emailNorm: 'john@acme.com', jobTitle: 'CFO' });
    expect(duplicateBand(m, DEFAULT_DICE_RULES.dedupe)).toBe('separate');
    expect(m.conflictFields).toContain('business_email');
  });
  it('jaro-winkler behaves', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
  });
});

describe('enrichment', () => {
  it('never enriches contact identifiers and validates values', () => {
    expect(validateCandidate('business_email', 'a@b.com').ok).toBe(false);
    expect(validateCandidate('direct_phone', '+12015550123').ok).toBe(false);
    expect(validateCandidate('company_website', 'acme.com').value).toBe('https://acme.com');
    expect(validateCandidate('linkedin_url', 'https://linkedin.com/company/acme').ok).toBe(false);
  });
  it('lowers confidence for weak keys, stale data and conflicts; ranks by priority', () => {
    expect(candidateConfidence(1, { ageDays: 10, conflictsWithExisting: false, matchedOn: 'domain' })).toBe(0.9);
    expect(candidateConfidence(1, { ageDays: 400, conflictsWithExisting: true, matchedOn: 'name_company' })).toBeCloseTo(0.4725, 2);
    const now = new Date();
    const ranked = rankCandidates([
      { field: 'industry', value: 'Software', provider: 'internal_accounts', confidence: 0.99, retrievedAt: now },
      { field: 'industry', value: 'IT', provider: 'manual', confidence: 0.5, retrievedAt: now },
    ], DEFAULT_DICE_RULES.enrichment.sourcePriority);
    expect(ranked[0].provider).toBe('manual');
    expect(classifyCandidate('IT Director', 'Chief Information Officer')).toBe('conflict');
    expect(classifyCandidate(null, 'CIO')).toBe('fill_empty');
  });
});

describe('duplicate scoring with email aliases', () => {
  const base = { phones: [] as string[], companyDomain: 'northwind.test', companyKey: 'northwind', countryIso2: 'US', linkedinPerson: null };
  it('treats an initial-style alias at the same company as a review candidate', () => {
    const m = compareRecords({ ...base, emailNorm: 'john.smith@northwind.test', firstKey: 'john', lastKey: 'smith', jobTitle: 'vp of it' }, { ...base, emailNorm: 'jsmith@northwind.test', firstKey: 'jon', lastKey: 'smith', jobTitle: 'vice president it' });
    expect(m.confidence).toBeGreaterThanOrEqual(0.75);
    expect(m.conflictFields).not.toContain('business_email');
  });
  it('never rates two full-name addresses at the same company as a strong match', () => {
    const m = compareRecords({ ...base, emailNorm: 'john.smith@northwind.test', firstKey: 'john', lastKey: 'smith', jobTitle: 'cio' }, { ...base, emailNorm: 'jane.smith@northwind.test', firstKey: 'jane', lastKey: 'smith', jobTitle: 'cio' });
    expect(m.confidence).toBeLessThan(0.9);
    expect(m.conflictFields).toContain('business_email');
  });
});

describe('proper case for uniform-case text', () => {
  it('fixes all-lower and all-upper titles and cities, keeps mixed case', () => {
    expect(standardizeJobTitle('vp of it').standard).toBe('VP of IT');
    expect(standardizeJobTitle('SENIOR NETWORK ENGINEER').standard).toBe('Senior Network Engineer');
    expect(standardizeJobTitle('Head of DevOps').standard).toBe('Head of DevOps');
    expect(properCaseIfUniform('austin')).toBe('Austin');
    expect(properCaseIfUniform('NEW YORK')).toBe('New York');
    expect(properCaseIfUniform('winston-salem')).toBe('Winston-Salem');
    expect(properCaseIfUniform('São Paulo')).toBe('São Paulo');
  });
});

describe('enrichment candidate safety', () => {
  it('refuses formulas, markup and script URLs', () => {
    expect(validateCandidate('industry', '=HYPERLINK("x")').ok).toBe(false);
    expect(validateCandidate('company_description', '<img src=x onerror=alert(1)>').ok).toBe(false);
    expect(validateCandidate('company_website', 'javascript:alert(1)').ok).toBe(false);
    expect(validateCandidate('industry', 'Software').ok).toBe(true);
  });
});

