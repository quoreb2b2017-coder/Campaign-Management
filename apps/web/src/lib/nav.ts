import type { PermissionKey } from '@leadsmatics/contracts';
import {
  BarChart3,
  Briefcase,
  ClipboardCheck,
  Database,
  FileText,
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

/** The 13 modules from the brief, plus Clients. Items the user cannot use are hidden. */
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
  { key: 'clients', section: 'Campaigns', label: 'Clients', icon: Briefcase, href: '/clients', anyOf: ['clients.view'] },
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
  { key: 'leads', section: 'Lead operations', label: 'Lead Operations', icon: Users, href: '/leads', anyOf: ['leads.view'] },
  { key: 'telemarketing', section: 'Lead operations', label: 'Telemarketing & SDR', icon: PhoneCall, href: '/telemarketing', anyOf: ['leads.work'] },
  { key: 'qa', section: 'Lead operations', label: 'Quality Assurance', icon: ClipboardCheck, href: '/qa', anyOf: ['qa.review'] },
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
    anyOf: ['admin.users.manage', 'admin.roles.manage', 'admin.settings.manage', 'audit.view'],
    children: [
      { label: 'Users', href: '/admin/users', perm: 'admin.users.manage' },
      { label: 'Roles & permissions', href: '/admin/roles', perm: 'admin.roles.manage' },
      { label: 'Teams', href: '/admin/teams', perm: 'admin.users.manage' },
      { label: 'Audit log', href: '/admin/audit', perm: 'audit.view' },
      { label: 'Settings', href: '/admin/settings', perm: 'admin.settings.manage' },
    ],
  },
];

export const FileIcon = FileText;
