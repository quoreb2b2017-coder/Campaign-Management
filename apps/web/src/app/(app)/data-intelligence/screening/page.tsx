'use client';

import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { DI, JobProgress, personName, ProjectScoped, RecordSheet, RunJobButton, ScreeningBadge, useJobWatcher } from '@/components/dice';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function ScreeningPage() {
  const can = useCan();
  return (
    <>
      <PageHeader
        title="Suppression screening"
        description="Every record is checked against global, client and campaign suppression lists and the DNC vault. A match blocks the record; no score, enrichment, QC decision or role can override it."
        actions={<>
          {can('leads.import') && <Button asChild variant="secondary"><Link href="/audience/suppressions">Suppression lists</Link></Button>}
          {can('dnc.view') && <Button asChild variant="secondary"><Link href={`${DI}/dnc`}>DNC vault</Link></Button>}
        </>}
      />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const url = useUrlState();
  const result = url.get('result');
  const page = Number(url.get('page', '1'));
  const watcher = useJobWatcher();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['dice-screening', projectId, result, page], queryFn: () => api.get(`${DI}/screening/results${qs({ projectId, result, page, pageSize: 50 })}`) });
  const n = (s: string) => data?.summary.find((x: any) => x.status === s)?.n ?? 0;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <RunJobButton projectId={projectId} type="screen" endpoint={`${DI}/screening/run`} perm="data_intelligence.screening.run" watcher={watcher} label="Screen all records now" variant="primary" />
        <p className="text-sm text-slate-500">Screening also runs automatically before QC approval, export, promotion, allocation, every call and every delivery.</p>
      </div>
      <JobProgress job={watcher.job} />
      {isLoading || !data ? <Skeleton className="h-96" /> : (
        <>
          <KpiStrip className="mb-4">
            <KpiCard label="Clear" value={fmtNumber(n('clear'))} tone="good" icon={ShieldCheck} />
            <KpiCard label="Suppressed" value={fmtNumber(n('suppressed'))} tone={n('suppressed') ? 'warn' : 'default'} />
            <KpiCard label="DNC" value={fmtNumber(n('dnc'))} tone={n('dnc') ? 'warn' : 'default'} />
            <KpiCard label="Screening failed" value={fmtNumber(n('error'))} tone={n('error') ? 'warn' : 'default'} sub="treated as blocked" />
            <KpiCard label="Not screened" value={fmtNumber(n('unscreened'))} tone={n('unscreened') ? 'warn' : 'default'} />
          </KpiStrip>
          {n('error') > 0 && <Notice tone="red" className="mb-4">Some checks could not complete. Those records are treated as blocked until screening succeeds; run screening again.</Notice>}
          <Card className="mb-4">
            <CardHeader title="Screening history" description="Each check is kept with its stage and result; history cannot be edited." />
            <table className="w-full text-sm">
              <tbody>
                {data.history.map((h: any, i: number) => (
                  <tr key={i} className="border-t border-slate-100 first:border-0"><td className="px-4 py-2">{humanize(h.stage)}</td><td className="px-4 py-2"><ScreeningBadge value={h.result} /></td><td className="px-4 py-2 tabular-nums">{fmtNumber(h.n)}</td><td className="px-4 py-2 text-right text-slate-500">last {fmtDateTime(h.lastAt)}</td></tr>
                ))}
                {!data.history.length && <tr><td className="px-4 py-6 text-center text-slate-500">Not screened yet.</td></tr>}
              </tbody>
            </table>
          </Card>
          <DataTable
            storageKey="dice-screening"
            data={data.items}
            total={data.total}
            page={page}
            pageSize={50}
            onPageChange={(p) => url.set({ page: p })}
            onRowClick={(r: any) => setOpen(r.id)}
            emptyTitle="No blocked records"
            toolbar={<Select value={result} onChange={(e) => url.set({ result: e.target.value, page: null })} className="w-48"><option value="">All blocked</option><option value="dnc">DNC</option><option value="suppressed">Suppressed</option><option value="error">Screening failed</option><option value="clear">Clear</option></Select>}
            columns={[
              { header: 'Row', accessorKey: 'rowNo' },
              { header: 'Contact', id: 'name', cell: ({ row }) => personName(row.original.current) },
              { header: 'Company', id: 'co', cell: ({ row }) => row.original.current?.company_name ?? '—' },
              { header: 'Result', id: 'res', cell: ({ row }) => <ScreeningBadge value={row.original.screeningStatus} /> },
              { header: 'Matched', id: 'm', cell: ({ row }) => <div className="flex flex-wrap gap-1">{(row.original.matches ?? []).map((m: any, i: number) => <Badge key={i} tone={m.vault === 'suppression' ? 'amber' : 'red'}>{m.error ? 'error' : `${m.vault === 'contact_flag' ? 'contact DNC flag' : m.vault} · ${m.kind} · ${m.scope}${m.source ? ` · ${humanize(m.source)}` : ''}`}</Badge>)}</div> },
              { header: 'Stage', id: 'stage', cell: ({ row }) => humanize(row.original.stage) },
              { header: 'Screened', id: 'at', cell: ({ row }) => fmtDateTime(row.original.screenedAt) },
            ]}
          />
        </>
      )}
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
    </>
  );
}
