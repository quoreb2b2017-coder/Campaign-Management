'use client';

import { useQuery } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { ImportDialog } from '@/components/import-dialog';
import { PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDateTime, fmtNumber } from '@/lib/format';

export default function AudiencePage() {
  const [campaignId, setCampaignId] = useState('');
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['imports'], queryFn: () => api.get('/imports'), refetchInterval: 5000 });
  const { data: camps } = useQuery({ queryKey: ['campaigns', 'importable'], queryFn: () => api.get('/campaigns?pageSize=200&status=approved,scheduled,live,paused') });
  return (
    <>
      <PageHeader
        title="Lead imports"
        description="Audience files loaded into campaigns. Contacts are matched by email so a person is stored once across every campaign."
        actions={
          <>
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="w-72" aria-label="Campaign">
              <option value="">Choose a campaign to import into…</option>
              {camps?.items?.map((c: any) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </Select>
            <Button disabled={!campaignId} onClick={() => setOpen(true)}><Upload />Import file</Button>
          </>
        }
      />
      <DataTable
        storageKey="imports"
        loading={isLoading}
        data={data}
        emptyTitle="No imports yet"
        columns={[
          { header: 'File', id: 'file', cell: ({ row }) => <span className="font-medium">{row.original.fileName}</span> },
          { header: 'Campaign', id: 'campaign', cell: ({ row }) => <Link href={`/campaigns/${row.original.campaignId}?tab=leads`} className="font-mono text-xs text-brand-700 hover:underline">{row.original.campaignCode}</Link> },
          { header: 'Status', id: 'status', cell: ({ row }) => <StatusBadge value={row.original.status} /> },
          { header: 'Rows', id: 'rows', cell: ({ row }) => fmtNumber(row.original.totalRows) },
          { header: 'New leads', id: 'created', cell: ({ row }) => <span className="font-medium text-emerald-700">{fmtNumber(row.original.createdCount)}</span> },
          { header: 'Duplicates', id: 'dup', cell: ({ row }) => fmtNumber(row.original.duplicateCount) },
          { header: 'Rejected', id: 'err', cell: ({ row }) => <span className={row.original.errorCount ? 'text-red-600' : ''}>{fmtNumber(row.original.errorCount)}</span> },
          { header: 'By', accessorKey: 'by' },
          { header: 'Started', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
        ]}
      />
      {campaignId && <ImportDialog campaignId={campaignId} open={open} onOpenChange={setOpen} />}
    </>
  );
}
