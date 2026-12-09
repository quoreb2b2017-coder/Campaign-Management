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
}

export const PERMISSIONS = [
  // Administration
  { key: 'admin.users.manage', module: 'Administration', label: 'Manage users' },
  { key: 'admin.roles.manage', module: 'Administration', label: 'Manage roles and permissions' },
  { key: 'admin.settings.manage', module: 'Administration', label: 'Manage system settings and reference data' },
  { key: 'audit.view', module: 'Administration', label: 'View audit log' },
  // Dashboards
  { key: 'dashboard.executive', module: 'Dashboards', label: 'Executive dashboard' },
  { key: 'dashboard.operations', module: 'Dashboards', label: 'Operations dashboard' },
  // Clients
  { key: 'clients.view', module: 'Clients', label: 'View clients' },
  { key: 'clients.manage', module: 'Clients', label: 'Create and edit clients and insertion orders' },
  // Commercial
  { key: 'commercial.view', module: 'Commercial', label: 'See CPL, budget and campaign value' },
  { key: 'commercial.edit', module: 'Commercial', label: 'Edit CPL, budget and commercial terms' },
  // Campaigns
  { key: 'campaigns.view', module: 'Campaigns', label: 'View campaigns', scoped: true },
  { key: 'campaigns.create', module: 'Campaigns', label: 'Create campaigns' },
  { key: 'campaigns.edit', module: 'Campaigns', label: 'Edit campaigns, specs, assets and questions' },
  { key: 'campaigns.approve', module: 'Campaigns', label: 'Approve, reject or cancel campaigns' },
  { key: 'campaigns.golive', module: 'Campaigns', label: 'Take campaigns live and complete them' },
  { key: 'campaigns.pause', module: 'Campaigns', label: 'Pause and resume campaigns' },
  // Documents
  { key: 'documents.view', module: 'Documents', label: 'View operational documents' },
  { key: 'documents.manage', module: 'Documents', label: 'Upload and version documents' },
  { key: 'documents.sensitive', module: 'Documents', label: 'Open contracts and SOWs' },
  // Delivery schema
  { key: 'delivery_schema.view', module: 'Delivery format', label: 'View delivery formats' },
  { key: 'delivery_schema.manage', module: 'Delivery format', label: 'Build delivery formats and mappings' },
  // Distribution
  { key: 'allocation.view', module: 'Distribution', label: 'View allocations' },
  { key: 'allocation.manage', module: 'Distribution', label: 'Allocate and reassign work' },
  { key: 'allocation.exception.request', module: 'Distribution', label: 'Request allocation over target' },
  { key: 'allocation.exception.approve', module: 'Distribution', label: 'Approve allocation over target' },
  // Leads
  { key: 'leads.view', module: 'Leads', label: 'View leads', scoped: true },
  { key: 'leads.pii', module: 'Leads', label: 'See unmasked email and phone' },
  { key: 'leads.import', module: 'Leads', label: 'Import and verify leads' },
  { key: 'leads.work', module: 'Leads', label: 'Work leads (calls, dispositions, answers)' },
  { key: 'leads.export', module: 'Leads', label: 'Export lead lists' },
  // Quality
  { key: 'qa.review', module: 'Quality', label: 'QA review' },
  { key: 'validation.review', module: 'Quality', label: 'Final validation' },
  // Delivery
  { key: 'delivery.view', module: 'Delivery', label: 'View delivery batches' },
  { key: 'delivery.batch.create', module: 'Delivery', label: 'Create delivery batches' },
  { key: 'delivery.batch.release', module: 'Delivery', label: 'Release batches to clients' },
  { key: 'delivery.feedback', module: 'Delivery', label: 'Record client acceptance and rejection' },
  // Finance and reports
  { key: 'finance.view', module: 'Finance', label: 'View financials', scoped: true },
  { key: 'finance.manage', module: 'Finance', label: 'Reconcile campaigns' },
  { key: 'reports.view', module: 'Reports', label: 'View reports' },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];
export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key) as PermissionKey[];

export type Grant = PermissionKey | [PermissionKey, Scope];

export interface RoleDef {
  key: string;
  name: string;
  description: string;
  grants: Grant[];
}

const AGENT_BASE: Grant[] = [
  ['campaigns.view', 'own'],
  'documents.view',
  ['leads.view', 'own'],
  'leads.pii',
  'leads.work',
];

