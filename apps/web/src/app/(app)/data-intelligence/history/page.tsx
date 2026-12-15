'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { RotateCcw, Square } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { DI, JOB_LABELS, JobStatusBadge, ProjectPicker, useProjectId } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, SheetContent } from '@/components/ui/dialog';
import { Select } from '@/components/ui/form';
import { DefinitionList, Progress, Skeleton } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

function duration(a?: string, b?: string) {
  if (!a) return '—';
  const s = Math.round(((b ? new Date(b) : new Date()).getTime() - new Date(a).getTime()) / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export default function HistoryPage() {
  const url = useUrlState();
  const [projectId, setProjectId] = useProjectId();
  const [all, setAll] = useState(!url.get('project'));
  const status = url.get('status');
  const type = url.get('type');
  const page = Number(url.get('page', '1'));
  const [open, setOpen] = useState<string | null>(null);
  const pid = all ? '' : projectId;
  const { data, isLoading, refetch } = useQuery({ queryKey: ['dice-jobs', pid, status, type, page], queryFn: () => api.get(`${DI}/jobs${qs({ projectId: pid, status, type, page, pageSize: 50 })}`), refetchInterval: 5000 });
  const { data: job } = useQuery({ queryKey: ['dice-job-detail', open], queryFn: () => api.get(`${DI}/jobs/${open}`), enabled: !!open, refetchInterval: 3000 });
  const act = useMutation({ mutationFn: ({ id, op }: { id: string; op: 'retry' | 'cancel' }) => api.post(`${DI}/jobs/${id}/${op}`), onSuccess: (_, v) => { toast.success(v.op === 'retry' ? 'Re-queued; it resumes from its last checkpoint' : 'Cancel requested; the job stops at the next batch'); refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <>
      <PageHeader title="Processing history" description="Every import, cleansing, validation, deduplication, enrichment, screening, export and promotion job, with progress, attempts and errors." />
      <DataTable
        storageKey="dice-jobs"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={50}
        onPageChange={(p) => url.set({ page: p })}
        onRowClick={(r: any) => setOpen(r.id)}
        emptyTitle="No jobs"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={all ? 'all' : 'project'} onChange={(e) => setAll(e.target.value === 'all')} className="w-40"><option value="all">All projects</option><option value="project">One project</option></Select>
            {!all && <ProjectPicker value={projectId} onChange={setProjectId} />}
            <Select value={type} onChange={(e) => url.set({ type: e.target.value, page: null })} className="w-48"><option value="">All job types</option>{Object.entries(JOB_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select value={status} onChange={(e) => url.set({ status: e.target.value, page: null })} className="w-40"><option value="">Any status</option>{['queued', 'running', 'completed', 'failed', 'dead', 'cancelled'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
          </div>
        }
        columns={[
          { header: 'Job', id: 'type', cell: ({ row }) => <div><p className="font-medium">{JOB_LABELS[row.original.type] ?? row.original.type}</p>{row.original.fileName && <p className="text-xs text-slate-500">{row.original.fileName}</p>}</div> },
          { header: 'Project', id: 'p', cell: ({ row }) => <Link href={`${DI}/projects/${row.original.projectId}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{row.original.projectCode}</Link> },
          { header: 'Status', id: 'st', cell: ({ row }) => <div className="flex items-center gap-1"><JobStatusBadge status={row.original.status} />{row.original.attempts > 1 && <Badge>attempt {row.original.attempts}</Badge>}</div> },
          { header: 'Progress', id: 'prog', cell: ({ row }) => <div className="w-40"><Progress value={row.original.total ? (row.original.processed / row.original.total) * 100 : row.original.status === 'completed' ? 100 : 0} tone={row.original.status === 'failed' || row.original.status === 'dead' ? 'red' : 'brand'} /><p className="mt-0.5 text-xs tabular-nums text-slate-500">{fmtNumber(row.original.processed)}{row.original.total ? ` / ${fmtNumber(row.original.total)}` : ''}</p></div> },
          { header: 'Duration', id: 'dur', cell: ({ row }) => duration(row.original.startedAt, row.original.finishedAt) },
          { header: 'Requested by', accessorKey: 'requestedBy' },
          { header: 'Created', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
          { header: '', id: 'act', cell: ({ row }) => (
            <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              {['failed', 'dead', 'cancelled'].includes(row.original.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: row.original.id, op: 'retry' })}><RotateCcw />Retry</Button>}
              {['queued', 'running'].includes(row.original.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: row.original.id, op: 'cancel' })}><Square />Cancel</Button>}
            </div>
          ) },
        ]}
      />
      <Dialog open={!!open} onOpenChange={(v) => !v && setOpen(null)}>
        <SheetContent wide title={job ? `${JOB_LABELS[job.type] ?? job.type}` : 'Job'} description={job ? `Job ${job.id}` : undefined}>
          {!job ? <Skeleton className="h-64" /> : (
            <div className="space-y-4">
              <DefinitionList items={[['Status', <JobStatusBadge key="s" status={job.status} />], ['Attempts', job.attempts], ['Processed', `${fmtNumber(job.processed)}${job.total ? ` / ${fmtNumber(job.total)}` : ''}`], ['Failed rows', fmtNumber(job.failed)], ['Started', fmtDateTime(job.startedAt)], ['Finished', fmtDateTime(job.finishedAt)], ['Duration', duration(job.startedAt, job.finishedAt)], ['Checkpoint', job.checkpoint ?? '—']]} />
              {job.error && <pre className="whitespace-pre-wrap rounded-md bg-red-50 p-3 text-xs text-red-800">{job.error}</pre>}
              {job.result && <div><p className="mb-1 text-xs font-medium text-slate-500">Result</p><pre className="max-h-64 overflow-auto rounded-md bg-slate-50 p-3 text-xs">{JSON.stringify(job.result, null, 2)}</pre></div>}
              <div>
                <p className="mb-1 text-xs font-medium text-slate-500">Events</p>
                <ul className="space-y-1 text-sm">{job.events.map((e: any) => <li key={e.id} className="flex gap-2"><span className="w-28 shrink-0 text-xs text-slate-500">{fmtDateTime(e.createdAt)}</span><Badge tone={e.level === 'error' ? 'red' : e.level === 'warn' ? 'amber' : 'gray'}>{e.level}</Badge><span className="[overflow-wrap:anywhere]">{e.message}</span></li>)}</ul>
              </div>
            </div>
          )}
        </SheetContent>
      </Dialog>
    </>
  );
}
