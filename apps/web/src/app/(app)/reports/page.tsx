'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtNumber, fmtPct } from '@/lib/format';

export default function ProductivityPage() {
  const [days, setDays] = useState('30');
  const { data, isLoading } = useQuery({ queryKey: ['productivity', days], queryFn: () => api.get(`/reports/productivity?days=${days}`) });
  const rate = (a: number, b: number) => (b ? fmtPct((a / b) * 100) : '—');
  return (
    <>
      <PageHeader title="Team productivity" description="Per person, from call, submission, QA and client records." actions={<Select value={days} onChange={(e) => setDays(e.target.value)} className="w-40" aria-label="Period"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></Select>} />
      <DataTable
        storageKey="productivity"
        loading={isLoading}
        data={data}
        emptyTitle="No activity in this period"
        columns={[
          { header: 'Person', accessorKey: 'name' },
          { header: 'Calls', id: 'calls', cell: ({ row }) => fmtNumber(row.original.calls) },
          { header: 'Contact rate', id: 'cr', cell: ({ row }) => rate(row.original.contacts, row.original.calls) },
          { header: 'Submitted', id: 'sub', cell: ({ row }) => fmtNumber(row.original.submitted) },
          { header: 'QA approved', id: 'qa', cell: ({ row }) => fmtNumber(row.original.qa_approved) },
          { header: 'QA pass rate', id: 'qapr', cell: ({ row }) => rate(row.original.qa_approved, row.original.qa_approved + row.original.qa_failed) },
          { header: 'Client rejections', id: 'rej', cell: ({ row }) => fmtNumber(row.original.client_rejected) },
        ]}
      />
    </>
  );
}
