'use client';

import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Database, KeyRound, ScrollText, ShieldCheck, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { KpiCard } from '@/components/kpi';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { api } from '@/lib/api';
import { fmtNumber } from '@/lib/format';

/** The role workspace: one block per responsibility the user's permissions give them, counted live. */
export function Workspace() {
  const { data: w } = useQuery({ queryKey: ['workspace'], queryFn: () => api.get('/dashboard/workspace'), refetchInterval: 60_000 });
  if (!w || !Object.keys(w).length) return null;
  const n = (v: unknown) => fmtNumber(Number(v ?? 0));
  return (
    <div className="mb-5 space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {w.qa && <>
          <KpiCard label="QA assigned to me" value={n(w.qa.assignedToMe)} href="/qa?view=mine" icon={ClipboardCheck} />
          <KpiCard label="QA shared queue" value={n(w.qa.unassigned)} sub={`${n(w.qa.decidedToday)} decided by me today`} href="/qa" />
        </>}
        {w.qaManagement && <>
          <KpiCard label="QA unassigned" value={n(w.qaManagement.unassigned)} sub={`${n(w.qaManagement.pending)} waiting in total`} href="/qa?view=unassigned" icon={ClipboardCheck} />
          <KpiCard label="QA escalations" value={n(w.qaManagement.escalations)} sub={`${n(w.qaManagement.overSla)} past SLA`} tone={w.qaManagement.escalations || w.qaManagement.overSla ? 'warn' : 'default'} href="/qa?view=escalated" />
        </>}
        {w.validation && <KpiCard label="Final validation queue" value={n(w.validation.pending)} sub={`${n(w.validation.decidedToday)} decided today · ${n(w.validation.rejectedWeek)} rejected this week`} href="/validation" icon={ShieldCheck} />}
        {w.finance && <KpiCard label="Campaigns to reconcile" value={n(w.finance.toReconcile)} sub={`${n(w.finance.reconciledThisMonth)} reconciled this month`} href="/finance" icon={Wallet} />}
        {w.administration && <>
          <KpiCard label="Access reviews due" value={n(w.administration.reviewDue)} sub={`${n(w.administration.active)} active users`} tone={w.administration.reviewDue ? 'warn' : 'default'} href="/admin/access-review" icon={KeyRound} />
          <KpiCard label="Accounts needing attention" value={n(Number(w.administration.locked) + Number(w.administration.noRole) + Number(w.administration.noDepartment))} sub={`${n(w.administration.locked)} locked · ${n(w.administration.noRole)} no role · ${n(w.administration.noDepartment)} no department`} href="/admin/users" />
        </>}
        {w.audit && <KpiCard label="Audit events (24 h)" value={n(w.audit.events24h)} sub={`${n(w.audit.accessChanges24h)} user or role changes`} href="/admin/audit" icon={ScrollText} />}
      </div>
      {w.data?.projects?.length > 0 && (
        <Card>
          <CardHeader title="Data projects" description="Your own and assigned Data Intelligence projects" actions={<Link href="/data-intelligence/projects" className="text-sm font-medium text-brand-700 hover:underline">All projects</Link>} />
          <table className="w-full text-[13px]"><tbody>{w.data.projects.map((p: any) => (
            <tr key={p.id} className="border-t border-slate-100 first:border-0">
              <td className="px-4 py-2"><Link href={`/data-intelligence/projects/${p.id}`} className="font-medium hover:underline"><Database className="mr-1 inline h-3.5 w-3.5 text-slate-400" />{p.code} · {p.name}</Link>{p.assignedToMe && <Badge tone="brand" className="ml-2">QC assigned</Badge>}{p.mine && <Badge className="ml-1">mine</Badge>}</td>
              <td className="px-4 py-2 text-right tabular-nums">{n(p.needsQc)} need QC</td>
              <td className="px-4 py-2 text-right tabular-nums">{n(p.correctionRequested)} corrections</td>
              <td className="px-4 py-2 text-right tabular-nums">{n(p.runningJobs)} running{Number(p.failedJobs) > 0 && <span className="ml-1 text-red-600">· {n(p.failedJobs)} failed</span>}</td>
            </tr>
          ))}</tbody></table>
        </Card>
      )}
      {w.team?.members?.length > 0 && (
        <Card>
          <CardHeader title={<span className="flex items-center gap-1.5"><Users className="h-4 w-4 text-slate-400" />My team today</span>} description="Counted from calls, submissions and lead records" />
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Member', 'Calls today', 'Submitted today', 'Queue', 'Callbacks due', 'Rework'].map((h, i) => <th key={h} className={`px-4 py-2 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
            <tbody>{w.team.members.map((m: any) => (
              <tr key={m.id} className="border-t border-slate-100"><td className="px-4 py-2 font-medium">{m.fullName}</td>{['callsToday', 'submittedToday', 'queue', 'callbacksDue', 'rework'].map((k) => <td key={k} className={`px-4 py-2 text-right tabular-nums ${k === 'rework' && m[k] ? 'text-amber-700' : ''}`}>{n(m[k])}</td>)}</tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
