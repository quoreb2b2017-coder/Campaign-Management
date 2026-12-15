'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { DI, ProjectPicker, useProjectId } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, qs } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function DiceAuditPage() {
  const url = useUrlState();
  const [projectId, setProjectId] = useProjectId();
  const [all, setAll] = useState(!url.get('project'));
  const page = Number(url.get('page', '1'));
  const pid = all ? '' : projectId;
  const { data, isLoading } = useQuery({ queryKey: ['dice-audit', pid, page], queryFn: () => api.get(`${DI}/audit${qs({ projectId: pid, page, pageSize: 100 })}`) });
  return (
    <>
      <PageHeader title="Audit trail" description="Who uploaded, mapped, cleansed, merged, enriched, approved, exported, promoted or changed a DNC or suppression entry, and when." />
      <Notice tone="blue" className="mb-4">Entries are hash-chained with the rest of the Leadsmatics audit log; any change to a past entry breaks the chain and shows in Administration › Audit log.</Notice>
      <DataTable
        storageKey="dice-audit"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={100}
        onPageChange={(p) => url.set({ page: p })}
        emptyTitle="No entries"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={all ? 'all' : 'project'} onChange={(e) => setAll(e.target.value === 'all')} className="w-44"><option value="all">Everything</option><option value="project">One project</option></Select>
            {!all && <ProjectPicker value={projectId} onChange={setProjectId} />}
          </div>
        }
        columns={[
          { header: 'When', id: 'at', cell: ({ row }) => <span className="whitespace-nowrap">{fmtDateTime(row.original.occurredAt)}</span> },
          { header: 'Who', id: 'who', cell: ({ row }) => row.original.actor ?? 'system' },
          { header: 'Action', id: 'action', cell: ({ row }) => <Badge tone={/dnc|suppression/.test(row.original.action) ? 'red' : /export|promote/.test(row.original.action) ? 'brand' : 'gray'}>{row.original.action}</Badge> },
          { header: 'On', id: 'on', cell: ({ row }) => <span className="text-xs text-slate-500">{row.original.entityType}</span> },
          { header: 'Details', id: 'sum', cell: ({ row }) => <span className="[overflow-wrap:anywhere]">{row.original.summary ?? '—'}</span> },
        ]}
      />
    </>
  );
}
