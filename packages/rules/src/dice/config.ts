/** Versioned DICE rule-set content. Stored as a document in data_rule_versions; this is the default. */
import { DEFAULT_INDUSTRY_ALIASES } from './company';
import { DEFAULT_TITLE_DICTIONARY, TitleDictionary } from './jobtitle';

export interface DiceRules {
  checks: {
    names: boolean;
    email: boolean;
    emailDns: boolean;
    phone: boolean;
    country: boolean;
    state: boolean;
    postal: boolean;
    company: boolean;
    website: boolean;
    linkedin: boolean;
    jobTitle: boolean;
    employeeSize: boolean;
    revenue: boolean;
    industry: boolean;
    /** Reject free-mail addresses as a quality issue (warning only; not an eligibility gate). */
    flagFreeMail: boolean;
  };
  dedupe: {
    /** Exact email or person-LinkedIn matches are classified automatically (never merged automatically). */
    autoClassifyExact: boolean;
    strongMin: number;
    reviewMin: number;
    /** Also look for matches among existing contacts in the tenant, not only inside the project. */
    includeExistingContacts: boolean;
  };
  scoring: {
    weights: { email: number; phone: number; contact: number; company: number; title: number; location: number };
    grades: { excellent: number; good: number; needsImprovement: number };
    /** Minimum score for campaign readiness (eligibility and QC approval are required as well). */
    campaignReadyMin: number;
  };
  requiredFields: string[];
  enrichment: {
    /** When true every candidate value needs a reviewer's approval before it changes the record. */
    requireApproval: boolean;
    /** Candidates at or above this confidence that fill an EMPTY field may be auto-approved when requireApproval is false. */
    autoApproveMinConfidence: number;
    /** Highest priority first. Used to order candidates and to resolve conflicts between providers. */
    sourcePriority: string[];
  };
  dictionaries: {
    titles: TitleDictionary;
    industries: Record<string, string>;
  };
}

export const DEFAULT_DICE_RULES: DiceRules = {
  checks: {
    names: true, email: true, emailDns: true, phone: true, country: true, state: true, postal: true, company: true, website: true,
    linkedin: true, jobTitle: true, employeeSize: true, revenue: true, industry: true, flagFreeMail: true,
  },
  dedupe: { autoClassifyExact: true, strongMin: 0.9, reviewMin: 0.75, includeExistingContacts: true },
  scoring: {
    weights: { email: 25, phone: 25, contact: 15, company: 15, title: 10, location: 10 },
    grades: { excellent: 90, good: 75, needsImprovement: 50 },
    campaignReadyMin: 50,
  },
  requiredFields: ['first_name', 'last_name', 'business_email', 'job_title', 'company_name', 'country'],
  enrichment: { requireApproval: true, autoApproveMinConfidence: 0.95, sourcePriority: ['manual', 'customer_file', 'internal_contacts', 'internal_accounts'] },
  dictionaries: { titles: DEFAULT_TITLE_DICTIONARY, industries: DEFAULT_INDUSTRY_ALIASES },
};

/** Deep-merges a partial rule document over the defaults so older versions keep working when new keys appear. */
export function resolveRules(partial: unknown): DiceRules {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<DiceRules>;
  return {
    checks: { ...DEFAULT_DICE_RULES.checks, ...(p.checks ?? {}) },
    dedupe: { ...DEFAULT_DICE_RULES.dedupe, ...(p.dedupe ?? {}) },
    scoring: {
      ...DEFAULT_DICE_RULES.scoring,
      ...(p.scoring ?? {}),
      weights: { ...DEFAULT_DICE_RULES.scoring.weights, ...(p.scoring?.weights ?? {}) },
      grades: { ...DEFAULT_DICE_RULES.scoring.grades, ...(p.scoring?.grades ?? {}) },
    },
    requiredFields: p.requiredFields ?? DEFAULT_DICE_RULES.requiredFields,
    enrichment: { ...DEFAULT_DICE_RULES.enrichment, ...(p.enrichment ?? {}) },
    dictionaries: {
      titles: {
        aliases: { ...DEFAULT_TITLE_DICTIONARY.aliases, ...(p.dictionaries?.titles?.aliases ?? {}) },
        seniority: p.dictionaries?.titles?.seniority ?? DEFAULT_TITLE_DICTIONARY.seniority,
        department: p.dictionaries?.titles?.department ?? DEFAULT_TITLE_DICTIONARY.department,
        jobFunction: p.dictionaries?.titles?.jobFunction ?? DEFAULT_TITLE_DICTIONARY.jobFunction,
      },
      industries: { ...DEFAULT_INDUSTRY_ALIASES, ...(p.dictionaries?.industries ?? {}) },
    },
  };
}
