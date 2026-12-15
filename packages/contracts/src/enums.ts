/** Fixed value sets shared by the API, the database and the web app. */

export const CAMPAIGN_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'scheduled',
  'live',
  'paused',
  'delivery_complete',
  'reconciled',
  'archived',
  'cancelled',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Pending approval',
  approved: 'Approved',
  scheduled: 'Scheduled',
  live: 'Live',
  paused: 'Paused',
  delivery_complete: 'Delivery complete',
  reconciled: 'Reconciled',
  archived: 'Archived',
  cancelled: 'Cancelled',
};

/** The ten pipeline stages plus the exit stage. */
export const LEAD_STAGES = [
  'sourced',
  'enriched',
  'verified',
  'assigned',
  'engaged',
  'qualified',
  'qa',
  'validation',
  'delivery',
  'client_review',
  'closed',
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  sourced: 'Sourced',
  enriched: 'Enriched',
  verified: 'Verified',
  assigned: 'Assigned',
  engaged: 'Engaged',
  qualified: 'Qualified',
  qa: 'QA',
  validation: 'Validation',
  delivery: 'Ready for delivery',
  client_review: 'Client review',
  closed: 'Closed',
};

export const STAGE_STATUSES = ['pending', 'in_progress', 'passed', 'failed', 'rework', 'on_hold'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export const DISPOSITIONS = [
  'no_answer',
  'busy',
  'invalid_number',
  'voicemail',
  'callback',
  'interested',
  'not_interested',
  'qualified',
  'disqualified',
  'do_not_contact',
] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

export const DISPOSITION_LABELS: Record<Disposition, string> = {
  no_answer: 'No answer',
  busy: 'Busy',
  invalid_number: 'Invalid number',
  voicemail: 'Voicemail',
  callback: 'Callback',
  interested: 'Interested',
  not_interested: 'Not interested',
  qualified: 'Qualified',
  disqualified: 'Disqualified',
  do_not_contact: 'Do not contact',
};

/**
 * @deprecated Campaign types are a configurable per-tenant catalogue (`campaign_types` table, `DEFAULT_CAMPAIGN_TYPES`).
 * Kept only so historical codes and older integrations keep their meaning.
 */
export const CAMPAIGN_TYPES = [
  'content_syndication',
  'email_marketing',
  'lead_generation',
  'telemarketing',
  'appointment_setting',
  'mql',
  'sql',
  'sales_qualified_opportunity',
  'abm',
  'abx',
  'intent_based',
  'multi_touch',
  'custom',
] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const CAMPAIGN_TYPE_LABELS: Record<CampaignType, string> = {
  content_syndication: 'Content Syndication',
  email_marketing: 'Email Marketing',
  lead_generation: 'Lead Generation',
  telemarketing: 'Telemarketing',
  appointment_setting: 'Appointment Setting',
  mql: 'MQL Generation',
  sql: 'SQL Generation',
  sales_qualified_opportunity: 'Sales Qualified Opportunities',
  abm: 'ABM',
  abx: 'ABX',
  intent_based: 'Intent-Based',
  multi_touch: 'Multi-Touch',
  custom: 'Custom',
};

export const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const DELIVERY_FREQUENCIES = ['daily', 'twice_weekly', 'weekly', 'biweekly', 'monthly', 'on_demand'] as const;
export const BILLING_MODELS = ['cpl', 'fixed_fee', 'retainer', 'hybrid'] as const;

export const FIELD_REQUIREMENTS = ['required', 'optional', 'not_required', 'conditional'] as const;
export type FieldRequirement = (typeof FIELD_REQUIREMENTS)[number];

export const DOCUMENT_CATEGORIES = [
  'campaign_brief',
  'statement_of_work',
  'client_contract',
  'target_account_list',
  'suppression_list',
  'exclusion_list',
  'audience_requirements',
  'survey_script',
  'content_asset',
  'email_template',
  'call_script',
  'lead_delivery_template',
  'client_feedback',
  'quality_guidelines',
  'other',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/** Categories treated as sensitive: need `documents.sensitive` to open. */
export const SENSITIVE_DOCUMENT_CATEGORIES: DocumentCategory[] = ['statement_of_work', 'client_contract'];

export const ASSET_TYPES = [
  'whitepaper',
  'ebook',
  'webinar',
  'case_study',
  'report',
  'brochure',
  'research_paper',
  'video',
  'landing_page',
  'survey',
  'custom',
] as const;

export const QUESTION_TYPES = ['single_select', 'multi_select', 'dropdown', 'free_text', 'numeric', 'yes_no', 'rating'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const ALLOCATION_MODELS = ['equal', 'percentage', 'quantity', 'performance', 'manual', 'rule'] as const;
export type AllocationModel = (typeof ALLOCATION_MODELS)[number];

export const QA_DECISIONS = ['approved', 'rejected', 'rework', 'escalated'] as const;
export type QaDecision = (typeof QA_DECISIONS)[number];

export const QA_CHECKLIST = [
  { key: 'correct_contact', label: 'Correct contact' },
  { key: 'correct_company', label: 'Correct company' },
  { key: 'valid_business_email', label: 'Valid business email' },
  { key: 'valid_job_title', label: 'Valid job title' },
  { key: 'valid_phone', label: 'Valid phone number' },
  { key: 'direct_dial', label: 'Direct dial available' },
  { key: 'correct_geography', label: 'Correct geography' },
  { key: 'qualification_met', label: 'Qualification criteria met' },
  { key: 'survey_completed', label: 'Survey completed' },
  { key: 'answers_consistent', label: 'Answers consistent' },
  { key: 'recording_available', label: 'Call recording available' },
  { key: 'consent_captured', label: 'Consent captured' },
  { key: 'duplicate_check', label: 'Duplicate check passed' },
  { key: 'client_requirements', label: 'Client requirements met' },
] as const;
export const QA_RESULTS = ['pass', 'fail', 'na'] as const;

export const VALIDATION_DECISIONS = ['approved', 'rejected', 'send_back'] as const;

export const REJECTION_REASONS = [
  { code: 'wrong_title', label: 'Job title outside target' },
  { code: 'wrong_geo', label: 'Outside target geography' },
  { code: 'wrong_company_size', label: 'Company size outside target' },
  { code: 'wrong_industry', label: 'Industry outside target' },
  { code: 'invalid_email', label: 'Invalid or bounced email' },
  { code: 'invalid_phone', label: 'Invalid phone' },
  { code: 'duplicate', label: 'Duplicate' },
  { code: 'suppressed', label: 'On client suppression list' },
  { code: 'not_tal', label: 'Not on target account list' },
  { code: 'no_consent', label: 'Consent missing' },
  { code: 'other', label: 'Other' },
] as const;

export const BATCH_STATUSES = ['draft', 'pending_approval', 'released', 'voided'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const CLOSE_REASONS = [
  'failed_verification',
  'not_interested',
  'disqualified',
  'do_not_contact',
  'invalid_number',
  'qa_rejected',
  'validation_rejected',
  'duplicate',
  'suppressed',
  'other',
] as const;

export const LEAD_SOURCES = [
  'quore_database',
  'healthmatics',
  'hrmatics',
  'cfomatics',
  'cybersentry360',
  'itmaticsnews',
  'partner',
  'telemarketing',
  'client_provided',
  'other',
] as const;