/** The 15 default roles from the brief. Tenants can clone and adjust them. */
export const DEFAULT_ROLES: RoleDef[] = [
  {
    key: 'super_admin',
    name: 'Super Administrator',
    description: 'Full access to every module and every employee record.',
    grants: [
      'admin.users.manage', 'admin.roles.manage', 'admin.settings.manage', 'audit.view',
      'dashboard.executive', 'dashboard.operations', 'clients.view', 'clients.manage',
      'commercial.view', 'commercial.edit', 'campaigns.view', 'campaigns.create', 'campaigns.edit',
      'campaigns.approve', 'campaigns.golive', 'campaigns.pause', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', 'delivery_schema.manage', 'allocation.view',
      'allocation.manage', 'allocation.exception.request', 'allocation.exception.approve',
      'leads.view', 'leads.pii', 'leads.import', 'leads.work', 'leads.export',
      'qa.review', 'validation.review',
      'delivery.view', 'delivery.batch.create', 'delivery.batch.release', 'delivery.feedback',
      'finance.view', 'finance.manage', 'reports.view',
    ],
  },
  {
    key: 'management',
    name: 'Management',
    description: 'Approves campaigns and exceptions; full visibility of operations and money.',
    grants: [
      'audit.view', 'dashboard.executive', 'dashboard.operations', 'clients.view', 'clients.manage',
      'commercial.view', 'commercial.edit', 'campaigns.view', 'campaigns.create', 'campaigns.edit',
      'campaigns.approve', 'campaigns.golive', 'campaigns.pause', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', 'allocation.view', 'allocation.manage',
      'allocation.exception.approve', 'leads.view', 'leads.pii', 'leads.export', 'delivery.view',
      'delivery.batch.create', 'delivery.batch.release', 'delivery.feedback', 'finance.view',
      'finance.manage', 'reports.view',
    ],
  },
  {
    key: 'sales_manager',
    name: 'Sales Manager',
    description: 'Owns client relationships and commercial terms for their clients.',
    grants: [
      'dashboard.operations', 'clients.view', 'clients.manage', 'commercial.view', 'commercial.edit',
      ['campaigns.view', 'campaign'], 'campaigns.create', 'documents.view', 'documents.manage',
      'documents.sensitive', 'delivery_schema.view', ['leads.view', 'campaign'], 'leads.pii',
      'delivery.view', 'delivery.feedback', ['finance.view', 'campaign'], 'reports.view',
    ],
  },
  {
    key: 'account_manager',
    name: 'Account Manager',
    description: 'Sets up campaigns from SOWs and manages client feedback.',
    grants: [
      'dashboard.operations', 'clients.view', 'clients.manage', 'commercial.view', 'commercial.edit',
      ['campaigns.view', 'campaign'], 'campaigns.create', 'campaigns.edit', 'documents.view',
      'documents.manage', 'documents.sensitive', 'delivery_schema.view', ['leads.view', 'campaign'],
      'leads.pii', 'delivery.view', 'delivery.feedback', ['finance.view', 'campaign'], 'reports.view',
    ],
  },
  {
    key: 'campaign_manager',
    name: 'Campaign Manager',
    description: 'Configures and runs campaigns; builds delivery formats and batches.',
    grants: [
      'dashboard.operations', 'clients.view', 'commercial.view', ['campaigns.view', 'campaign'],
      'campaigns.create', 'campaigns.edit', 'campaigns.golive', 'campaigns.pause', 'documents.view',
      'documents.manage', 'delivery_schema.view', 'delivery_schema.manage', 'allocation.view',
      'allocation.manage', 'allocation.exception.request', ['leads.view', 'campaign'], 'leads.pii',
      'leads.import', 'leads.export', 'delivery.view', 'delivery.batch.create', 'delivery.feedback',
      'reports.view',
    ],
  },
  {
    key: 'operations_manager',
    name: 'Operations Manager',
    description: 'Distributes work across teams and keeps campaigns on pace.',
    grants: [
      'dashboard.operations', 'clients.view', 'campaigns.view', 'campaigns.golive', 'campaigns.pause',
      'documents.view', 'documents.manage', 'delivery_schema.view', 'allocation.view', 'allocation.manage',
      'allocation.exception.request', 'leads.view', 'leads.pii', 'leads.import', 'reports.view',
    ],
  },
  {
    key: 'team_leader',
    name: 'Team Leader',
    description: 'Splits team allocations between team members and tracks their progress.',
    grants: [
      'dashboard.operations', ['campaigns.view', 'team'], 'documents.view', 'allocation.view',
      ['allocation.manage', 'team'], ['leads.view', 'team'], 'leads.pii', ['reports.view', 'team'],
    ],
  },
  { key: 'database_executive', name: 'Database Executive', description: 'Builds audiences and imports data.', grants: [...AGENT_BASE, 'leads.import'] },
  { key: 'email_executive', name: 'Email Marketing Executive', description: 'Runs email touches and verification.', grants: [...AGENT_BASE, 'leads.import'] },
  { key: 'telemarketing_executive', name: 'Telemarketing Executive', description: 'Works the calling queue.', grants: [...AGENT_BASE] },
  { key: 'sdr', name: 'SDR', description: 'Qualifies leads against campaign criteria.', grants: [...AGENT_BASE] },
  {
    key: 'qa_analyst',
    name: 'QA Analyst',
    description: 'Reviews submitted leads; cannot edit original submissions.',
    grants: ['campaigns.view', 'documents.view', 'delivery_schema.view', 'leads.view', 'leads.pii', 'qa.review'],
  },
  {
    key: 'data_validator',
    name: 'Data Validator',
    description: 'Final validation before delivery; separate from QA.',
    grants: ['campaigns.view', 'documents.view', 'delivery_schema.view', 'leads.view', 'leads.pii', 'validation.review'],
  },
  {
    key: 'finance',
    name: 'Finance',
    description: 'Revenue, reconciliation and invoicing.',
    grants: [
      'dashboard.executive', 'clients.view', 'commercial.view', 'campaigns.view', 'delivery.view',
      'finance.view', 'finance.manage', 'reports.view',
    ],
  },
  {
    key: 'auditor',
    name: 'Read-Only Auditor',
    description: 'Reads everything, changes nothing; personal data masked.',
    grants: [
      'audit.view', 'dashboard.executive', 'clients.view', 'commercial.view', 'campaigns.view',
      'documents.view', 'delivery_schema.view', 'allocation.view', 'leads.view', 'delivery.view',
      'finance.view', 'reports.view',
    ],
  },
];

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
