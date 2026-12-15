'use client';

import { useQuery } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge, PriorityBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Progress } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { useDirectory, useUrlState } from '@/lib/hooks';

const GROUPS: Array<[string, string, string[]]> = [
  ['', 'All', []],
  ['active', 'Active', ['live']],
  ['pending', 'Pending approval', ['pending_approval']],
  ['scheduled', 'Scheduled', ['approved', 'scheduled']],
  ['paused', 'Paused', ['paused']],
  ['draft', 'Drafts', ['draft']],
  ['completed', 'Completed', ['delivery_complete', 'reconciled']],
  ['archived', 'Archived', ['archived', 'cancelled']],
];
const FILTER_KEYS = ['clientId', 'endClientId', 'campaignTypeId', 'qualificationModelId', 'campaignManagerId', 'country', 'dateFrom', 'dateTo', 'groupBy', 'q'];

export default function CampaignsPage() {
  const router = useRouter();
  const can = useCan();
  const { get, set } = useUrlState();
  const group = get('group');
  const page = Number(get('page', '1'));
  const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, get(k)])) as Record<string, string>;
  const { data, isLoading } = useQuery({ queryKey: ['campaigns', group, page, f], queryFn: () => api.get(`/campaigns${qs({ group, page, pageSize: 25, ...f })}`), placeholderData: (p) => p });
  const { data: advertisers } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const { data: brands } = useQuery({ queryKey: ['end-client-options', f.clientId, ''], queryFn: () => api.get(`/end-clients/options${qs({ advertiserId: f.clientId })}`) });
  const { data: types } = useQuery({ queryKey: ['catalogue-types', 'all'], queryFn: () => api.get('/campaign-catalogue/types?includeInactive=true') });
  const { data: models } = useQuery({ queryKey: ['catalogue-models', 'all'], queryFn: () => api.get('/campaign-catalogue/qualification-models?includeInactive=true') });
  const { data: cms } = useDirectory('campaign_manager,management,super_admin');
  const sc = data?.statusCounts ?? {};
  const showMoney = can('commercial.view');
  const items: any[] = data?.items ?? [];
  const groupKey = f.groupBy === 'advertiser' ? 'clientId' : f.groupBy === 'end_client' ? 'endClientId' : null;
  const groupLabel = (c: any) => (f.groupBy === 'advertiser' ? c.advertiserName : c.endClientName ?? 'No end client');
  const filtered = FILTER_KEYS.some((k) => k !== 'q' && f[k]);

  const columns: ColumnDef<any>[] = [
    {
      header: 'Campaign ID', id: 'code', enableHiding: false,
      cell: ({ row }) => {
        const c = row.original;
        const startsGroup = groupKey && (row.index === 0 || items[row.index - 1]?.[groupKey] !== c[groupKey]);
        return (
          <div>
            {startsGroup && <p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-brand-700">{groupLabel(c)}</p>}
            <p className="whitespace-nowrap font-mono text-xs text-slate-700">{c.code}</p>
            {c.externalCampaignId && <p className="whitespace-nowrap text-2xs text-slate-500">Ref {c.externalCampaignId}</p>}
          </div>
        );
      },
    },
    { header: 'Campaign name', id: 'name', cell: ({ row: { original: c } }) => <p className="min-w-[200px] font-medium text-slate-900">{c.name}</p>, enableHiding: false },
    { header: 'Advertiser', accessorKey: 'advertiserName' },
    { header: 'End client', id: 'endClient', cell: ({ row }) => row.original.endClientName ?? <span className="text-slate-400">—</span> },
    { header: 'Campaign type', accessorKey: 'campaignTypeLabel' },
    { header: 'Qualification model', id: 'model', cell: ({ row }) => row.original.qualificationModel ?? <span className="text-slate-400">Not set</span> },
    { header: 'Campaign manager', id: 'cm', cell: ({ row }) => row.original.campaignManagerName ?? <span className="text-slate-400">—</span> },
    { header: 'Status', id: 'status', cell: ({ row }) => <CampaignStatusBadge status={row.original.status} /> },
    { header: 'Target qty', id: 'target', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.targetQuantity)}</span> },
    { header: 'Delivered qty', id: 'delivered', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.deliveredQuantity)}</span> },
    { header: 'Start', id: 'start', cell: ({ row }) => <span className="whitespace-nowrap text-xs">{fmtDate(row.original.startsOn)}</span> },
    { header: 'End', id: 'end', cell: ({ row }) => <span className="whitespace-nowrap text-xs">{fmtDate(row.original.endsOn)}</span> },
    { header: 'Progress', id: 'progress', cell: ({ row: { original: c } }) => (<div className="w-28"><Progress value={c.completionPct} /><p className="mt-0.5 text-2xs text-slate-500">{fmtNumber(c.counts.accepted)} accepted</p></div>) },
    { header: 'Priority', id: 'priority', cell: ({ row }) => <PriorityBadge value={row.original.priority} /> },
    ...(showMoney ? [{ header: 'Value', id: 'value', cell: ({ row }: any) => <span className="tabular-nums">{fmtMoney(row.original.campaignValue, row.original.currency)}</span> }] : []),
  ];

  const sel = 'h-8 text-[13px]';
  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Every campaign you have access to, by advertiser and end client, from draft to archive."
        actions={can('campaigns.create') && <Button asChild><Link href="/campaigns/new"><Plus />Create campaign</Link></Button>}
      />
      <Tabs value={group} onValueChange={(v) => set({ group: v, page: null })} className="mb-4">
        <TabsList>
          {GROUPS.map(([key, label, statuses]) => (
            <TabsTrigger key={key || 'all'} value={key} count={key ? statuses.reduce((a, s) => a + (sc[s] ?? 0), 0) : Object.entries(sc).filter(([s]) => !['archived', 'cancelled'].includes(s)).reduce((a, [, n]) => a + (n as number), 0)}>{label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={f.clientId} onChange={(e) => set({ clientId: e.target.value, endClientId: null, page: null })} className={`${sel} w-48`} aria-label="Advertiser">
          <option value="">All advertisers</option>
          {advertisers?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={f.endClientId} onChange={(e) => set({ endClientId: e.target.value, page: null })} className={`${sel} w-44`} aria-label="End client">
          <option value="">All end clients</option>
          {brands?.filter((b: any) => !f.clientId || b.associated || b.id === f.endClientId).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
        <Select value={f.campaignTypeId} onChange={(e) => set({ campaignTypeId: e.target.value, page: null })} className={`${sel} w-44`} aria-label="Campaign type">
          <option value="">All types</option>
          {types?.map((t: any) => <option key={t.id} value={t.id}>{t.label}{t.active ? '' : ' (inactive)'}</option>)}
        </Select>
        <Select value={f.qualificationModelId} onChange={(e) => set({ qualificationModelId: e.target.value, page: null })} className={`${sel} w-44`} aria-label="Qualification model">
          <option value="">All qualification models</option>
          {models?.map((m: any) => <option key={m.id} value={m.id}>{m.label}{m.active ? '' : ' (inactive)'}</option>)}
        </Select>
        <Select value={f.campaignManagerId} onChange={(e) => set({ campaignManagerId: e.target.value, page: null })} className={`${sel} w-44`} aria-label="Campaign manager">
          <option value="">All campaign managers</option>
          {cms?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </Select>
        <Input value={f.country} onChange={(e) => set({ country: e.target.value, page: null })} placeholder="Target country" className={`${sel} w-36`} aria-label="Target country" />
        <span className="flex items-center gap-1 text-xs text-slate-500">
          Running
          <Input type="date" value={f.dateFrom} onChange={(e) => set({ dateFrom: e.target.value, page: null })} className={`${sel} w-36`} aria-label="From date" />
          to
          <Input type="date" value={f.dateTo} onChange={(e) => set({ dateTo: e.target.value, page: null })} className={`${sel} w-36`} aria-label="To date" />
        </span>
        <Select value={f.groupBy} onChange={(e) => set({ groupBy: e.target.value, page: null })} className={`${sel} w-44`} aria-label="Group by">
          <option value="">No grouping</option><option value="advertiser">Group by advertiser</option><option value="end_client">Group by end client</option>
        </Select>
        {filtered && <Button size="sm" variant="ghost" onClick={() => set(Object.fromEntries(FILTER_KEYS.filter((k) => k !== 'q').map((k) => [k, null])))}><X />Clear filters</Button>}
      </div>
      <DataTable
        storageKey="campaigns-v2"
        columns={columns}
        data={items}
        loading={isLoading}
        total={data?.total}
        page={page}
        pageSize={25}
        onPageChange={(p) => set({ page: p })}
        onRowClick={(c) => router.push(`/campaigns/${c.id}`)}
        emptyTitle="No campaigns match"
        emptyDescription={can('campaigns.create') ? 'Create a campaign or change the filters.' : 'Campaigns appear here once you are assigned to one.'}
        toolbar={<SearchInput value={f.q} onChange={(v) => set({ q: v, page: null })} placeholder="Search name, campaign ID, reference or end client" />}
      />
    </>
  );
}
