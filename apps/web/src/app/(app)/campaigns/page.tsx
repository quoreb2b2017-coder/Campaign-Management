'use client';

import { CAMPAIGN_TYPE_LABELS, CAMPAIGN_TYPES, CampaignType } from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge, PriorityBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Progress } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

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

export default function CampaignsPage() {
  const router = useRouter();
  const can = useCan();
  const { get, set } = useUrlState();
  const group = get('group');
  const page = Number(get('page', '1'));
  const q = get('q');
  const type = get('type');
  const clientId = get('clientId');
  const { data, isLoading } = useQuery({ queryKey: ['campaigns', group, page, q, type, clientId], queryFn: () => api.get(`/campaigns${qs({ group, page, q, type, clientId, pageSize: 25 })}`), placeholderData: (p) => p });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const sc = data?.statusCounts ?? {};
  const showMoney = can('commercial.view');

  const columns: ColumnDef<any>[] = [
    { header: 'Campaign', id: 'name', cell: ({ row: { original: c } }) => (<div className="min-w-[220px]"><p className="font-medium text-slate-900">{c.name}</p><p className="font-mono text-2xs text-slate-500">{c.code}</p></div>), enableHiding: false },
    { header: 'Client', accessorKey: 'clientName' },
    { header: 'Type', id: 'type', cell: ({ row }) => CAMPAIGN_TYPE_LABELS[row.original.type as CampaignType] ?? row.original.type },
    { header: 'Status', id: 'status', cell: ({ row }) => <CampaignStatusBadge status={row.original.status} /> },
    { header: 'Priority', id: 'priority', cell: ({ row }) => <PriorityBadge value={row.original.priority} /> },
    { header: 'Progress', id: 'progress', cell: ({ row: { original: c } }) => (<div className="w-32"><Progress value={c.completionPct} /><p className="mt-0.5 text-2xs text-slate-500">{fmtNumber(c.counts.accepted)} / {fmtNumber(c.targetQuantity)} accepted</p></div>) },
    { header: 'In QA', id: 'qa', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.counts.pendingQa)}</span> },
    { header: 'Delivered', id: 'delivered', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.counts.delivered)}</span> },
    ...(showMoney ? [{ header: 'Value', id: 'value', cell: ({ row }: any) => <span className="tabular-nums">{fmtMoney(row.original.campaignValue, row.original.currency)}</span> }] : []),
    { header: 'Dates', id: 'dates', cell: ({ row: { original: c } }) => <span className="whitespace-nowrap text-xs">{fmtDate(c.startsOn)} – {fmtDate(c.endsOn)}</span> },
    { header: 'Owner', accessorKey: 'ownerName' },
  ];

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Every campaign you have access to, from draft to archive."
        actions={can('campaigns.create') && <Button asChild><Link href="/campaigns/new"><Plus />Create campaign</Link></Button>}
      />
      <Tabs value={group} onValueChange={(v) => set({ group: v, page: null })} className="mb-4">
        <TabsList>
          {GROUPS.map(([key, label, statuses]) => (
            <TabsTrigger key={key || 'all'} value={key} count={key ? statuses.reduce((a, s) => a + (sc[s] ?? 0), 0) : Object.entries(sc).filter(([s]) => !['archived', 'cancelled'].includes(s)).reduce((a, [, n]) => a + (n as number), 0)}>{label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable
        storageKey="campaigns"
        columns={columns}
        data={data?.items}
        loading={isLoading}
        total={data?.total}
        page={page}
        pageSize={25}
        onPageChange={(p) => set({ page: p })}
        onRowClick={(c) => router.push(`/campaigns/${c.id}`)}
        emptyTitle="No campaigns match"
        emptyDescription={can('campaigns.create') ? 'Create a campaign or change the filters.' : 'Campaigns appear here once you are assigned to one.'}
        toolbar={
          <>
            <SearchInput value={q} onChange={(v) => set({ q: v, page: null })} placeholder="Search name, code, external ID" />
            <Select value={type} onChange={(e) => set({ type: e.target.value, page: null })} className="h-8 w-48 text-[13px]" aria-label="Type">
              <option value="">All types</option>
              {CAMPAIGN_TYPES.map((t) => <option key={t} value={t}>{CAMPAIGN_TYPE_LABELS[t]}</option>)}
            </Select>
            <Select value={clientId} onChange={(e) => set({ clientId: e.target.value, page: null })} className="h-8 w-48 text-[13px]" aria-label="Client">
              <option value="">All clients</option>
              {clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </>
        }
      />
    </>
  );
}
