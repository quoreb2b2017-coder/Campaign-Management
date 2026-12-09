import { z } from 'zod';
import {
  ALLOCATION_MODELS,
  ASSET_TYPES,
  BILLING_MODELS,
  CAMPAIGN_TYPES,
  DELIVERY_FREQUENCIES,
  DISPOSITIONS,
  DOCUMENT_CATEGORIES,
  FIELD_REQUIREMENTS,
  LEAD_SOURCES,
  PRIORITIES,
  QA_CHECKLIST,
  QA_DECISIONS,
  QA_RESULTS,
  QUESTION_TYPES,
  REJECTION_REASONS,
  VALIDATION_DECISIONS,
} from './enums';
import { SCOPES } from './permissions';

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const optionalText = z.string().trim().max(2000).optional().nullable();

/* ---------- Common ---------- */

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(60).optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/* ---------- Auth ---------- */

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12, 'At least 12 characters').max(200),
});

/* ---------- Admin ---------- */

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  fullName: z.string().trim().min(2).max(120),
  employeeCode: z.string().trim().min(1).max(40),
  password: z.string().min(12, 'At least 12 characters').max(200),
  departmentId: uuid.optional().nullable(),
  roleIds: z.array(uuid).min(1, 'Pick at least one role'),
  teamIds: z.array(uuid).default([]),
});

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  employeeCode: z.string().trim().min(1).max(40).optional(),
  departmentId: uuid.optional().nullable(),
  roleIds: z.array(uuid).min(1).optional(),
  teamIds: z.array(uuid).optional(),
  isActive: z.boolean().optional(),
});

export const resetPasswordSchema = z.object({ password: z.string().min(12).max(200) });

export const roleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().nullable(),
  cloneFromRoleId: uuid.optional(),
});

export const rolePermissionsSchema = z.object({
  grants: z.array(z.object({ key: z.string(), scope: z.enum(SCOPES) })),
});

export const teamSchema = z.object({
  name: z.string().trim().min(2).max(80),
  departmentId: uuid.optional().nullable(),
  leaderId: uuid.optional().nullable(),
  memberIds: z.array(uuid).default([]),
});

export const departmentSchema = z.object({ name: z.string().trim().min(2).max(80) });

export const settingsSchema = z.object({
  exportRowLimit: z.coerce.number().int().min(50).max(100000),
  sessionTimeoutMinutes: z.coerce.number().int().min(15).max(1440),
  contactFatigueDays: z.coerce.number().int().min(0).max(365),
  qaSlaHours: z.coerce.number().int().min(1).max(240),
  callingWindowStart: z.string().regex(/^\d{2}:\d{2}$/),
  callingWindowEnd: z.string().regex(/^\d{2}:\d{2}$/),
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  exportRowLimit: 500,
  sessionTimeoutMinutes: 480,
  contactFatigueDays: 90,
  qaSlaHours: 24,
  callingWindowStart: '09:00',
  callingWindowEnd: '18:00',
};

/* ---------- Clients ---------- */

export const clientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  website: z.string().trim().max(200).optional().nullable(),
  industry: z.string().trim().max(120).optional().nullable(),
  country: z.string().trim().max(80).optional().nullable(),
  accountManagerId: uuid.optional().nullable(),
  billingEmail: z.string().trim().email().optional().nullable().or(z.literal('')),
  notes: optionalText,
  status: z.enum(['active', 'inactive']).default('active'),
});

export const insertionOrderSchema = z.object({
  ioNumber: z.string().trim().min(1).max(60),
  contractedQuantity: z.coerce.number().int().positive(),
  cpl: z.coerce.number().min(0),
  currency: z.string().length(3).default('USD'),
  paymentTerms: z.string().trim().max(120).optional().nullable(),
  startsOn: isoDate.optional().nullable(),
  endsOn: isoDate.optional().nullable(),
});

/* ---------- Campaigns ---------- */

const listOf = z.array(z.string().trim().min(1).max(160)).default([]);

export const campaignBasicsSchema = z.object({
  name: z.string().trim().min(3).max(200),
  clientId: uuid,
  insertionOrderId: uuid.optional().nullable(),
  externalCampaignId: z.string().trim().max(80).optional().nullable(),
  type: z.enum(CAMPAIGN_TYPES),
  category: z.string().trim().max(80).optional().nullable(),
  priority: z.enum(PRIORITIES).default('normal'),
  ownerId: uuid.optional().nullable(),
  accountManagerId: uuid.optional().nullable(),
  campaignManagerId: uuid.optional().nullable(),
  operationsManagerId: uuid.optional().nullable(),
  startsOn: isoDate,
  endsOn: isoDate,
  firstDeliveryOn: isoDate.optional().nullable(),
  deliveryFrequency: z.enum(DELIVERY_FREQUENCIES).default('weekly'),
  timezone: z.string().min(2).max(60).default('America/Chicago'),
  targetCountries: listOf,
  targetRegions: listOf,
  targetIndustries: listOf,
  targetJobFunctions: listOf,
  targetSeniority: listOf,
  targetCompanySizes: listOf,
  targetJobTitles: listOf,
  description: optionalText,
});

