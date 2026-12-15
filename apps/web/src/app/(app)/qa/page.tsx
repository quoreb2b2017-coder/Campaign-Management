'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { ReviewQueue } from '@/components/review/queue';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtNumber } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

/**
 * Lead QA. Reviewers work the shared queue plus leads assigned to them; QA managers assign and reassign, resolve
 * escalations and follow reviewer workload.
 */
export default function QaQueuePage() {
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const manager = can('qa.assign');
  const { get, set } = useUrlState();
  const tab = get('view', can('qa.review') && !manager ? 'available' : 'all');
  const [selected, setSelected] = useState<any[]>([]);
  const [reviewer, setReviewer] = useState('');
  const showWorkload = manager || can('qa.reports.view');
  const { data: work } = useQuery({ queryKey: ['qa-workload'], queryFn: () => api.get('/qa/workload'), enabled: showWorkload });
  const assign = useMutation({
    mutationFn: () => api.post('/qa/assign', { leadIds: selected.map((l) => l.id), reviewerId: reviewer === '__release' ? null : reviewer }),
    onSuccess: (r) => { toast.success(`${r.assigned} lead(s) ${reviewer === '__release' ? 'returned to the shared queue' : 'assigned'}`); setSelected([]); setReviewer(''); qc.invalidateQueries({ queryKey: ['review-queue'] }); qc.invalidateQueries({ queryKey: ['qa-workload'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const views: Array<[string, string]> = manager
    ? [['all', 'All in QA'], ['unassigned', 'Unassigned'], ['escalated', 'Escalations'], ...(can('qa.review') ? [['mine', 'Assigned to me'] as [string, string]] : []), ['reviewers', 'Reviewers']]
    : [['available', 'My queue'], ['mine', 'Assigned to me'], ...(showWorkload ? [['reviewers', 'Reviewers'] as [string, string]] : [])];
  return (
    <>
      <PageHeader title="Quality assurance" description="Submitted leads, oldest first. You review the frozen submission; you cannot edit it, review your own leads or resolve an escalation you raised." />
      {work && (
        <KpiStrip>
          <KpiCard label="Waiting for QA" value={fmtNumber(work.totals.pending)} />
          <KpiCard label="Unassigned" value={fmtNumber(work.totals.unassigned)} />
          <KpiCard label="Escalations" value={fmtNumber(work.totals.escalated)} tone={work.totals.escalated ? 'warn' : 'default'} />
          <KpiCard label="Active reviewers" value={fmtNumber(work.reviewers.length)} />
        </KpiStrip>
      )}
      <Tabs value={tab} onValueChange={(v) => { setSelected([]); set({ view: v }); }} className="my-4">
        <TabsList>{views.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList>
      </Tabs>
      {tab === 'reviewers' ? (
        <Card>
          <CardHeader title="Reviewer workload and outcomes" description="Last 30 days, for leads in your scope. Turnaround runs from the lead entering QA to the decision." />
          {!work ? <Skeleton className="h-40" /> : !work.reviewers.length ? <EmptyState title="No QA reviewers" /> : (
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Reviewer', 'Assigned now', 'Decided today', 'Decided (30d)', 'Approved', 'Rework', 'Rejected', 'Escalated', 'Avg turnaround'].map((h, i) => <th key={h} className={`px-4 py-2 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
              <tbody>{work.reviewers.map((r: any) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-medium">{r.fullName}</td>
                  {['assigned', 'today', 'decided30', 'approved', 'rework', 'rejected', 'escalated'].map((k) => <td key={k} className="px-4 py-2 text-right tabular-nums">{fmtNumber(r[k])}</td>)}
                  <td className="px-4 py-2 text-right tabular-nums">{r.avgTurnaroundHours === null ? '—' : `${r.avgTurnaroundHours} h`}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      ) : (
        <ReviewQueue
          path="/qa/queue"
          base="/qa"
          view={tab}
          empty={tab === 'escalated' ? 'No escalations' : 'Nothing waiting for QA'}
          selectable={manager}
          onSelectionChange={setSelected}
          toolbarExtra={manager && selected.length > 0 && (
            <span className="flex items-center gap-2">
              <Select value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="h-8 w-56 text-[13px]" aria-label="Reviewer">
                <option value="">Assign {selected.length} to…</option>
                {work?.reviewers.filter((r: any) => r.id !== me.id || can('qa.review')).map((r: any) => <option key={r.id} value={r.id}>{r.fullName} ({r.assigned} assigned)</option>)}
                <option value="__release">Return to shared queue</option>
              </Select>
              <Button size="sm" disabled={!reviewer} loading={assign.isPending} onClick={() => assign.mutate()}><UserCheck />Apply</Button>
            </span>
          )}
        />
      )}
    </>
  );
}
