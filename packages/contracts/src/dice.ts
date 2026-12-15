/** Data Intelligence, Cleansing & Enrichment (DICE): shared enums and request schemas. */
import { z } from 'zod';

export const DATA_RECORD_STATES = [
  'IMPORTED', 'PROFILED', 'CLEANSING', 'VALIDATING', 'ENRICHMENT_PENDING', 'ENRICHING', 'SCREENING', 'NEEDS_QC', 'APPROVED', 'REJECTED',
  'BLOCKED', 'EXPORT_READY', 'EXPORTED', 'FAILED', 'MERGED', 'PROMOTED',
] as const;
export type DataRecordState = (typeof DATA_RECORD_STATES)[number];

export const DATA_IMPORT_STATUSES = ['uploaded', 'parsing', 'parsed', 'failed', 'cancelled'] as const;
export const DATA_JOB_TYPES = ['import', 'profile', 'cleanse', 'validate', 'deduplicate', 'enrich', 'screen', 'score', 'export', 'promote'] as const;
export type DataJobType = (typeof DATA_JOB_TYPES)[number];
export const DATA_JOB_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'dead'] as const;
export type DataJobStatus = (typeof DATA_JOB_STATUSES)[number];

/** BullMQ queue per stage, so each can scale and be throttled on its own. */
export const DATA_QUEUES: Record<DataJobType, string> = {
  import: 'data-imports', profile: 'data-profiling', cleanse: 'data-cleansing', validate: 'data-validation', deduplicate: 'data-deduplication',
  enrich: 'data-enrichment', screen: 'data-screening', score: 'data-cleansing', export: 'data-exports', promote: 'data-exports',
};

export const SCREENING_STAGES = ['import', 'cleansing', 'post_enrichment', 'pre_qc', 'pre_allocation', 'pre_delivery', 'pre_call', 'manual'] as const;
export type ScreeningStage = (typeof SCREENING_STAGES)[number];
export const SCREENING_RESULTS = ['clear', 'suppressed', 'dnc', 'blocked', 'error', 'unscreened'] as const;
export type ScreeningResult = (typeof SCREENING_RESULTS)[number];

export const DUPLICATE_RESOLUTIONS = ['duplicate', 'keep_separate', 'merged', 'linked', 'rejected_match', 'escalated'] as const;
export const QC_DECISIONS = ['approve', 'reject', 'request_correction', 'escalate', 'unresolved'] as const;
export type QcDecision = (typeof QC_DECISIONS)[number];

export const DNC_SOURCES = ['call_opt_out', 'client_list', 'national_registry', 'internal_request', 'email_unsubscribe', 'legal_request'] as const;
export const VAULT_SCOPES = ['global', 'client', 'campaign'] as const;

const id = z.string().uuid();
const optId = id.optional().nullable();

export const dataProjectCreateSchema = z.object({
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  workflow: z.enum(['standalone', 'campaign']).default('standalone'),
  clientId: optId,
  campaignId: optId,
  ruleVersionId: optId,
});
export const dataProjectUpdateSchema = dataProjectCreateSchema.partial().omit({ workflow: true });

export const dataImportMapSchema = z.object({
  mapping: z.record(z.string(), z.string()).refine((m) => Object.keys(m).length > 0, 'Map at least one column'),
  /** Source header → custom field name (kept in the record's extra fields). */
  customFields: z.record(z.string(), z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)).optional(),
  sheetName: z.string().max(100).optional(),
  saveTemplate: z.object({ name: z.string().trim().min(2).max(80), clientId: optId }).optional(),
});

export const dataJobCreateSchema = z.object({
  projectId: id,
  type: z.enum(['profile', 'cleanse', 'validate', 'deduplicate', 'enrich', 'screen', 'score']),
  importId: optId,
  options: z.record(z.string(), z.unknown()).optional(),
});

