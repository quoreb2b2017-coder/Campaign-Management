'use client';

import { useRouter } from 'next/navigation';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { CampaignStatusBadge } from '@/components/status';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState, Progress, Skeleton } from '@/components/ui/misc';
import { fmtMoney, fmtNumber } from '@/lib/format';

type Group = { key: string | null; label: string; campaigns: number; leads: number; delivered: number; accepted: number };

function GroupTable({ title, rows, first }: { title: string; rows: Group[]; first: string }) {
  return (
    <Card>
      <CardHeader title={title} />
      {!rows.length ? <EmptyState title="No campaigns yet" /> : (
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{[first, 'Campaigns', 'Leads', 'Accepted', 'Delivered'].map((h, i) => <th key={h} className={`px-4 py-2 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((g) => (
            <tr key={g.key ?? g.label} className="border-t border-slate-100">
              <td className="px-4 py-2 font-medium">{g.label}</td>
              <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(g.campaigns)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(g.leads)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(g.accepted)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(g.delivered)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

/**
 * Advertiser- or end-client-level performance from /clients/:id/report or /end-clients/:id/report. Money appears only
 * when the API includes it (commercial.view).
 */
export function PerformanceReport({ report, groups, showAdvertiserColumn, showEndClientColumn }: { report: any; groups: Array<{ title: string; rows: Group[]; first: string }>; showAdvertiserColumn?: boolean; showEndClientColumn?: boolean }) {
  const router = useRouter();
  if (!report) return <Skeleton className="h-64" />;
  const t = report.totals;
  const money = t.totalSpend !== undefined || t.byCurrency !== undefined;
  const moneyValue = (k: 'totalSpend' | 'revenue') => (t.byCurrency ? t.byCurrency.map((b: any) => fmtMoney(b[k], b.currency)).join(' · ') : fmtMoney(t[k] ?? 0, t.currency ?? 'USD'));
  return (
    <div className="space-y-4">
      <KpiStrip>
        {t.advertisers !== undefined && <KpiCard label="Advertisers" value={fmtNumber(t.advertisers)} />}
        <KpiCard label="Campaigns" value={fmtNumber(t.campaigns)} sub={`${fmtNumber(t.activeCampaigns)} live`} />
        <KpiCard label="Contracted leads" value={fmtNumber(t.contractedLeads)} />
        <KpiCard label="Leads in workflow" value={fmtNumber(t.totalLeads)} sub={`${fmtNumber(t.acceptedLeads)} accepted`} />
        <KpiCard label="Delivered" value={fmtNumber(t.deliveredLeads)} sub={t.contractedLeads ? `${Math.round((t.deliveredLeads / t.contractedLeads) * 100)}% of contracted` : undefined} />
        {money && <KpiCard label="Total spend (target × CPL)" value={moneyValue('totalSpend')} />}
        {money && <KpiCard label="Revenue (accepted × CPL)" value={moneyValue('revenue')} />}
      </KpiStrip>
      <div className="grid gap-4 xl:grid-cols-2">{groups.map((g) => <GroupTable key={g.title} {...g} />)}</div>
      <Card>
        <CardHeader title="Campaign performance" />
        {!report.campaigns.length ? <EmptyState title="No campaigns yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>{['Campaign', ...(showAdvertiserColumn ? ['Advertiser'] : []), ...(showEndClientColumn ? ['End client'] : []), 'Type', 'Qualification', 'Status', 'Progress', 'Delivered', ...(money ? ['Value'] : [])].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>{report.campaigns.map((c: any) => (
                <tr key={c.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => router.push(`/campaigns/${c.id}`)}>
                  <td className="px-4 py-2"><p className="font-medium">{c.name}</p><p className="font-mono text-2xs text-slate-500">{c.code}</p></td>
                  {showAdvertiserColumn && <td className="px-4 py-2">{c.advertiserName}</td>}
                  {showEndClientColumn && <td className="px-4 py-2">{c.endClientName ?? '—'}</td>}
                  <td className="px-4 py-2">{c.campaignType}</td>
                  <td className="px-4 py-2">{c.qualificationModel ?? 'Not set'}</td>
                  <td className="px-4 py-2"><CampaignStatusBadge status={c.status} /></td>
                  <td className="w-36 px-4 py-2"><Progress value={c.completionPct} /><span className="text-2xs text-slate-500">{fmtNumber(c.accepted)} / {fmtNumber(c.targetQuantity)}</span></td>
                  <td className="px-4 py-2 tabular-nums">{fmtNumber(c.delivered)}</td>
                  {money && <td className="px-4 py-2 tabular-nums">{c.campaignValue !== undefined ? fmtMoney(c.campaignValue, c.currency) : '—'}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
