/**
 * Job title standardisation with editable dictionaries. The original title is always kept; the standard title,
 * seniority, department and function are derived values with the rule that produced them.
 */
import { cleanText, isPlaceholder, properCaseIfUniform } from './text';

export interface TitleDictionary {
  /** Exact (lower-case) title → standard title, e.g. "chief information officer" → "CIO". */
  aliases: Record<string, string>;
  /** Ordered patterns: first match wins. `pattern` is a case-insensitive regular expression source. */
  seniority: Array<{ pattern: string; value: string }>;
  department: Array<{ pattern: string; value: string }>;
  jobFunction: Array<{ pattern: string; value: string }>;
}

export const SENIORITY_LEVELS = ['C-Level', 'VP', 'Director', 'Head', 'Manager', 'Senior Individual Contributor', 'Individual Contributor', 'Entry', 'Owner / Partner'] as const;

export const DEFAULT_TITLE_DICTIONARY: TitleDictionary = {
  aliases: {
    'chief executive officer': 'CEO', 'chief information officer': 'CIO', 'chief technology officer': 'CTO', 'chief financial officer': 'CFO',
    'chief operating officer': 'COO', 'chief marketing officer': 'CMO', 'chief information security officer': 'CISO',
    'chief security officer': 'CSO', 'chief data officer': 'CDO', 'chief human resources officer': 'CHRO', 'chief people officer': 'CPO',
    'chief revenue officer': 'CRO', 'chief digital officer': 'Chief Digital Officer', 'chief product officer': 'Chief Product Officer',
    'vp of information technology': 'VP IT', 'vice president of information technology': 'VP IT', 'vice president, information technology': 'VP IT',
    'vp information technology': 'VP IT', 'vice president it': 'VP IT', 'head of information technology': 'Head of IT',
    'director of information technology': 'IT Director', 'information technology director': 'IT Director', 'director, it': 'IT Director',
    'it manager': 'IT Manager', 'information technology manager': 'IT Manager', 'manager, it': 'IT Manager',
    'vp of marketing': 'VP Marketing', 'vice president of marketing': 'VP Marketing', 'vice president, marketing': 'VP Marketing',
    'vp of sales': 'VP Sales', 'vice president of sales': 'VP Sales', 'vice president, sales': 'VP Sales',
    'human resources manager': 'HR Manager', 'hr manager': 'HR Manager', 'director of human resources': 'HR Director',
    'human resources director': 'HR Director', 'chief executive': 'CEO', 'managing director': 'Managing Director', md: 'Managing Director',
  },
  seniority: [
    { pattern: '^(c[a-z]{1,3}o|chief\\b)|\\bchief .* officer\\b', value: 'C-Level' },
    { pattern: '\\b(founder|co-founder|owner|partner|proprietor|president)\\b', value: 'Owner / Partner' },
    { pattern: '\\b(evp|svp|avp|vp|vice president)\\b', value: 'VP' },
    { pattern: '\\b(director|managing director)\\b', value: 'Director' },
    { pattern: '\\bhead of\\b|\\bhead\\b', value: 'Head' },
    { pattern: '\\b(manager|mgr|lead|supervisor)\\b', value: 'Manager' },
    { pattern: '\\b(senior|sr\\.?|principal|staff|lead)\\b', value: 'Senior Individual Contributor' },
    { pattern: '\\b(intern|trainee|graduate|junior|jr\\.?|assistant|associate)\\b', value: 'Entry' },
    { pattern: '.', value: 'Individual Contributor' },
  ],
  department: [
    { pattern: '\\b(it|information technology|cio|cto|infrastructure|network|systems|technology|devops|cloud|helpdesk)\\b', value: 'Information Technology' },
    { pattern: '\\b(security|ciso|cso|cyber|infosec)\\b', value: 'Security' },
    { pattern: '\\b(data|analytics|cdo|bi|business intelligence)\\b', value: 'Data & Analytics' },
    { pattern: '\\b(engineer|engineering|developer|software|architect)\\b', value: 'Engineering' },
    { pattern: '\\b(marketing|cmo|brand|demand generation|growth|communications)\\b', value: 'Marketing' },
    { pattern: '\\b(sales|cro|account executive|business development|bdr|sdr)\\b', value: 'Sales' },
    { pattern: '\\b(finance|cfo|accounting|controller|treasury|accounts)\\b', value: 'Finance' },
    { pattern: '\\b(hr|human resources|chro|people|talent|recruit)', value: 'Human Resources' },
    { pattern: '\\b(operations|coo|supply chain|logistics|procurement|purchasing)\\b', value: 'Operations' },
    { pattern: '\\b(legal|counsel|compliance|attorney)\\b', value: 'Legal & Compliance' },
    { pattern: '\\b(ceo|managing director|president|founder|owner|general manager)\\b', value: 'Executive Management' },
    { pattern: '\\b(product)\\b', value: 'Product' },
    { pattern: '\\b(customer success|support|service)\\b', value: 'Customer Service' },
  ],
  jobFunction: [
    { pattern: '\\b(ceo|coo|managing director|president|founder|owner|general manager)\\b', value: 'Executive' },
    { pattern: '\\b(it|information technology|cio|cto|infrastructure|network|systems|devops|cloud|security|ciso)\\b', value: 'IT' },
    { pattern: '\\b(engineer|engineering|developer|software|architect)\\b', value: 'Engineering' },
    { pattern: '\\b(marketing|cmo|brand|demand generation)\\b', value: 'Marketing' },
    { pattern: '\\b(sales|cro|business development)\\b', value: 'Sales' },
    { pattern: '\\b(finance|cfo|accounting|controller)\\b', value: 'Finance' },
    { pattern: '\\b(hr|human resources|chro|talent|recruit)', value: 'HR' },
    { pattern: '\\b(operations|supply chain|procurement)\\b', value: 'Operations' },
  ],
};

