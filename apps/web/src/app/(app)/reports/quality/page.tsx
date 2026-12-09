'use client';

import { CLOSE_REASONS, REJECTION_REASONS } from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import { CategoryBarChart } from '@/components/charts';
import { PageHeader } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fmtNumber, fmtPct, humanize } from '@/lib/format';

export default function QualityReportPage() {
  const { data } = useQuery({ queryKey: ['quality-report'], queryFn: () => api.get('/reports/quality') });
  if (!data) return <Skeleton className="h-96" />;
  const label = (code: string) => REJECTION_REASONS.find((r) => r.code === code)?.label ?? humanize(code);
  return (
    <>
      <PageHeader title="Quality & rejections" description="Where leads fail: QA decisions by campaign, client rejection reasons, and why leads were closed." />
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Client rejection reasons" />
          <CardBody>{data.clientRejectionReasons.length ? <CategoryBarChart name="Rejected" data={data.clientRejectionReasons.map((r: any) => ({ label: label(r.reason), count: r.n }))} /> : <EmptyState title="No client rejections recorded" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Why leads were closed" />
          <CardBody>{data.closeReasons.length ? <CategoryBarChart name="Closed" data={data.closeReasons.filter((r: any) => (CLOSE_REASONS as readonly string[]).includes(r.reason)).map((r: any) => ({ label: humanize(r.reason), count: r.n }))} /> : <EmptyState title="No closed leads" />}</CardBody>
        </Card>
      </div>
      <Card>
        <CardHeader title="QA outcomes by campaign" />
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Campaign', 'Reviews', 'Approved', 'Rework', 'Rejected', 'Pass rate'].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>{data.byCampaign.map((c: any) => <tr key={c.id} className="border-t border-slate-100"><td className="px-4 py-2"><span className="font-medium">{c.name}</span> <span className="font-mono text-2xs text-slate-500">{c.code}</span></td><td className="px-4 py-2">{fmtNumber(c.reviews)}</td><td className="px-4 py-2">{fmtNumber(c.approved)}</td><td className="px-4 py-2">{fmtNumber(c.rework)}</td><td className="px-4 py-2">{fmtNumber(c.rejected)}</td><td className="px-4 py-2 font-medium">{fmtPct((c.approved / c.reviews) * 100)}</td></tr>)}</tbody>
        </table>
        {!data.byCampaign.length && <EmptyState title="No QA reviews yet" />}
      </Card>
    </>
  );
}