export const dataRecordListSchema = z.object({
  projectId: id.optional(),
  importId: id.optional(),
  state: z.string().optional(),
  emailStatus: z.string().optional(),
  phoneStatus: z.string().optional(),
  screening: z.string().optional(),
  grade: z.string().optional(),
  issue: z.string().optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const duplicateResolveSchema = z.object({
  groupId: id,
  resolution: z.enum(['duplicate', 'keep_separate', 'linked', 'rejected_match', 'escalated']),
  /** For 'duplicate'/'linked': the record that stays; others point to it. */
  survivorRecordId: optId,
  note: z.string().trim().max(1000).optional(),
});
export const duplicateMergeSchema = z.object({
  groupId: id,
  survivorRecordId: id,
  /** Field → record id whose value the survivor takes. Unlisted fields keep the survivor's value. */
  fieldChoices: z.record(z.string(), id).default({}),
  note: z.string().trim().max(1000).optional(),
});

export const enrichmentRunSchema = z.object({
  projectId: id,
  providers: z.array(z.string()).min(1).max(10),
  fields: z.array(z.string()).min(1).max(30),
  onlyMissing: z.boolean().default(true),
  recordIds: z.array(id).max(10000).optional(),
});
export const enrichmentDecisionSchema = z.object({
  resultIds: z.array(id).min(1).max(1000),
  note: z.string().trim().max(500).optional(),
});
export const manualEnrichmentSchema = z.object({
  recordId: id,
  field: z.string().min(2).max(60),
  value: z.string().trim().min(1).max(500),
  sourceRef: z.string().trim().max(500).optional(),
});

export const screeningRunSchema = z.object({ projectId: id, recordIds: z.array(id).max(10000).optional() });

export const qcDecisionSchema = z.object({
  recordIds: z.array(id).min(1).max(5000),
  comment: z.string().trim().max(2000).optional(),
  reason: z.string().trim().max(200).optional(),
  /** Field-level approval: correction ids to approve or reject alongside the record decision. */
  approveCorrectionIds: z.array(id).optional(),
  rejectCorrectionIds: z.array(id).optional(),
  /** Required for batch approval: the reviewer confirms having seen this many exceptions. */
  acknowledgedExceptions: z.number().int().min(0).optional(),
});
export const correctionCreateSchema = z.object({
  recordId: id,
  field: z.string().min(2).max(60),
  value: z.string().trim().max(500).nullable(),
  reason: z.string().trim().max(500).optional(),
});

export const exportCreateSchema = z.object({
  projectId: id,
  format: z.enum(['csv', 'xlsx']).default('csv'),
  scope: z.enum(['approved', 'export_ready', 'all_clean']).default('approved'),
  includeRaw: z.boolean().default(false),
});
export const promoteSchema = z.object({
  projectId: id,
  campaignId: optId,
  recordIds: z.array(id).max(10000).optional(),
});

export const dncEntrySchema = z.object({
  value: z.string().trim().min(3).max(320),
  kind: z.enum(['phone', 'email']).optional(),
  country: z.string().length(2).optional().nullable(),
  scope: z.enum(VAULT_SCOPES).default('global'),
  clientId: optId,
  campaignId: optId,
  source: z.enum(DNC_SOURCES).default('internal_request'),
  jurisdiction: z.string().trim().max(60).optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
});
export const dncDeactivateSchema = z.object({ reason: z.string().trim().min(10).max(500) });

export const ruleVersionCreateSchema = z.object({
  ruleSetId: optId,
  name: z.string().trim().min(2).max(80).optional(),
  content: z.record(z.string(), z.unknown()),
  note: z.string().trim().max(500).optional(),
});

export const providerUpsertSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['internal_contacts', 'internal_accounts', 'customer_file', 'manual', 'http_adapter', 'ai_ollama']),
  enabled: z.boolean(),
  priority: z.number().int().min(0).max(100).default(50),
  dailyLimit: z.number().int().min(0).max(10_000_000).nullable().optional(),
  perProjectLimit: z.number().int().min(0).max(10_000_000).nullable().optional(),
  sendsPersonalData: z.boolean().default(false),
  dataProcessingNote: z.string().trim().max(2000).optional().nullable(),
  config: z.record(z.string(), z.unknown()).default({}),
  /** Write-only; stored encrypted, never returned. */
  credential: z.string().max(4000).optional(),
});