export const campaignCommercialSchema = z.object({
  targetQuantity: z.coerce.number().int().positive(),
  contractedQuantity: z.coerce.number().int().positive().optional().nullable(),
  cpl: z.coerce.number().min(0),
  budget: z.coerce.number().min(0).optional().nullable(),
  currency: z.string().length(3).default('USD'),
  billingModel: z.enum(BILLING_MODELS).default('cpl'),
  paymentTerms: z.string().trim().max(120).optional().nullable(),
  dailyCap: z.coerce.number().int().positive().optional().nullable(),
  weeklyCap: z.coerce.number().int().positive().optional().nullable(),
  monthlyCap: z.coerce.number().int().positive().optional().nullable(),
  weekendDelivery: z.boolean().default(false),
  clientApprovalRequired: z.boolean().default(false),
  leadApprovalRequired: z.boolean().default(true),
  duplicatePolicy: z.string().trim().max(500).optional().nullable(),
  replacementPolicy: z.string().trim().max(500).optional().nullable(),
  rejectionWindowDays: z.coerce.number().int().min(0).max(120).default(14),
});

export const campaignCreateSchema = campaignBasicsSchema
  .merge(campaignCommercialSchema)
  .refine((v) => v.endsOn >= v.startsOn, { message: 'End date must be on or after the start date', path: ['endsOn'] });

export const campaignUpdateSchema = campaignBasicsSchema.merge(campaignCommercialSchema).partial();

export const specSchema = z.object({
  leadFields: z.record(z.string(), z.enum(FIELD_REQUIREMENTS)),
  qualification: z.object({
    minimumSeniority: z.string().max(80).optional().nullable(),
    minimumCompanySize: z.string().max(80).optional().nullable(),
    requiredIndustries: listOf,
    requiredJobFunctions: listOf,
    requiredJobTitles: listOf,
    requiredBuyingIntent: z.string().max(300).optional().nullable(),
    requiredBusinessNeed: z.string().max(300).optional().nullable(),
    disqualificationConditions: z.string().max(1000).optional().nullable(),
    scoreThreshold: z.coerce.number().min(0).max(100).optional().nullable(),
  }),
  validation: z.object({
    businessEmail: z.boolean().default(true),
    domain: z.boolean().default(true),
    telephone: z.boolean().default(false),
    directDialRequired: z.boolean().default(false),
    companyVerification: z.boolean().default(true),
    jobTitleVerification: z.boolean().default(true),
    linkedinVerification: z.boolean().default(false),
    duplicateChecking: z.boolean().default(true),
    geographyValidation: z.boolean().default(true),
    consentValidation: z.boolean().default(false),
    manualQaRequired: z.boolean().default(true),
    callRecordingRequired: z.boolean().default(false),
  }),
  operational: z.object({
    oneContactPerOrganization: z.boolean().default(false),
    maxContactsPerAccount: z.coerce.number().int().positive().optional().nullable(),
    talEnforcement: z.boolean().default(false),
    suppressionEnforcement: z.boolean().default(true),
    exclusionDomainEnforcement: z.boolean().default(true),
    reportingFrequency: z.string().max(60).optional().nullable(),
  }),
  changeNote: z.string().trim().max(500).optional().nullable(),
});
export type SpecInput = z.infer<typeof specSchema>;

export const lifecycleActionSchema = z.object({ reason: z.string().trim().max(1000).optional() });

export const assetSchema = z.object({
  name: z.string().trim().min(2).max(160),
  type: z.enum(ASSET_TYPES),
  url: z.string().trim().max(500).optional().nullable(),
  title: z.string().trim().max(200).optional().nullable(),
  description: optionalText,
  touchpointNumber: z.coerce.number().int().min(1).max(50).default(1),
  activatesOn: isoDate.optional().nullable(),
  expiresOn: isoDate.optional().nullable(),
  approvalStatus: z.enum(['pending', 'approved', 'rejected']).default('pending'),
});

