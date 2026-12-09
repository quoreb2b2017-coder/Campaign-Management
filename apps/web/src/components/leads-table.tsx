'use client';

import { LEAD_STAGE_LABELS, LEAD_STAGES } from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataTable, SearchInput } from '@/components/data-table';
import { LeadStageBadge } from '@/components/status';
import { api, qs } from '@/lib/api';
import { fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Server-paginated lead list with stage chips; scoped by the API to what the user may see. */
export function LeadsTable({ campaignId, toolbarExtra }: { campaignId?: string; toolbarExtra?: React.ReactNode }) {
  const router = useRouter();
  const [stage, setStage] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['leads', campaignId, stage, q, page], queryFn: () => api.get(`/leads${qs({ campaignId, stage, q, page, pageSize: 50 })}`), placeholderData: (p) => p });
  const { data: counts } = useQuery({ queryKey: ['lead-stage-counts', campaignId], queryFn: () => api.get(`/leads/stage-counts${qs({ campaignId })}`) });
  const total = counts ? Object.values(counts as Record<string, number>).reduce((a, b) => a + b, 0) : undefined;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {[['', 'All', total] as const, ...LEAD_STAGES.map((s) => [s, LEAD_STAGE_LABELS[s], counts?.[s]] as const)].map(([key, label, n]) => (
          <button key={key || 'all'} onClick={() => { setStage(key); setPage(1); }} className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', stage === key ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300')}>
            {label} <span className="opacity-70">{n ?? ''}</span>
          </button>
        ))}
      </div>
      <DataTable
        storageKey="leads"
        dense
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={50}
        onPageChange={setPage}
        onRowClick={(l: any) => router.push(`/leads/${l.id}`)}
        emptyTitle="No leads here"
        toolbar={<><SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Lead ID, email, surname, company" />{toolbarExtra}</>}
        columns={[
          { header: 'Lead', id: 'code', enableHiding: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span> },
          { header: 'Name', id: 'name', cell: ({ row: { original: l } }) => <div><p className="font-medium text-slate-900">{l.name || '—'}</p><p className="text-xs text-slate-500">{l.email}</p></div> },
          { header: 'Title', accessorKey: 'jobTitle' },
          { header: 'Company', accessorKey: 'company' },
          { header: 'Country', accessorKey: 'country' },
          ...(!campaignId ? [{ header: 'Campaign', id: 'campaign', cell: ({ row }: any) => <span className="font-mono text-xs">{row.original.campaignCode}</span> }] : []),
          { header: 'Stage', id: 'stage', cell: ({ row: { original: l } }) => <div><LeadStageBadge stage={l.stage} status={l.stageStatus} />{l.closeReason && <p className="mt-0.5 text-2xs text-slate-500">{humanize(l.closeReason)}</p>}</div> },
          { header: 'Assignee', accessorKey: 'assignee' },
          { header: 'Attempts', id: 'attempts', cell: ({ row }) => row.original.attempts || '—' },
          { header: 'Source', id: 'source', cell: ({ row }) => humanize(row.original.source) },
          { header: 'Updated', id: 'updated', cell: ({ row }) => <span className="text-xs text-slate-500">{fmtRelative(row.original.updatedAt)}</span> },
        ]}
      />
    </div>
  );
}
