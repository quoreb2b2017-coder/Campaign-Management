'use client';

import { useQuery } from '@tanstack/react-query';
import { Ban, CheckCircle2, Copy, FolderKanban, Gauge, MailX, ShieldAlert, Sparkles, Timer } from 'lucide-react';
import Link from 'next/link';
import { CategoryBarChart } from '@/components/charts';
import { DI, JOB_LABELS, JobStatusBadge } from '@/components/dice';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtNumber, fmtRelative, humanize } from '@/lib/format';

const GRADE_ORDER = ['Excellent', 'Good', 'Needs Improvement', 'Poor', 'Not scored'];

export default function DataIntelligenceOverview() {
  const can = useCan();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['dice-overview'], queryFn: () => api.get(`${DI}/overview`), refetchInterval: 15_000 });
  const { data: health } = useQuery({ queryKey: ['dice-health'], queryFn: () => api.get(`${DI}/health`), staleTime: 60_000 });
  const t = data?.totals;
  return (
    <>
      <PageHeader
        title="Data Intelligence & Cleansing"
        description="Import, profile, cleanse, validate, deduplicate, enrich and screen contact data before it reaches a campaign."
        actions={can('data_intelligence.projects.create') && <Button asChild><Link href={`${DI}/projects?new=1`}><FolderKanban />New cleansing project</Link></Button>}
      />
      {health && health.queueMode === 'inline' && (
        <Notice tone="amber" className="mb-4">Background workers are not configured (no Redis): jobs run inside the API process. Fine for small files; set REDIS_URL and run the worker for large ones.</Notice>
      )}
      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : isLoading ? (
        <Skeleton className="h-64" />
      ) : !t?.total ? (
        <Card><EmptyState icon={Sparkles} title="No data processed yet" description="Create a cleansing project and upload a CSV, XLSX or JSON file to start." action={can('data_intelligence.projects.create') ? <Button asChild><Link href={`${DI}/projects?new=1`}>Create project</Link></Button> : undefined} /></Card>
      ) : (
        <>
          <KpiStrip className="mb-3">
            <KpiCard label="Records processed" value={fmtNumber(t.total)} sub={`${fmtNumber(t.activeProjects)} active projects`} icon={FolderKanban} href={`${DI}/projects`} />
            <KpiCard label="Clean records" value={fmtNumber(t.clean)} sub="screened clear, no errors" icon={CheckCircle2} tone="good" href={`${DI}/explorer?screening=clear`} />
            <KpiCard label="Invalid" value={fmtNumber(t.invalid)} sub="invalid or disposable email, or errors" icon={MailX} href={`${DI}/validation`} />
            <KpiCard label="Duplicates" value={fmtNumber(t.duplicates)} sub="candidates, duplicates, merged" icon={Copy} href={`${DI}/duplicates`} />
            <KpiCard label="Suppressed" value={fmtNumber(t.suppressed)} icon={ShieldAlert} href={`${DI}/screening`} />
            <KpiCard label="DNC" value={fmtNumber(t.dnc)} icon={Ban} tone={t.dnc ? 'warn' : 'default'} href={`${DI}/screening?result=dnc`} />
          </KpiStrip>
          <KpiStrip className="mb-6">
            <KpiCard label="Enriched" value={fmtNumber(t.enriched)} icon={Sparkles} href={`${DI}/enrichment`} />
            <KpiCard label="Pending QC" value={fmtNumber(t.pending_qc)} tone={t.pending_qc ? 'warn' : 'default'} href={`${DI}/qc`} />
            <KpiCard label="Campaign-ready" value={fmtNumber(t.ready)} sub="QC-approved and eligible" tone="good" />
            <KpiCard label="Average quality score" value={t.avg_score ?? '—'} sub="0–100" icon={Gauge} href={`${DI}/reports`} />
            <KpiCard label="Throughput (7 days)" value={data.throughput.recordsPerSecond ? `${fmtNumber(data.throughput.recordsPerSecond)}/s` : '—'} sub={`${fmtNumber(data.throughput.recordsLast7Days)} records through import, cleanse, validate, screen`} icon={Timer} />
          </KpiStrip>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Quality grades" description="Every record scored 0–100 on email, phone, contact, company, title and location." />
              <CardBody>
                <CategoryBarChart name="Records" data={[...data.grades].sort((a: any, b: any) => GRADE_ORDER.indexOf(a.grade) - GRADE_ORDER.indexOf(b.grade)).map((g: any) => ({ label: g.grade, count: g.n }))} />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Where records are" description="Processing state across your projects." />
              <CardBody>
                <CategoryBarChart name="Records" data={data.states.map((s: any) => ({ label: humanize(s.state.toLowerCase()), count: s.n }))} />
              </CardBody>
            </Card>
          </div>
          <Card className="mt-4">
            <CardHeader title="Recent jobs" actions={<Link href={`${DI}/history`} className="text-sm font-medium text-brand-700 hover:underline">Processing history</Link>} />
            <CardBody className="p-0">
              <table className="w-full text-sm">
                <tbody>
                  {data.recentJobs.map((j: any) => (
                    <tr key={j.id} className="border-t border-slate-100 first:border-0">
                      <td className="px-4 py-2"><Link className="font-medium text-slate-900 hover:underline" href={`${DI}/projects/${j.projectId}`}>{j.project}</Link></td>
                      <td className="px-4 py-2">{JOB_LABELS[j.type] ?? j.type}</td>
                      <td className="px-4 py-2"><JobStatusBadge status={j.status} /></td>
                      <td className="px-4 py-2 tabular-nums text-slate-600">{fmtNumber(j.processed)}{j.total ? ` / ${fmtNumber(j.total)}` : ''}</td>
                      <td className="px-4 py-2 text-right text-slate-500">{fmtRelative(j.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardBody>
          </Card>
        </>
      )}
    </>
  );
}
