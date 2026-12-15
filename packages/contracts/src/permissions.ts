/**
 * Permission catalogue and default roles.
 * A permission is `module.resource.action`, granted to a role at a scope.
 * The API is the only place permissions are enforced; the web app reads them to hide what the API would refuse.
 */

export const SCOPES = ['own', 'team', 'campaign', 'global'] as const;
export type Scope = (typeof SCOPES)[number];

/** Wider scope wins when a user holds several roles. */
export const SCOPE_RANK: Record<Scope, number> = { own: 0, team: 1, campaign: 2, global: 3 };

export const SCOPE_LABELS: Record<Scope, string> = {
  own: 'Own / assigned records',
  team: 'Own team',
  campaign: 'Own campaigns / clients',
  global: 'Everything',
};

export interface PermissionDef {
  key: string;
  module: string;
  label: string;
  /** True when the scope of the grant changes what records are visible. */
  scoped?: boolean;
  /** Exposes personal, commercial, compliance or administrative data — reviewed in access reviews. */
  sensitive?: boolean;
  /** Lets the holder approve, release or decide on someone else's work. */
  approval?: boolean;
}

export const PERMISSIONS = [
  // Administration
  { key: 'admin.users.manage', module: 'Administration', label: 'Manage users', sensitive: true },
  { key: 'admin.roles.manage', module: 'Administration', label: 'Manage roles and permissions', sensitive: true },
  { key: 'admin.settings.manage', module: 'Administration', label: 'Manage system settings and reference data', sensitive: true },
  { key: 'audit.view', module: 'Administration', label: 'View audit log' },
  { key: 'teams.manage', module: 'Administration', label: 'Create teams and manage team members and leaders' },
  // Dashboards
  { key: 'dashboard.executive', module: 'Dashboards', label: 'Executive dashboard' },
  { key: 'dashboard.operations', module: 'Dashboards', label: 'Operations dashboard' },
  // Clients
  { key: 'clients.view', module: 'Clients', label: 'View advertisers and end clients', scoped: true },
  { key: 'clients.manage', module: 'Clients', label: 'Create and edit advertisers, end clients and insertion orders' },
  // Commercial
  { key: 'commercial.view', module: 'Commercial', label: 'See CPL, budget and campaign value', sensitive: true },
  { key: 'commercial.edit', module: 'Commercial', label: 'Edit CPL, budget and commercial terms', sensitive: true },
  // Campaigns
  { key: 'campaigns.view', module: 'Campaigns', label: 'View campaigns', scoped: true },
  { key: 'campaigns.create', module: 'Campaigns', label: 'Create campaigns' },
  { key: 'campaigns.edit', module: 'Campaigns', label: 'Edit campaigns, specs, assets and questions' },
  { key: 'campaigns.approve', module: 'Campaigns', label: 'Approve, reject or cancel campaigns', approval: true },
  { key: 'campaigns.golive', module: 'Campaigns', label: 'Take campaigns live and complete them' },
  { key: 'campaigns.pause', module: 'Campaigns', label: 'Pause and resume campaigns' },
  { key: 'campaigns.catalogue.manage', module: 'Campaigns', label: 'Manage the campaign-type and qualification-model catalogues' },
  // Documents
  { key: 'documents.view', module: 'Documents', label: 'View operational documents' },
  { key: 'documents.manage', module: 'Documents', label: 'Upload and version documents' },
  { key: 'documents.sensitive', module: 'Documents', label: 'Open contracts and SOWs', sensitive: true },
  // Delivery schema
  { key: 'delivery_schema.view', module: 'Delivery format', label: 'View delivery formats' },
  { key: 'delivery_schema.manage', module: 'Delivery format', label: 'Build delivery formats and mappings' },
  // Distribution
  { key: 'allocation.view', module: 'Distribution', label: 'View allocations' },
  { key: 'allocation.manage', module: 'Distribution', label: 'Allocate and reassign work', scoped: true },
  { key: 'allocation.exception.request', module: 'Distribution', label: 'Request allocation over target' },
  { key: 'allocation.exception.approve', module: 'Distribution', label: 'Approve allocation over target', approval: true },
  // Leads
  { key: 'leads.view', module: 'Leads', label: 'View leads', scoped: true },
  { key: 'leads.pii', module: 'Leads', label: 'See unmasked email and phone', sensitive: true },
  { key: 'leads.import', module: 'Leads', label: 'Import and verify leads' },
  { key: 'leads.work', module: 'Leads', label: 'Work leads (calls, dispositions, answers)' },
  { key: 'leads.export', module: 'Leads', label: 'Download delivery files with contact data', sensitive: true },
  // Quality
  { key: 'qa.review', module: 'Quality', label: 'QA review of submitted leads (approve, rework, reject, escalate)', approval: true },
  { key: 'qa.assign', module: 'Quality', label: 'Assign and reassign QA work; resolve escalations; see reviewer workload' },
  { key: 'qa.reports.view', module: 'Quality', label: 'QA reviewer performance and rejection trends' },
  { key: 'validation.review', module: 'Quality', label: 'Final validation before delivery', approval: true },
  // Delivery
  { key: 'delivery.view', module: 'Delivery', label: 'View delivery batches' },
  { key: 'delivery.batch.create', module: 'Delivery', label: 'Create delivery batches' },
  { key: 'delivery.batch.release', module: 'Delivery', label: 'Release batches to clients', approval: true },
  { key: 'delivery.feedback', module: 'Delivery', label: 'Record client acceptance and rejection' },
  // Finance and reports
  { key: 'finance.view', module: 'Finance', label: 'View financials', scoped: true, sensitive: true },
  { key: 'finance.manage', module: 'Finance', label: 'Reconcile completed campaigns', approval: true },
  { key: 'reports.view', module: 'Reports', label: 'View reports', scoped: true },
  // Data Intelligence & Cleansing
  { key: 'data_intelligence.view', module: 'Data Intelligence', label: 'View data projects and records', scoped: true },
  { key: 'data_intelligence.projects.create', module: 'Data Intelligence', label: 'Create cleansing projects' },
  { key: 'data_intelligence.projects.manage', module: 'Data Intelligence', label: 'Edit and archive any cleansing project' },
  { key: 'data_intelligence.import', module: 'Data Intelligence', label: 'Upload databases into projects' },
  { key: 'data_intelligence.mapping.manage', module: 'Data Intelligence', label: 'Map fields and manage mapping templates' },
  { key: 'data_intelligence.cleanse.run', module: 'Data Intelligence', label: 'Run profiling and standardisation' },
  { key: 'data_intelligence.validation.run', module: 'Data Intelligence', label: 'Run email, phone and data validation' },
  { key: 'data_intelligence.deduplication.manage', module: 'Data Intelligence', label: 'Run duplicate detection and resolve groups' },
  { key: 'data_intelligence.enrichment.run', module: 'Data Intelligence', label: 'Run enrichment' },
  { key: 'data_intelligence.enrichment.approve', module: 'Data Intelligence', label: 'Approve or reject enrichment values', approval: true },
  { key: 'data_intelligence.screening.run', module: 'Data Intelligence', label: 'Run suppression and DNC screening' },
  { key: 'data_intelligence.qc.assign', module: 'Data Intelligence', label: 'Assign data-QC reviewers to projects' },
  { key: 'data_intelligence.qc.review', module: 'Data Intelligence', label: 'Review records and recommend corrections' },
  { key: 'data_intelligence.qc.approve', module: 'Data Intelligence', label: 'Approve or reject records and promote them', approval: true },
  { key: 'data_intelligence.export', module: 'Data Intelligence', label: 'Export cleansed records', sensitive: true },
  { key: 'data_intelligence.rules.manage', module: 'Data Intelligence', label: 'Manage rules, thresholds and dictionaries' },
  { key: 'data_intelligence.providers.manage', module: 'Data Intelligence', label: 'Configure enrichment and AI providers', sensitive: true },
  { key: 'data_intelligence.audit.view', module: 'Data Intelligence', label: 'View data processing audit trail' },
  // Compliance vaults
  { key: 'dnc.view', module: 'Compliance', label: 'View DNC vault entries (hashed) and match reports' },
  { key: 'dnc.manage', module: 'Compliance', label: 'Add and import DNC entries', sensitive: true },
  { key: 'dnc.deactivate', module: 'Compliance', label: 'Request or approve deactivation of DNC entries (two people)', sensitive: true, approval: true },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];
