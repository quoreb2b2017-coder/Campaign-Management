'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtNumber } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function DistributionPage() {
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'overview');
  const { data, isLoading } = useQuery({ queryKey: ['distribution'], queryFn: () => api.get('/distribution/overview') });
  const { data: ex, isLoading: exLoading } = useQuery({ queryKey: ['exceptions'], queryFn: () => api.get('/allocation-exceptions?status=pending') });
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => api.post(`/allocation-exceptions/${id}/decide`, { approve }),
    onSuccess: () => { toast.success('Decision recorded'); qc.invalidateQueries({ queryKey: ['exceptions'] }); qc.invalidateQueries({ queryKey: ['distribution'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Campaign distribution" description="How each approved or live campaign's target is split across teams and people." />
      <Tabs value={tab === 'exceptions' ? 'exceptions' : 'overview'} onValueChange={(v) => set({ tab: v === 'overview' ? null : v })}>
        <TabsList className="mb-4">
          <TabsTrigger value="overview">Allocation overview</TabsTrigger>
          <TabsTrigger value="exceptions" count={ex?.length}>Exception requests</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <DataTable
            storageKey="distribution"
            loading={isLoading}
            data={data}
            onRowClick={(c: any) => router.push(`/campaigns/${c.id}?tab=distribution`)}
            emptyTitle="No campaigns to distribute"
            columns={[
              { header: 'Campaign', id: 'name', cell: ({ row: { original: c } }) => <div><p className="font-medium">{c.name}</p><p className="font-mono text-2xs text-slate-500">{c.code}</p></div> },
              { header: 'Status', id: 'status', cell: ({ row }) => <CampaignStatusBadge status={row.original.status} /> },
              { header: 'Target', id: 'target', cell: ({ row }) => fmtNumber(row.original.targetQuantity) },
              { header: 'Allocated', id: 'allocated', cell: ({ row: { original: c } }) => <div className="w-40"><Progress value={(c.allocated / c.targetQuantity) * 100} tone={c.allocated > c.targetQuantity ? 'amber' : 'brand'} /><span className="text-2xs text-slate-500">{fmtNumber(c.allocated)} of {fmtNumber(c.targetQuantity)}</span></div> },
              { header: 'Leads assigned', id: 'assigned', cell: ({ row }) => fmtNumber(row.original.assigned) },
              { header: 'Submitted', id: 'submitted', cell: ({ row }) => fmtNumber(row.original.submitted) },
              { header: 'Pending exceptions', id: 'ex', cell: ({ row }) => row.original.pendingExceptions || '—' },
              { header: 'Ends', id: 'ends', cell: ({ row }) => fmtDate(row.original.endsOn) },
            ]}
          />
        </TabsContent>
        <TabsContent value="exceptions">
          <DataTable
            storageKey="exceptions"
            loading={exLoading}
            data={ex}
            emptyTitle="No pending requests"
            columns={[
              { header: 'Campaign', id: 'c', cell: ({ row }) => <div><p className="font-medium">{row.original.campaignName}</p><p className="font-mono text-2xs text-slate-500">{row.original.campaignCode}</p></div> },
              { header: 'Extra', id: 'q', cell: ({ row }) => <span className="font-semibold">+{row.original.extraQuantity}</span> },
              { header: 'Reason', accessorKey: 'reason' },
              { header: 'Requested by', accessorKey: 'requestedBy' },
              { header: 'When', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
              { header: '', id: 'act', cell: ({ row }) => can('allocation.exception.approve') && <div className="flex gap-1"><Button size="sm" variant="success" onClick={() => decide.mutate({ id: row.original.id, approve: true })}>Approve</Button><Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: row.original.id, approve: false })}>Reject</Button></div> },
            ]}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
