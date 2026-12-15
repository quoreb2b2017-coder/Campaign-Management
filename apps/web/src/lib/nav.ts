import type { PermissionKey } from '@leadsmatics/contracts';
import {
  BarChart3,
  Briefcase,
  ClipboardCheck,
  Database,
  FileText,
  Sparkles,
  FolderOpen,
  LayoutDashboard,
  type LucideIcon,
  Megaphone,
  PhoneCall,
  Send,
  Settings,
  ShieldCheck,
  Share2,
  Users,
  Wallet,
} from 'lucide-react';

export interface NavChild {
  label: string;
  href: string;
  perm?: PermissionKey | PermissionKey[];
}

export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Sidebar group heading this item sits under. */
  section: string;
  href?: string;
  /** Any of these grants visibility of the section. */
  anyOf?: PermissionKey[];
  children?: NavChild[];
}

/** The modules from the brief, plus advertisers, brands and data intelligence. Items the user cannot use are hidden. */
export const NAV: NavItem[] = [
  { key: 'dashboard', section: 'Overview', label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
  {
    key: 'campaigns', section: 'Campaigns',
    label: 'Campaign Management',
    icon: Megaphone,
    anyOf: ['campaigns.view'],
    children: [
      { label: 'All campaigns', href: '/campaigns' },
      { label: 'Create campaign', href: '/campaigns/new', perm: 'campaigns.create' },
      { label: 'Active', href: '/campaigns?group=active' },
      { label: 'Pending approval', href: '/campaigns?group=pending' },
      { label: 'Scheduled', href: '/campaigns?group=scheduled' },
      { label: 'Paused', href: '/campaigns?group=paused' },
      { label: 'Completed', href: '/campaigns?group=completed' },
      { label: 'Archived', href: '/campaigns?group=archived' },
    ],
  },
  {
    key: 'clients', section: 'Campaigns',
    label: 'Advertisers & Brands',
    icon: Briefcase,
    anyOf: ['clients.view'],
    children: [
      { label: 'Advertisers / Direct Clients', href: '/clients' },
      { label: 'End clients (brands)', href: '/end-clients' },
    ],
  },
  {
    key: 'distribution', section: 'Campaigns',
    label: 'Campaign Distribution',
    icon: Share2,
    anyOf: ['allocation.view'],
    children: [
      { label: 'Distribution dashboard', href: '/distribution' },
      { label: 'Exception requests', href: '/distribution?tab=exceptions' },
    ],
  },
  {
    key: 'audience', section: 'Lead operations',
    label: 'Audience & Database',
    icon: Database,
    anyOf: ['leads.import'],
    children: [
      { label: 'Lead imports', href: '/audience' },
      { label: 'Suppression vault', href: '/audience/suppressions' },
    ],
  },
  {
    key: 'data-intelligence', section: 'Data',
    label: 'Data Intelligence & Cleansing',
    icon: Sparkles,
    anyOf: ['data_intelligence.view', 'dnc.view'],
    children: [
      { label: 'Overview', href: '/data-intelligence', perm: 'data_intelligence.view' },
      { label: 'Data Imports', href: '/data-intelligence/imports', perm: 'data_intelligence.view' },
      { label: 'Cleansing Projects', href: '/data-intelligence/projects', perm: 'data_intelligence.view' },
      { label: 'Field Mapping', href: '/data-intelligence/mapping', perm: 'data_intelligence.view' },
      { label: 'Data Validation', href: '/data-intelligence/validation', perm: 'data_intelligence.view' },
      { label: 'Data Standardization', href: '/data-intelligence/standardization', perm: 'data_intelligence.view' },
      { label: 'Duplicate Management', href: '/data-intelligence/duplicates', perm: 'data_intelligence.view' },
      { label: 'Data Enrichment', href: '/data-intelligence/enrichment', perm: 'data_intelligence.view' },
      { label: 'Suppression Screening', href: '/data-intelligence/screening', perm: 'data_intelligence.view' },
      { label: 'DNC Screening', href: '/data-intelligence/dnc', perm: 'dnc.view' },
      { label: 'QC Review', href: '/data-intelligence/qc', perm: 'data_intelligence.qc.review' },
      { label: 'Data Quality Reports', href: '/data-intelligence/reports', perm: 'data_intelligence.view' },
      { label: 'Database Explorer', href: '/data-intelligence/explorer', perm: 'data_intelligence.view' },
      { label: 'Rules & Configuration', href: '/data-intelligence/rules', perm: 'data_intelligence.view' },
      { label: 'Processing History', href: '/data-intelligence/history', perm: 'data_intelligence.view' },
      { label: 'Audit Trail', href: '/data-intelligence/audit', perm: 'data_intelligence.audit.view' },
    ],
  },
  { key: 'leads', section: 'Lead operations', label: 'Lead Operations', icon: Users, href: '/leads', anyOf: ['leads.view'] },
  { key: 'telemarketing', section: 'Lead operations', label: 'Telemarketing & SDR', icon: PhoneCall, href: '/telemarketing', anyOf: ['leads.work'] },
  { key: 'qa', section: 'Lead operations', label: 'Quality Assurance', icon: ClipboardCheck, href: '/qa', anyOf: ['qa.review', 'qa.assign', 'qa.reports.view'] },
  { key: 'validation', section: 'Lead operations', label: 'Lead Validation', icon: ShieldCheck, href: '/validation', anyOf: ['validation.review'] },
  {
    key: 'delivery', section: 'Delivery & insights',
    label: 'Client Delivery',
    icon: Send,
    anyOf: ['delivery.view', 'delivery_schema.view'],
    children: [
      { label: 'Delivery batches', href: '/delivery', perm: 'delivery.view' },
      { label: 'Delivery formats', href: '/delivery/formats', perm: 'delivery_schema.view' },
    ],
  },
  {
    key: 'reports', section: 'Delivery & insights',
    label: 'Reports & Analytics',
    icon: BarChart3,
    anyOf: ['reports.view'],
    children: [
      { label: 'Team productivity', href: '/reports' },
      { label: 'Quality & rejections', href: '/reports/quality' },
    ],
  },
  { key: 'finance', section: 'Delivery & insights', label: 'Finance & Billing', icon: Wallet, href: '/finance', anyOf: ['finance.view'] },
  { key: 'documents', section: 'Delivery & insights', label: 'Document Management', icon: FolderOpen, href: '/documents', anyOf: ['documents.view'] },
  {
    key: 'admin', section: 'System',
    label: 'Administration',
    icon: Settings,
    anyOf: ['admin.users.manage', 'admin.roles.manage', 'admin.settings.manage', 'audit.view', 'campaigns.catalogue.manage', 'teams.manage'],
    children: [
      { label: 'Users', href: '/admin/users', perm: 'admin.users.manage' },
      { label: 'Roles & permissions', href: '/admin/roles', perm: ['admin.roles.manage', 'admin.users.manage', 'audit.view'] },
      { label: 'Departments', href: '/admin/departments', perm: ['admin.users.manage', 'admin.settings.manage'] },
      { label: 'Teams', href: '/admin/teams', perm: ['admin.users.manage', 'teams.manage'] },
      { label: 'Access review', href: '/admin/access-review', perm: ['admin.users.manage', 'audit.view'] },
      { label: 'Campaign catalogue', href: '/admin/catalogue', perm: 'campaigns.catalogue.manage' },
      { label: 'Audit log', href: '/admin/audit', perm: 'audit.view' },
      { label: 'Settings', href: '/admin/settings', perm: 'admin.settings.manage' },
    ],
  },
];

export const FileIcon = FileText;

/** Pages that are not menu entries but need a permission of their own. */
const EXTRA_ROUTES: Array<{ test: RegExp; perms: PermissionKey[] }> = [
  { test: /^\/campaigns\/new$/, perms: ['campaigns.create'] },
  { test: /^\/campaigns\/[^/]+\/edit$/, perms: ['campaigns.edit'] },
];

/**
 * Whether the signed-in user may open a page: the permission of the most specific menu entry the path falls under.
 * This only avoids showing pages that would fail; the API enforces every permission regardless.
 */
export function routeAllowed(pathname: string, has: (p: PermissionKey) => boolean): boolean {
  const path = pathname.split('?')[0].replace(/\/$/, '') || '/';
  for (const r of EXTRA_ROUTES) if (r.test.test(path)) return r.perms.some(has);
  let best: { len: number; perms: PermissionKey[] | null } = { len: 0, perms: null };
  for (const item of NAV) {
    const cands: Array<{ href: string; perms: PermissionKey[] | null }> = [];
    if (item.href) cands.push({ href: item.href, perms: item.anyOf ?? null });
    for (const c of item.children ?? []) cands.push({ href: c.href, perms: c.perm ? ([] as PermissionKey[]).concat(c.perm) : item.anyOf ?? null });
    for (const c of cands) {
      const href = c.href.split('?')[0];
      if ((path === href || path.startsWith(`${href}/`)) && href.length > best.len) best = { len: href.length, perms: c.perms };
    }
  }
  return !best.perms || best.perms.some(has);
}