export const questionSchema = z.object({
  text: z.string().trim().min(3).max(500),
  type: z.enum(QUESTION_TYPES),
  options: z.array(z.string().trim().min(1).max(200)).default([]),
  mandatory: z.boolean().default(false),
  weight: z.coerce.number().min(0).max(100).default(0),
  disqualifyOn: z.array(z.string()).default([]),
  touchpointNumber: z.coerce.number().int().min(1).max(50).default(1),
  displayOrder: z.coerce.number().int().min(0).default(0),
});

export const documentUploadSchema = z.object({
  category: z.enum(DOCUMENT_CATEGORIES),
  title: z.string().trim().min(2).max(200),
  expiresOn: isoDate.optional().nullable(),
});

/* ---------- Distribution ---------- */

export const allocationTargetSchema = z.object({
  userId: uuid.optional().nullable(),
  teamId: uuid.optional().nullable(),
  percentage: z.coerce.number().min(0).max(100).optional(),
  quantity: z.coerce.number().int().min(0).optional(),
  dailyLimit: z.coerce.number().int().positive().optional().nullable(),
});

export const allocationPlanSchema = z.object({
  model: z.enum(ALLOCATION_MODELS),
  total: z.coerce.number().int().positive(),
  dueOn: isoDate.optional().nullable(),
  targets: z.array(allocationTargetSchema).min(1),
});

export const allocationExceptionSchema = z.object({
  extraQuantity: z.coerce.number().int().positive(),
  reason: z.string().trim().min(5).max(500),
});

export const assignLeadsSchema = z.object({ allocationId: uuid.optional(), userId: uuid, count: z.coerce.number().int().positive().max(5000) });

/* ---------- Leads ---------- */

export const leadImportOptionsSchema = z.object({
  source: z.enum(LEAD_SOURCES).default('quore_database'),
  mapping: z.record(z.string(), z.string()).optional(),
});

export const callAttemptSchema = z.object({
  disposition: z.enum(DISPOSITIONS),
  notes: z.string().trim().max(4000).optional().nullable(),
  durationSeconds: z.coerce.number().int().min(0).max(36000).optional().nullable(),
  followUpAt: z.string().datetime().optional().nullable(),
  recordingRef: z.string().trim().max(500).optional().nullable(),
  answers: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.number(), z.boolean()])).default({}),
  corrections: z.record(z.string(), z.string()).default({}),
});

export const qaReviewSchema = z.object({
  decision: z.enum(QA_DECISIONS),
  checklist: z
    .array(z.object({ key: z.enum(QA_CHECKLIST.map((c) => c.key) as [string, ...string[]]), result: z.enum(QA_RESULTS), comment: z.string().max(500).optional().nullable() }))
    .default([]),
  comment: z.string().trim().max(2000).optional().nullable(),
});

export const validationSchema = z.object({
  decision: z.enum(VALIDATION_DECISIONS),
  comment: z.string().trim().max(2000).optional().nullable(),
});

/* ---------- Delivery ---------- */

export const mappingSchema = z.object({
  clientColumn: z.string().trim().min(1).max(120),
  sourceFieldKey: z.string().trim().max(120).optional().nullable(),
  staticValue: z.string().max(500).optional().nullable(),
  transform: z
    .object({
      dateFormat: z.string().max(40).optional(),
      case: z.enum(['upper', 'lower', 'title']).optional(),
      countryFormat: z.enum(['iso2', 'name']).optional(),
      phoneFormat: z.enum(['e164', 'digits']).optional(),
    })
    .optional()
    .nullable(),
  isMandatory: z.boolean().default(false),
});
export type MappingInput = z.infer<typeof mappingSchema>;

export const deliverySchemaCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  clientId: uuid.optional().nullable(),
  isTemplate: z.boolean().default(false),
  fromSchemaId: uuid.optional().nullable(),
});

export const deliverySchemaVersionSchema = z.object({
  fileFormat: z.enum(['csv', 'xlsx']).default('csv'),
  fileNamePattern: z.string().trim().min(3).max(200).default('{client}_{campaign}_{date}_{batch}'),
  mappings: z.array(mappingSchema).min(1),
});

export const attachSchemaSchema = z.object({ schemaVersionId: uuid });

export const batchCreateSchema = z.object({
  campaignId: uuid,
  maxLeads: z.coerce.number().int().positive().max(10000),
  deliveryMethod: z.enum(['download', 'email', 'portal', 'sftp']).default('download'),
});

export const feedbackSchema = z.object({
  items: z
    .array(
      z.object({
        leadId: uuid,
        decision: z.enum(['accepted', 'rejected']),
        reasonCode: z.enum(REJECTION_REASONS.map((r) => r.code) as [string, ...string[]]).optional().nullable(),
        note: z.string().max(500).optional().nullable(),
      }),
    )
    .min(1),
});