export interface TitleResult {
  original: string | null;
  standard: string | null;
  seniority: string | null;
  department: string | null;
  jobFunction: string | null;
  /** How the standard title was decided: alias, abbreviation clean-up, or kept. */
  method: 'alias' | 'cleaned' | 'kept' | null;
}

const ABBREV: Array<[RegExp, string]> = [
  [/\bsr\.?(?=\s)/gi, 'Senior'], [/\bjr\.?(?=\s)/gi, 'Junior'], [/\bmgr\b/gi, 'Manager'], [/\bdir\b\.?/gi, 'Director'],
  [/\bengr?\b\.?/gi, 'Engineer'], [/\basst\b\.?/gi, 'Assistant'], [/\bexec\b\.?/gi, 'Executive'],
];

function compile(list: Array<{ pattern: string; value: string }>) {
  return list.map((r) => ({ re: new RegExp(r.pattern, 'i'), value: r.value }));
}
const cache = new WeakMap<TitleDictionary, { seniority: ReturnType<typeof compile>; department: ReturnType<typeof compile>; jobFunction: ReturnType<typeof compile> }>();

const TITLE_ACRONYMS = ['it', 'hr', 'vp', 'svp', 'evp', 'avp', 'ceo', 'cfo', 'cto', 'cio', 'coo', 'cmo', 'ciso', 'cso', 'cpo', 'cro', 'cdo', 'gm', 'md', 'qa', 'ui', 'ux', 'erp', 'crm', 'sap', 'it/ot', 'r&d'];

export function standardizeJobTitle(input: unknown, dict: TitleDictionary = DEFAULT_TITLE_DICTIONARY): TitleResult {
  const original = cleanText(input);
  if (!original || isPlaceholder(original)) return { original, standard: null, seniority: null, department: null, jobFunction: null, method: null };
  let c = cache.get(dict);
  if (!c) {
    c = { seniority: compile(dict.seniority), department: compile(dict.department), jobFunction: compile(dict.jobFunction) };
    cache.set(dict, c);
  }
  const key = original.toLowerCase().replace(/\s+/g, ' ').replace(/[.]$/, '');
  let standard: string;
  let method: TitleResult['method'];
  if (dict.aliases[key]) {
    standard = dict.aliases[key];
    method = 'alias';
  } else {
    let s = original;
    for (const [re, rep] of ABBREV) s = s.replace(re, rep);
    if ((s === s.toUpperCase() && s.length > 5) || s === s.toLowerCase()) s = properCaseIfUniform(s, TITLE_ACRONYMS) ?? s;
    const alias = dict.aliases[s.toLowerCase()];
    standard = alias ?? s;
    method = alias ? 'alias' : s !== original ? 'cleaned' : 'kept';
  }
  const probe = `${standard} ${original}`;
  return {
    original,
    standard,
    seniority: c.seniority.find((r) => r.re.test(probe))?.value ?? null,
    department: c.department.find((r) => r.re.test(probe))?.value ?? null,
    jobFunction: c.jobFunction.find((r) => r.re.test(probe))?.value ?? null,
    method,
  };
}