export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key) as PermissionKey[];

export type Grant = PermissionKey | [PermissionKey, Scope];

/** Operational departments. Seeded per tenant; roles and teams belong to one. */
export const DEPARTMENTS = [
  'Management',
  'Sales & Business Development',
  'Account Management',
  'Campaign Operations',
  'Database & Audience Development',
  'Email Marketing',
  'Telemarketing',
  'SDR / Lead Qualification',
  'Quality Assurance',
  'Data Validation',
  'Reporting & Finance',
  'Administration & IT',
] as const;
export type Department = (typeof DEPARTMENTS)[number];

export interface RoleDef {
  key: string;
  name: string;
  description: string;
  department: Department;
  /** Plain-language default data scope, shown in the permission matrix. */
  dataScope: string;
  /** What the role must not do; each line is enforced in the API (see docs/roles-and-permissions.md). */
  restrictions: string[];
  grants: Grant[];
}

const AGENT_BASE: Grant[] = [
  ['campaigns.view', 'own'],
  'documents.view',
  ['leads.view', 'own'],
  'leads.pii',
  'leads.work',
];
const NO_OWN_QA = 'Cannot QA or validate a lead they submitted';
const NO_DNC_BYPASS = 'Cannot bypass DNC or suppression screening';

/** The default roles. Tenants can clone and adjust them; `db:sync-roles` never overwrites an adjusted role. */
export const DEFAULT_ROLES: RoleDef[] = [
  {
    key: 'super_admin',
    name: 'Super Administrator',
    department: 'Administration & IT',
    dataScope: 'Global administration',
    description: 'Platform administration. No QA, validation or lead-working rights by default.',
    restrictions: ['No calling, QA or final-validation rights unless an operational role is added', 'Cannot change their own roles', NO_DNC_BYPASS],
    grants: [
      'admin.users.manage', 'admin.roles.manage', 'admin.settings.manage', 'audit.view', 'teams.manage',
      'dashboard.executive', 'dashboard.operations', 'clients.view', 'clients.manage',
      'commercial.view', 'commercial.edit', 'campaigns.view', 'campaigns.create', 'campaigns.edit',
      'campaigns.approve', 'campaigns.golive', 'campaigns.pause', 'campaigns.catalogue.manage', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', 'delivery_schema.manage', 'allocation.view',
      'allocation.manage', 'allocation.exception.approve', 'leads.view', 'leads.pii', 'leads.import',
      'leads.export', 'delivery.view', 'delivery.batch.create', 'delivery.batch.release', 'delivery.feedback',
      'finance.view', 'finance.manage', 'reports.view',
      'data_intelligence.view', 'data_intelligence.projects.create', 'data_intelligence.projects.manage', 'data_intelligence.import', 'data_intelligence.mapping.manage', 'data_intelligence.cleanse.run', 'data_intelligence.validation.run', 'data_intelligence.deduplication.manage', 'data_intelligence.enrichment.run', 'data_intelligence.enrichment.approve', 'data_intelligence.screening.run', 'data_intelligence.qc.assign', 'data_intelligence.qc.review', 'data_intelligence.qc.approve', 'data_intelligence.export', 'data_intelligence.rules.manage', 'data_intelligence.providers.manage', 'data_intelligence.audit.view', 'dnc.view', 'dnc.manage', 'dnc.deactivate',
    ],
  },
  {
    key: 'management',
    name: 'Management',
    department: 'Management',
    dataScope: 'Global reporting',
    description: 'Approves campaigns and exceptions; full visibility of operations and money.',
    restrictions: ['No calling, QA or validation decisions', 'Cannot approve a campaign they created alone (four-eyes)', 'Cannot approve their own allocation exception or DNC deactivation request'],
    grants: [
      'audit.view', 'dashboard.executive', 'dashboard.operations', 'clients.view', 'clients.manage',
      'commercial.view', 'commercial.edit', 'campaigns.view', 'campaigns.create', 'campaigns.edit',
      'campaigns.approve', 'campaigns.golive', 'campaigns.pause', 'campaigns.catalogue.manage', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', 'allocation.view', 'allocation.manage',
      'allocation.exception.approve', 'leads.view', 'leads.pii', 'leads.export', 'delivery.view',
      'delivery.batch.create', 'delivery.batch.release', 'delivery.feedback', 'finance.view',
      'finance.manage', 'reports.view', 'qa.reports.view', 'data_intelligence.view', 'data_intelligence.audit.view', 'dnc.view', 'dnc.deactivate',
    ],
  },
  {
    key: 'sales_manager',
    name: 'Sales Manager',
    department: 'Sales & Business Development',
    dataScope: 'Assigned clients',
    description: 'Owns client relationships and commercial terms for their clients.',
    restrictions: ['Sees only advertisers they manage, created or run campaigns for', 'No calling, QA or validation', 'Cannot change suppression or DNC records'],
    grants: [
      'dashboard.operations', ['clients.view', 'campaign'], 'clients.manage', 'commercial.view', 'commercial.edit',
      ['campaigns.view', 'campaign'], 'campaigns.create', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii',
      'delivery.view', 'delivery.feedback', ['finance.view', 'campaign'], ['reports.view', 'campaign'],
    ],
  },
  {
    key: 'account_manager',
    name: 'Account Manager',
    department: 'Account Management',
    dataScope: 'Assigned campaigns',
    description: 'Sets up campaigns from SOWs and manages client feedback.',
    restrictions: ['Cannot approve campaigns', 'Cannot change calling submissions or QA decisions', 'Cannot release delivery batches'],
    grants: [
      'dashboard.operations', ['clients.view', 'campaign'], 'clients.manage', 'commercial.view', 'commercial.edit',
      ['campaigns.view', 'campaign'], 'campaigns.create', 'campaigns.edit', 'documents.view',
      'documents.manage', 'documents.sensitive', 'delivery_schema.view', ['leads.view', 'campaign'],
      'leads.pii', 'delivery.view', 'delivery.feedback', ['finance.view', 'campaign'], ['reports.view', 'campaign'],
    ],
  },
  {
    key: 'campaign_manager',
    name: 'Campaign Manager',
    department: 'Campaign Operations',
    dataScope: 'Assigned campaigns',
    description: 'Configures and runs campaigns; builds delivery formats and batches.',
    restrictions: ['Cannot approve campaigns', NO_DNC_BYPASS, 'Cannot change frozen lead submissions', 'Exports only from projects and campaigns in scope'],
    grants: [
      'dashboard.operations', 'clients.view', 'commercial.view', ['campaigns.view', 'campaign'],
      'campaigns.create', 'campaigns.edit', 'campaigns.golive', 'campaigns.pause', 'documents.view',
      'documents.manage', 'delivery_schema.view', 'delivery_schema.manage', 'allocation.view',
      ['allocation.manage', 'campaign'], 'allocation.exception.request', ['leads.view', 'campaign'], 'leads.pii',
      'leads.import', 'leads.export', 'delivery.view', 'delivery.batch.create', 'delivery.feedback',
      ['reports.view', 'campaign'], ['data_intelligence.view', 'campaign'], 'data_intelligence.projects.create', 'data_intelligence.import',
      'data_intelligence.mapping.manage', 'data_intelligence.cleanse.run', 'data_intelligence.validation.run',
      'data_intelligence.deduplication.manage', 'data_intelligence.enrichment.run', 'data_intelligence.screening.run',
      'data_intelligence.export', 'dnc.view',
    ],
  },
  {
    key: 'operations_manager',
    name: 'Operations Manager',
    department: 'Campaign Operations',
    dataScope: 'Assigned operations',
    description: 'Distributes work across teams, manages teams and keeps campaigns on pace.',
    restrictions: ['No QA or validation decisions', 'Cannot release delivery batches', 'Cannot manage roles or system settings'],
    grants: [
      'dashboard.operations', ['clients.view', 'campaign'], ['campaigns.view', 'campaign'], 'campaigns.golive', 'campaigns.pause',
      'documents.view', 'documents.manage', 'delivery_schema.view', 'allocation.view', ['allocation.manage', 'campaign'],
      'allocation.exception.request', ['leads.view', 'campaign'], 'leads.pii', 'leads.import', ['reports.view', 'campaign'], 'qa.reports.view',
      'delivery.view', 'teams.manage', ['data_intelligence.view', 'campaign'], 'dnc.view', 'dnc.manage',
    ],
  },
  {
    key: 'team_leader',
    name: 'Team Leader',
    department: 'Telemarketing',
    dataScope: 'Assigned team',
    description: 'Splits team allocations between team members and tracks their progress.',
    restrictions: ['Sees only their own team', 'Cannot change campaign qualification requirements', 'No QA decisions'],
    grants: [
      'dashboard.operations', ['campaigns.view', 'team'], 'documents.view', 'allocation.view',
      ['allocation.manage', 'team'], ['leads.view', 'team'], 'leads.pii', ['reports.view', 'team'],
    ],
  },
  {
    key: 'database_manager',
    name: 'Database Manager',
    department: 'Database & Audience Development',
    dataScope: 'Assigned campaigns and projects',
    description: 'Runs the database team: cleansing projects, imports, deduplication, enrichment and exports.',
    restrictions: ['Cannot approve enrichment, corrections or records they uploaded, processed or proposed', 'Cannot change DNC policy or deactivate DNC entries'],
    grants: [
      'dashboard.operations', ['campaigns.view', 'campaign'], 'documents.view', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii',
      'leads.import', 'leads.export', 'allocation.view', ['reports.view', 'campaign'], 'dnc.view',
      ['data_intelligence.view', 'campaign'], 'data_intelligence.projects.create', 'data_intelligence.projects.manage', 'data_intelligence.import',
      'data_intelligence.mapping.manage', 'data_intelligence.cleanse.run', 'data_intelligence.validation.run',
      'data_intelligence.deduplication.manage', 'data_intelligence.enrichment.run', 'data_intelligence.enrichment.approve',
      'data_intelligence.screening.run', 'data_intelligence.qc.assign', 'data_intelligence.qc.review', 'data_intelligence.export', 'data_intelligence.audit.view',
    ],
  },
  {
    key: 'database_executive',
    name: 'Database Executive',
    department: 'Database & Audience Development',
    dataScope: 'Own projects',
    description: 'Builds audiences, imports and cleanses data, and submits it for data QC.',
    restrictions: ['Cannot approve their own data, enrichment or merges', 'Cannot change cleansing rules or providers', "Cannot open other people's projects"],
    grants: [
      ...AGENT_BASE, 'leads.import', ['data_intelligence.view', 'own'], 'data_intelligence.projects.create', 'data_intelligence.import',
      'data_intelligence.mapping.manage', 'data_intelligence.cleanse.run', 'data_intelligence.validation.run', 'data_intelligence.screening.run',
    ],
  },
  {
    key: 'email_executive', name: 'Email Marketing Executive', department: 'Email Marketing', dataScope: 'Assigned campaigns',
    description: 'Runs email touches and verification for assigned campaigns.',
    restrictions: ['Assigned campaigns and leads only', NO_DNC_BYPASS, 'No bulk export'],
    grants: [...AGENT_BASE, 'leads.import'],
  },
  {
    key: 'telemarketing_executive', name: 'Telemarketing Executive', department: 'Telemarketing', dataScope: 'Assigned leads',
    description: 'Works the calling queue.',
    restrictions: ['Assigned leads only', NO_OWN_QA, 'Cannot change a submission after it is frozen', NO_DNC_BYPASS, 'No bulk export'],
    grants: [...AGENT_BASE],
  },
  {
    key: 'sdr', name: 'SDR', department: 'SDR / Lead Qualification', dataScope: 'Assigned leads',
    description: 'Qualifies leads against campaign criteria.',
    restrictions: ['Assigned leads only', NO_OWN_QA, 'Cannot change qualification rules or validated records'],
    grants: [...AGENT_BASE],
  },
  {
    key: 'qa_manager',
    name: 'QA Manager',
    department: 'Quality Assurance',
    dataScope: 'Assigned campaigns and QA teams',
    description: 'Runs lead QA: assigns and reassigns reviews, resolves escalations, tracks reviewer workload and rejection trends.',
    restrictions: ['Cannot resolve an escalation they raised', 'Cannot change an existing QA decision (a new review is recorded instead)', 'Cannot edit original submissions', 'Cannot change DNC records'],
    grants: [
      'dashboard.operations', ['campaigns.view', 'campaign'], 'documents.view', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii',
      'qa.review', 'qa.assign', 'qa.reports.view', ['reports.view', 'campaign'],
    ],
  },
  {
    key: 'qa_analyst',
    name: 'QA Analyst',
    department: 'Quality Assurance',
    dataScope: 'Assigned QA queue',
    description: 'Reviews submitted leads for assigned campaigns; cannot edit original submissions.',
    restrictions: ['Assigned campaigns only', 'Original submission is read-only', 'No final validation', 'Cannot resolve an escalation they raised'],
    grants: [['campaigns.view', 'campaign'], 'documents.view', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii', 'qa.review'],
  },
  {
    key: 'data_qc_analyst',
    name: 'Data QC Analyst',
    department: 'Quality Assurance',
    dataScope: 'Assigned QC projects',
    description: 'Reviews records prepared in Data Intelligence: mappings, standardised values, duplicates, enrichment evidence. Recommends approval or correction.',
    restrictions: ['Cannot approve records (recommends only)', 'Cannot change cleansing rules or providers', 'Cannot deactivate DNC entries', 'Cannot promote records into campaigns'],
    grants: ['documents.view', ['data_intelligence.view', 'own'], 'data_intelligence.qc.review', 'leads.pii'],
  },
  {
    key: 'qc_manager',
    name: 'QC Manager',
    department: 'Quality Assurance',
    dataScope: 'Assigned QC projects',
    description: 'Runs data quality control: assigns QC work, approves or rejects records and enrichment, resolves duplicates.',
    restrictions: ['Cannot approve data they uploaded, processed or proposed', 'Approval re-runs DNC and suppression screening; blocks cannot be overridden', 'Cannot deactivate DNC entries alone'],
    grants: [
      'dashboard.operations', ['campaigns.view', 'campaign'], 'documents.view', 'delivery_schema.view', ['reports.view', 'campaign'], 'dnc.view', 'leads.pii',
      ['data_intelligence.view', 'campaign'], 'data_intelligence.qc.assign', 'data_intelligence.qc.review', 'data_intelligence.qc.approve', 'data_intelligence.enrichment.approve',
      'data_intelligence.deduplication.manage', 'data_intelligence.audit.view',
    ],
  },
  {
    key: 'data_validator',
    name: 'Data Validator',
    department: 'Data Validation',
    dataScope: 'Assigned validation queue',
    description: 'Final validation before delivery for assigned campaigns; separate from QA.',
    restrictions: ['Cannot validate a lead they submitted or QA-reviewed', 'Cannot release delivery batches', 'Validation re-runs DNC and suppression screening'],
    grants: [['campaigns.view', 'campaign'], 'documents.view', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii', 'validation.review'],
  },
  {
    key: 'finance',
    name: 'Finance',
    department: 'Reporting & Finance',
    dataScope: 'Authorised financial scope',
    description: 'Revenue, reconciliation and invoicing.',
    restrictions: ['No calling, lead editing, QA or validation', 'No personal data (masked)', 'No role administration'],
    grants: [
      'dashboard.executive', 'clients.view', 'commercial.view', 'campaigns.view', 'delivery.view',
      'finance.view', 'finance.manage', 'reports.view',
    ],
  },
  {
    key: 'auditor',
    name: 'Read-Only Auditor',
    department: 'Reporting & Finance',
    dataScope: 'Read-only, global',
    description: 'Reads everything, changes nothing; personal data masked.',
    restrictions: ['No create, update, delete or approval rights', 'Personal data masked', 'No exports'],
    grants: [
      'audit.view', 'dashboard.executive', 'clients.view', 'commercial.view', 'campaigns.view',
      'documents.view', 'delivery_schema.view', 'allocation.view', 'leads.view', 'delivery.view',
      'finance.view', 'reports.view', 'qa.reports.view', 'data_intelligence.view', 'data_intelligence.audit.view', 'dnc.view',
    ],
  },
];

/**
 * Permission combinations that break separation of duties when one person holds both. Assigning roles that produce one
 * needs an explicit acknowledgement; the matching workflow checks still stop the same person acting twice on one record.
 */
export const SOD_CONFLICTS: Array<{ keys: [PermissionKey, PermissionKey]; label: string }> = [
  { keys: ['leads.work', 'qa.review'], label: 'Works leads and reviews them in QA' },
  { keys: ['leads.work', 'validation.review'], label: 'Works leads and validates them' },
  { keys: ['qa.review', 'validation.review'], label: 'Reviews leads in QA and in final validation' },
  { keys: ['data_intelligence.import', 'data_intelligence.qc.approve'], label: 'Uploads data and approves it in data QC' },
  { keys: ['data_intelligence.enrichment.run', 'data_intelligence.enrichment.approve'], label: 'Runs enrichment and approves the values' },
  { keys: ['delivery.batch.create', 'delivery.batch.release'], label: 'Builds delivery batches and releases them' },
  { keys: ['campaigns.create', 'campaigns.approve'], label: 'Creates campaigns and approves them' },
];

/** Conflicts present in a set of effective permissions. */
export function sodConflicts(perms: Partial<Record<string, unknown>>) {
  return SOD_CONFLICTS.filter((c) => perms[c.keys[0]] && perms[c.keys[1]]);
}

/** Permissions added to the catalogue after the first release. `db:sync-roles` grants these to existing system roles once. */
export const SYNC_NEW_PERMISSIONS: Array<PermissionKey | string> = ['data_intelligence.', 'dnc.', 'campaigns.catalogue.', 'teams.manage', 'qa.assign', 'qa.reports.view'];

export function grantToTuple(g: Grant): [PermissionKey, Scope] {
  return Array.isArray(g) ? g : [g, 'global'];
}

/** Effective permissions map: permission key -> widest scope across roles. */
export type EffectivePermissions = Partial<Record<PermissionKey, Scope>>;

export function mergeGrants(grants: Array<[string, Scope]>): EffectivePermissions {
  const out: EffectivePermissions = {};
  for (const [key, scope] of grants) {
    const k = key as PermissionKey;
    const cur = out[k];
    if (!cur || SCOPE_RANK[scope] > SCOPE_RANK[cur]) out[k] = scope;
  }
  return out;
}
