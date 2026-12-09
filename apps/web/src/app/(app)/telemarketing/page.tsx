'use client';

import { useQuery } from '@tanstack/react-query';
import { Clock, Moon, PhoneCall, RotateCcw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { LeadStageBadge, PriorityBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { api, qs } from '@/lib/api';
import { DISPOSITION_LABELS, Disposition } from '@leadsmatics/contracts';
import { fmtDateTime, fmtNumber } from '@/lib/format';

export default function QueuePage() {
  const router = useRouter();
  const [campaignId, setCampaignId] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['queue', campaignId], queryFn: () => api.get(`/calling/queue${qs({ campaignId })}`), refetchInterval: 30_000 });
  const { data: stats } = useQuery({ queryKey: ['calling-stats'], queryFn: () => api.get('/calling/stats') });
  const campaigns = [...new Map((data ?? []).map((l: any) => [l.campaignId, { id: l.campaignId, code: l.campaignCode, name: l.campaignName }])).values()] as any[];
  const next = data?.find((l: any) => l.insideCallingWindow);
  return (
    <>
      <PageHeader
        title="My queue"
        description="Ordered for you: QA rework first, then callbacks that are due, then priority. Contacts outside their local calling hours are flagged."
        actions={<>{next && <Button onClick={() => router.push(`/telemarketing/${next.id}`)}><PhoneCall />Start next call</Button>}</>}
      />
      <KpiStrip className="mb-5">
        <KpiCard label="In my queue" value={fmtNumber(stats?.queue)} icon={PhoneCall} />
        <KpiCard label="Callbacks due" value={fmtNumber(stats?.callbacksDue)} tone={stats?.callbacksDue ? 'warn' : 'default'} icon={Clock} />
        <KpiCard label="Rework from QA" value={fmtNumber(stats?.rework)} tone={stats?.rework ? 'warn' : 'default'} icon={RotateCcw} />
        <KpiCard label="Calls today" value={fmtNumber(stats?.callsToday)} />
        <KpiCard label="Submitted this week" value={fmtNumber(stats?.submittedThisWeek)} />
        <KpiCard label="Approved this week" value={fmtNumber(stats?.approvedThisWeek)} />
      </KpiStrip>
      <DataTable
        storageKey="queue"
        loading={isLoading}
        data={data}
        onRowClick={(l: any) => router.push(`/telemarketing/${l.id}`)}
        emptyTitle="Your queue is empty"
        emptyDescription="New leads appear here when your team leader assigns them."
        toolbar={
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="h-8 w-72 text-[13px]" aria-label="Campaign">
            <option value="">All my campaigns</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </Select>
        }
        columns={[
          { header: 'Contact', id: 'name', cell: ({ row: { original: l } }) => <div><p className="font-medium text-slate-900">{l.name}</p><p className="text-xs text-slate-500">{l.jobTitle} · {l.company}</p></div> },
          { header: 'Country', id: 'country', cell: ({ row: { original: l } }) => <span className="flex items-center gap-1">{l.country}{!l.insideCallingWindow && <span title="Outside local calling hours"><Moon className="h-3.5 w-3.5 text-slate-400" /></span>}</span> },
          { header: 'Campaign', id: 'campaign', cell: ({ row }) => <div><span className="font-mono text-xs">{row.original.campaignCode}</span> <PriorityBadge value={row.original.priority} /></div> },
          { header: 'Status', id: 'stage', cell: ({ row: { original: l } }) => <div className="flex flex-wrap gap-1"><LeadStageBadge stage={l.stage} status={l.stageStatus} />{l.callbackDue && <Badge tone="amber">Callback due</Badge>}</div> },
          { header: 'Attempts', id: 'attempts', cell: ({ row }) => row.original.attempts },
          { header: 'Last outcome', id: 'last', cell: ({ row }) => (row.original.lastDisposition ? DISPOSITION_LABELS[row.original.lastDisposition as Disposition] : '—') },
          { header: 'Follow-up', id: 'fu', cell: ({ row }) => fmtDateTime(row.original.nextFollowUpAt) },
        ]}
      />
    </>
  );
}
