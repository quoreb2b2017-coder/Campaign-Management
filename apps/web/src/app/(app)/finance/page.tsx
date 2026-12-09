'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge } from '@/components/status';
import { Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, qs } from '@/lib/api';
import { fmtMoney, fmtNumber, fmtPct } from '@/lib/format';

export default function FinancePage() {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['finance', status], queryFn: () => api.get(`/finance/campaigns${qs({ status })}`) });
  const totals = Object.entries(data?.totals ?? {}) as Array<[string, any]>;
  return (
    <>
      <PageHeader title="Finance & billing" description="Revenue is counted on client-accepted leads only. Values are per campaign currency." actions={<Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-56" aria-label="Status"><option value="">Live, paused, completing, reconciled</option><option value="delivery_complete">Ready to reconcile</option><option value="reconciled">Reconciled</option></Select>} />
      {totals.map(([cur, t]) => (
        <KpiStrip key={cur} className="mb-4">
          <KpiCard label={`Contracted value (${cur})`} value={fmtMoney(t.campaignValue, cur)} />
          <KpiCard label={`Accepted revenue (${cur})`} value={fmtMoney(t.acceptedValue, cur)} />
          <KpiCard label={`Awaiting client decision (${cur})`} value={fmtMoney(t.pendingValue, cur)} />
        </KpiStrip>
      ))}
      <Notice tone="blue" className="mb-4">To reconcile a campaign, open it once delivery is complete and use “Reconcile” in the actions menu (Finance only).</Notice>
      <DataTable
        storageKey="finance"
        loading={isLoading}
        data={data?.items}
        onRowClick={(c: any) => router.push(`/campaigns/${c.id}`)}
        columns={[
          { header: 'Campaign', id: 'name', cell: ({ row: { original: c } }) => <div><p className="font-medium">{c.name}</p><p className="font-mono text-2xs text-slate-500">{c.code} · {c.client}</p></div> },
          { header: 'Status', id: 'status', cell: ({ row }) => <CampaignStatusBadge status={row.original.status} /> },
          { header: 'CPL', id: 'cpl', cell: ({ row }) => fmtMoney(row.original.cpl, row.original.currency) },
          { header: 'Target', id: 'target', cell: ({ row }) => fmtNumber(row.original.targetQuantity) },
          { header: 'Value', id: 'value', cell: ({ row }) => fmtMoney(row.original.campaignValue, row.original.currency) },
          { header: 'Delivered', id: 'del', cell: ({ row }) => fmtNumber(row.original.delivered) },
          { header: 'Accepted', id: 'acc', cell: ({ row }) => fmtNumber(row.original.accepted) },
          { header: 'Rejected', id: 'rej', cell: ({ row }) => `${fmtNumber(row.original.rejected)} (${fmtPct(row.original.rejectionRatePct)})` },
          { header: 'Accepted revenue', id: 'rev', cell: ({ row }) => <span className="font-medium">{fmtMoney(row.original.acceptedValue, row.original.currency)}</span> },
          { header: 'Awaiting decision', id: 'pend', cell: ({ row }) => fmtMoney(row.original.pendingValue, row.original.currency) },
          { header: 'Completion', id: 'comp', cell: ({ row }) => fmtPct(row.original.completionPct, 0) },
        ]}
      />
    </>
  );
}
