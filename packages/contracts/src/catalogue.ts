import { z } from 'zod';

/**
 * Configurable campaign classification: campaign types (what is delivered) and qualification models (how a lead
 * is qualified). Both are per-tenant catalogue tables; the lists below only seed a new tenant and can be changed by
 * administrators without code changes.
 */

export const QUALIFICATION_FRAMEWORKS = ['mql', 'sql', 'sal', 'bant', 'appointment', 'content', 'abm', 'custom'] as const;
export type QualificationFramework = (typeof QUALIFICATION_FRAMEWORKS)[number];

export const COMPONENT_REQUIREMENTS = ['mandatory', 'optional', 'conditional'] as const;
export type ComponentRequirement = (typeof COMPONENT_REQUIREMENTS)[number];

/** Field requirements a campaign type can impose at campaign creation and go-live. */
export const TYPE_FIELD_KEYS = ['endClient', 'insertionOrder', 'advertiserReference', 'asset', 'qualificationModel'] as const;
export type TypeFieldKey = (typeof TYPE_FIELD_KEYS)[number];
export const TYPE_FIELD_LABELS: Record<TypeFieldKey, string> = {
  endClient: 'End client',
  insertionOrder: 'Insertion order',
  advertiserReference: 'Advertiser campaign reference',
  asset: 'Approved content asset before go-live',
  qualificationModel: 'Qualification model',
};

const code = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use 2–40 lower-case letters, digits or underscores, starting with a letter');

export const qualificationComponentSchema = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(80),
  requirement: z.enum(COMPONENT_REQUIREMENTS),
  condition: z.string().trim().max(300).optional().nullable(),
  guidance: z.string().trim().max(500).optional().nullable(),
});
export type QualificationComponent = z.infer<typeof qualificationComponentSchema>;

export const qualificationModelSchema = z
  .object({
    code,
    label: z.string().trim().min(2).max(80),
    description: z.string().trim().max(1000).optional().nullable(),
    framework: z.enum(QUALIFICATION_FRAMEWORKS),
    components: z.array(qualificationComponentSchema).max(30).default([]),
    position: z.coerce.number().int().min(0).max(10000).default(100),
    active: z.boolean().default(true),
  })
  .refine((m) => new Set(m.components.map((c) => c.key)).size === m.components.length, { message: 'Component keys must be unique', path: ['components'] })
  .refine((m) => m.components.every((c) => c.requirement !== 'conditional' || !!c.condition), { message: 'A conditional component needs its condition', path: ['components'] });

export const campaignTypeSchema = z.object({
  code,
  label: z.string().trim().min(2).max(80),
  description: z.string().trim().max(1000).optional().nullable(),
  position: z.coerce.number().int().min(0).max(10000).default(100),
  active: z.boolean().default(true),
  defaultQualificationModelId: z.string().uuid().optional().nullable(),
  /** Lead stages for campaigns of this type; empty = the standard workflow. */
  workflow: z.array(z.string()).max(12).default([]),
  fieldRequirements: z.record(z.enum(TYPE_FIELD_KEYS), z.enum(['required', 'optional'])).default({}),
});

export const catalogueReorderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

type SeedModel = { code: string; label: string; framework: QualificationFramework; description: string; components: QualificationComponent[] };
const bant = (req: Partial<Record<'budget' | 'authority' | 'need' | 'timeline', ComponentRequirement>>): QualificationComponent[] => [
  { key: 'budget', label: 'Budget', requirement: req.budget ?? 'mandatory', guidance: 'Budget allocated or available for the solution' },
  { key: 'authority', label: 'Authority', requirement: req.authority ?? 'mandatory', guidance: 'Decision maker or confirmed influencer' },
  { key: 'need', label: 'Need', requirement: req.need ?? 'mandatory', guidance: 'Confirmed business need the solution addresses' },
  { key: 'timeline', label: 'Timeline', requirement: req.timeline ?? 'mandatory', guidance: 'Purchase or evaluation timeframe' },
];

