'use client';

import { useQuery } from '@tanstack/react-query';
import { CategoryBarChart } from '@/components/charts';
import { DI, ProjectScoped, SeverityBadge } from '@/components/dice';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Progress, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fmtNumber, humanize } from '@/lib/format';

const GRADE_ORDER = ['Excellent', 'Good', 'Needs Improvement', 'Poor', 'Not scored'];

export default function ReportsPage() {
  return (
    <>
      <PageHeader title="Data quality reports" description="Completeness before and after cleansing, validation outcomes, duplicates, enrichment and compliance for one project. Every number is computed from the records." />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['dice-report', projectId], queryFn: () => api.get(`${DI}/reports?projectId=${projectId}`) });
  if (isLoading || !data) return <Skeleton className="h-96" />;
  const s = data.summary;
  const enr = data.enrichment.reduce((acc: Record<string, Record<string, number>>, e: any) => { (acc[e.provider] ??= {})[e.status] = e.n; return acc; }, {});
  return (
    <div className="space-y-4">
      <KpiStrip>
        <KpiCard label="Records" value={fmtNumber(s.total)} sub={`${fmtNumber(s.merged)} merged away`} />
        <KpiCard label="Average quality score" value={s.avg_score ?? '—'} />
        <KpiCard label="Campaign-ready" value={fmtNumber(s.ready)} tone="good" sub={s.total ? `${Math.round((s.ready / s.total) * 100)}% of records` : undefined} />
        <KpiCard label="Invalid email / phone" value={`${fmtNumber(s.invalid_email)} / ${fmtNumber(s.invalid_phone)}`} />
        <KpiCard label="Duplicates / candidates" value={`${fmtNumber(s.duplicates)} / ${fmtNumber(s.candidates)}`} />
        <KpiCard label="Suppressed / DNC" value={`${fmtNumber(s.suppressed)} / ${fmtNumber(s.dnc)}`} tone={s.unscreened ? 'warn' : 'default'} sub={s.unscreened ? `${fmtNumber(s.unscreened)} not screened` : 'all screened'} />
      </KpiStrip>
      <Card>
        <CardHeader title="Field completeness" description="Share of records with a value as supplied, and now (after standardisation, derived fields and approved enrichment)." />
        <CardBody className="p-0">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">Field</th><th className="px-4 py-2 font-medium">As supplied</th><th className="px-4 py-2 font-medium">Now</th><th className="px-4 py-2 text-right font-medium">Change</th></tr></thead>
            <tbody>
              {data.completeness.map((c: any) => (
                <tr key={c.field} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-medium">{c.label}</td>
                  <td className="w-64 px-4 py-2"><div className="flex items-center gap-2"><Progress value={c.before * 100} tone="amber" /><span className="w-10 text-right tabular-nums">{Math.round(c.before * 100)}%</span></div></td>
                  <td className="w-64 px-4 py-2"><div className="flex items-center gap-2"><Progress value={c.after * 100} tone="green" /><span className="w-10 text-right tabular-nums">{Math.round(c.after * 100)}%</span></div></td>
                  <td className="px-4 py-2 text-right tabular-nums">{c.after > c.before ? `+${Math.round((c.after - c.before) * 100)} pts` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardBody>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card><CardHeader title="Quality grades" /><CardBody><CategoryBarChart name="Records" data={[...data.grades].sort((a: any, b: any) => GRADE_ORDER.indexOf(a.grade) - GRADE_ORDER.indexOf(b.grade)).map((g: any) => ({ label: g.grade, count: g.n }))} /></CardBody></Card>
        <Card><CardHeader title="Email status" /><CardBody><CategoryBarChart name="Records" data={data.emailStatus.map((e: any) => ({ label: humanize(String(e.status).toLowerCase()), count: e.n }))} /></CardBody></Card>
        <Card><CardHeader title="Phone status" /><CardBody><CategoryBarChart name="Records" data={data.phoneStatus.map((e: any) => ({ label: humanize(String(e.status).toLowerCase()), count: e.n }))} /></CardBody></Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Why records are not campaign-ready" description="A record can have several reasons." />
          <CardBody>{data.readinessReasons.length ? <CategoryBarChart name="Records" data={data.readinessReasons.map((r: any) => ({ label: r.reason, count: r.n }))} /> : <p className="text-sm text-slate-500">Every remaining record is ready.</p>}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Top open issues" />
          <table className="w-full text-sm"><tbody>{data.issues.map((i: any) => <tr key={`${i.code}-${i.severity}`} className="border-t border-slate-100 first:border-0"><td className="px-4 py-2"><SeverityBadge value={i.severity} /></td><td className="px-4 py-2 font-mono text-xs">{i.code}</td><td className="px-4 py-2 text-right tabular-nums">{fmtNumber(i.n)}</td></tr>)}</tbody></table>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Enrichment by source" />
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">Source</th><th className="px-4 py-2 font-medium">Pending</th><th className="px-4 py-2 font-medium">Approved</th><th className="px-4 py-2 font-medium">Rejected</th><th className="px-4 py-2 font-medium">Unresolved</th></tr></thead>
            <tbody>{(Object.entries(enr) as Array<[string, Record<string, number>]>).map(([p, v]) => <tr key={p} className="border-t border-slate-100"><td className="px-4 py-2">{p}</td>{['pending', 'approved', 'rejected', 'unresolved'].map((k) => <td key={k} className="px-4 py-2 tabular-nums">{fmtNumber(v[k] ?? 0)}</td>)}</tr>)}</tbody>
          </table>
          {!data.enrichment.length && <p className="px-4 pb-4 text-sm text-slate-500">No enrichment run yet.</p>}
        </Card>
        <Card>
          <CardHeader title="Screening checks" description="Every check across stages, including automatic re-checks." />
          <table className="w-full text-sm"><tbody>{data.screening.map((x: any, i: number) => <tr key={i} className="border-t border-slate-100 first:border-0"><td className="px-4 py-2">{humanize(x.stage)}</td><td className="px-4 py-2">{x.result === 'dnc' ? 'DNC' : humanize(x.result)}</td><td className="px-4 py-2 text-right tabular-nums">{fmtNumber(x.n)}</td></tr>)}</tbody></table>
        </Card>
      </div>
    </div>
  );
}