export const DEFAULT_QUALIFICATION_MODELS: SeedModel[] = [
  { code: 'mql', label: 'MQL', framework: 'mql', description: 'Marketing-qualified: fits the target profile and engaged with the campaign.', components: [
    { key: 'profile_fit', label: 'Target profile fit', requirement: 'mandatory' },
    { key: 'engagement', label: 'Engagement with campaign content', requirement: 'mandatory' },
    { key: 'interest', label: 'Expressed interest', requirement: 'optional' },
  ] },
  { code: 'sql', label: 'SQL', framework: 'sql', description: 'Sales-qualified: confirmed need and interest in a sales conversation.', components: [
    { key: 'profile_fit', label: 'Target profile fit', requirement: 'mandatory' },
    { key: 'need', label: 'Confirmed need', requirement: 'mandatory' },
    { key: 'sales_interest', label: 'Agrees to a sales follow-up', requirement: 'mandatory' },
  ] },
  { code: 'sal', label: 'SAL', framework: 'sal', description: 'Sales-accepted: the advertiser\'s sales team accepted the lead.', components: [
    { key: 'sql_criteria', label: 'Meets SQL criteria', requirement: 'mandatory' },
    { key: 'sales_acceptance', label: 'Accepted by advertiser sales', requirement: 'mandatory' },
  ] },
  { code: 'bant', label: 'BANT', framework: 'bant', description: 'Budget, Authority, Need and Timeline all confirmed.', components: bant({}) },
  { code: 'bant_need', label: 'BANT + Need', framework: 'bant', description: 'Need must be confirmed; the other BANT components are recorded when available.', components: bant({ budget: 'optional', authority: 'optional', timeline: 'optional' }) },
  { code: 'bant_authority', label: 'BANT + Authority', framework: 'bant', description: 'Authority must be confirmed; the other BANT components are recorded when available.', components: bant({ budget: 'optional', need: 'optional', timeline: 'optional' }) },
  { code: 'appointment_qualified', label: 'Appointment Qualified', framework: 'appointment', description: 'A meeting is accepted by the prospect and meets the acceptance criteria.', components: [
    { key: 'meeting_accepted', label: 'Meeting accepted by prospect', requirement: 'mandatory' },
    { key: 'meeting_details', label: 'Date, time and attendees confirmed', requirement: 'mandatory' },
    { key: 'need', label: 'Need discussed', requirement: 'optional' },
  ] },
  { code: 'custom', label: 'Custom', framework: 'custom', description: 'Criteria defined per campaign in its specification.', components: [] },
];

type SeedType = { code: string; label: string; description: string; model?: string; fieldRequirements?: Partial<Record<TypeFieldKey, 'required' | 'optional'>> };
/** The first 13 are the historical fixed enum values with their original labels (historical campaigns keep them). */
export const DEFAULT_CAMPAIGN_TYPES: SeedType[] = [
  { code: 'content_syndication', label: 'Content Syndication', description: 'Leads generated by distributing advertiser content.', fieldRequirements: { asset: 'required' } },
  { code: 'email_marketing', label: 'Email Marketing', description: 'Leads from email programmes.' },
  { code: 'lead_generation', label: 'Lead Generation', description: 'General lead generation to a target profile.' },
  { code: 'telemarketing', label: 'Telemarketing', description: 'Outbound calling programmes.' },
  { code: 'appointment_setting', label: 'Appointment Setting', description: 'Meetings booked for the advertiser\'s sales team.', model: 'appointment_qualified' },
  { code: 'mql', label: 'MQL Generation', description: 'Marketing-qualified leads.', model: 'mql' },
  { code: 'sql', label: 'SQL Generation', description: 'Sales-qualified leads.', model: 'sql' },
  { code: 'sales_qualified_opportunity', label: 'Sales Qualified Opportunities', description: 'Opportunities accepted by sales.', model: 'sal' },
  { code: 'abm', label: 'ABM', description: 'Account-based marketing to a target account list.' },
  { code: 'abx', label: 'ABX', description: 'Account-based experience programmes.' },
  { code: 'intent_based', label: 'Intent-Based', description: 'Accounts showing buying intent.' },
  { code: 'multi_touch', label: 'Multi-Touch', description: 'Several content touchpoints per lead.', fieldRequirements: { asset: 'required' } },
  { code: 'custom', label: 'Custom', description: 'Defined per campaign.' },
  { code: 'sal', label: 'SAL', description: 'Sales-accepted leads.', model: 'sal' },
  { code: 'bant', label: 'BANT', description: 'Leads qualified on budget, authority, need and timeline.', model: 'bant', fieldRequirements: { qualificationModel: 'required' } },
  { code: 'bant_qualified', label: 'BANT Qualified', description: 'Fully BANT-qualified leads.', model: 'bant', fieldRequirements: { qualificationModel: 'required' } },
  { code: 'mql_bant', label: 'MQL + BANT', description: 'Marketing-qualified with BANT confirmation.', model: 'bant' },
  { code: 'sql_bant', label: 'SQL + BANT', description: 'Sales-qualified with BANT confirmation.', model: 'bant' },
  { code: 'opportunity_generation', label: 'Opportunity Generation', description: 'Qualified opportunities for the advertiser\'s pipeline.', model: 'sql' },
];
