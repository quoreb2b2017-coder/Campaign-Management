'use client';

import { LEAD_STAGE_LABELS, LeadStage } from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Coins,
  PackageCheck,
  PhoneCall,
  Plus,
  Rocket,
  Send,
  ShieldCheck,
  Target,
  ThumbsDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Avatar } from '@/components/app-shell';
import { Workspace } from '@/components/workspace';
import { DailyProductionChart, StageBarChart } from '@/components/charts';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { SectionTitle } from '@/components/page';
import { PacingBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { EmptyState, ErrorState, Progress, Skeleton } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber, fmtPct } from '@/lib/format';
import { cn } from '@/lib/utils';

function MyDay() {
  const { data } = useQuery({ queryKey: ['calling-stats'], queryFn: () => api.get('/calling/stats'), refetchInterval: 60_000 });
  return (
    <section className="mb-8">
      <SectionTitle action={<Button asChild size="sm"><Link href="/telemarketing"><PhoneCall />Open my queue</Link></Button>}>My day</SectionTitle>
      <KpiStrip>
        <KpiCard label="Leads in my queue" value={fmtNumber(data?.queue)} href="/telemarketing" icon={PhoneCall} />
        <KpiCard label="Callbacks due" value={fmtNumber(data?.callbacksDue)} tone={data?.callbacksDue ? 'warn' : 'default'} icon={Clock} />
        <KpiCard label="Rework from QA" value={fmtNumber(data?.rework)} tone={data?.rework ? 'warn' : 'default'} icon={AlertTriangle} />
        <KpiCard label="Calls today" value={fmtNumber(data?.callsToday)} icon={Zap} />
        <KpiCard label="Submitted this week" value={fmtNumber(data?.submittedThisWeek)} icon={TrendingUp} />
        <KpiCard label="Approved this week" value={fmtNumber(data?.approvedThisWeek)} icon={CheckCircle2} />
      </KpiStrip>
    </section>
  );
}

/** Headline number in the summary strip under the page title. */
function HeroStat({ label, value, sub, icon: Icon, href }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon: React.ComponentType<{ className?: string }>; href?: string }) {
  const body = (
    <div className="group h-full px-5 py-4 transition-colors hover:bg-slate-50/70">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
        <Icon className="h-3.5 w-3.5 text-slate-400" />
        {label}
        {href && <ArrowRight className="ml-auto h-3.5 w-3.5 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100" />}
      </div>
      <p className="mt-2 text-[28px] font-semibold leading-none tabular-nums tracking-tight text-slate-900">{value}</p>
      {sub && <p className="mt-2 text-xs text-slate-500">{sub}</p>}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}

/** Donut gauge for a single percentage. */
function Ring({ value, size = 112, label }: { value: number | null | undefined; size?: number; label: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const r = (size - 14) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${value === null || value === undefined ? 'no data' : fmtPct(v, 0)}`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef1f5" strokeWidth={10} />
        {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#3a5288" strokeWidth={10} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} className="transition-all duration-700" />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums tracking-tight text-slate-900">{value === null || value === undefined ? '—' : fmtPct(v, 0)}</span>
        <span className="text-2xs text-slate-500">{label}</span>
      </div>
    </div>
  );
}

/** One step of the lead pipeline flow. */
function PipeStep({ label, value, icon: Icon, tone, href, last }: { label: string; value: number; icon: React.ComponentType<{ className?: string }>; tone: string; href?: string; last?: boolean }) {
  const inner = (
    <div className="group relative flex h-full flex-col items-start gap-3 rounded-xl px-4 py-5 transition-colors hover:bg-slate-50">
      <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ', tone)}>
        <Icon className="h-5 w-5" />
      </span>
      <span>
        <span className="block text-[26px] font-semibold leading-none tabular-nums tracking-tight text-slate-900">{fmtNumber(value)}</span>
        <span className="mt-1.5 block text-xs font-medium text-slate-500">{label}</span>
      </span>
      {!last && (
        <span className="absolute -right-3 top-1/2 z-10 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-soft lg:flex">
          <ArrowRight className="h-3 w-3" />
        </span>
      )}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{inner}</Link> : inner;
}

function healthTone(score: number) {
  if (score >= 75) return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  if (score >= 50) return 'bg-amber-50 text-amber-700 ring-amber-200';
  return 'bg-rose-50 text-rose-700 ring-rose-200';
}

export default function DashboardPage() {
  const me = useMe();
  const can = useCan();
  const [days, setDays] = useState('14');
  const [clientId, setClientId] = useState('');
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['dashboard', days, clientId], queryFn: () => api.get(`/dashboard/summary${qs({ days, clientId })}`), enabled: can('campaigns.view') });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options'), enabled: can('campaigns.view') });
  const isManager = can('dashboard.executive') || can('dashboard.operations');
  const t = data?.totals;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const today = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <>
      <Workspace />
      {/* Header + summary */}
      <section className="mb-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500"><CalendarDays className="h-3.5 w-3.5" />{today}</p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{greet}, {me.fullName.split(' ')[0]}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {isManager ? 'Every figure below is counted live from campaign and lead records.' : 'Your work and the campaigns you are part of.'}
            </p>
          </div>
          {can('campaigns.view') && (
            <div className="flex flex-wrap items-center gap-2">
              <Select value={clientId} onChange={(e) => setClientId(e.target.value)} className="h-9 w-48 text-[13px]" aria-label="Client filter">
                <option value="">All clients</option>
                {clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              <Select value={days} onChange={(e) => setDays(e.target.value)} className="h-9 w-36 text-[13px]" aria-label="Date range">
                <option value="7">Last 7 days</option>
                <option value="14">Last 14 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </Select>
              {can('campaigns.create') && (
                <Button asChild><Link href="/campaigns/new"><Plus />New campaign</Link></Button>
              )}
            </div>
          )}
        </div>
        {can('campaigns.view') && (
          <Card className="grid grid-cols-2 divide-slate-100 overflow-hidden lg:grid-cols-4 lg:divide-x [&>*:nth-child(-n+2)]:border-b [&>*:nth-child(-n+2)]:border-slate-100 lg:[&>*:nth-child(-n+2)]:border-b-0">
            {isLoading || !t ? (
              Array.from({ length: 4 }).map((_, i) => <div key={i} className="p-5"><Skeleton className="h-[72px]" /></div>)
            ) : (
              <>
                <HeroStat label="Live campaigns" value={fmtNumber(data.campaigns.live)} sub={`${data.campaigns.inProgress} in progress · ${data.campaigns.pendingApproval} awaiting approval`} icon={Target} href="/campaigns?group=active" />
                <HeroStat label="Leads generated" value={fmtNumber(t.generated)} sub="Submitted by agents" icon={TrendingUp} />
                <HeroStat label="Delivered" value={fmtNumber(t.delivered)} sub={`${fmtNumber(t.readyForDelivery)} ready to send`} icon={Send} href="/delivery" />
                <HeroStat label="Accepted by clients" value={fmtNumber(t.accepted)} sub={t.acceptanceRatePct === null ? 'No decisions yet' : `${fmtPct(t.acceptanceRatePct)} acceptance rate`} icon={CheckCircle2} />
              </>
            )}
          </Card>
        )}
      </section>

      {can('leads.work') && <MyDay />}
      {!can('campaigns.view') && <Card><EmptyState icon={Target} title="Nothing to show yet" description="Your role has no campaign access. Ask an administrator if that looks wrong." /></Card>}
      {error && <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />}

      {can('campaigns.view') && (
        <>
          {/* Pipeline + target */}
          <div className="mb-8 grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Lead pipeline" description="How leads are moving from review to the client right now" />
              {t ? (
                <div className="grid grid-cols-2 gap-1 p-3 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-slate-100">
                  <PipeStep label="Pending QA" value={t.pendingQa} icon={ClipboardCheck} tone="bg-slate-50 text-slate-500 ring-slate-200" href={can('qa.review') ? '/qa' : undefined} />
                  <PipeStep label="Pending validation" value={t.pendingValidation} icon={ShieldCheck} tone="bg-slate-50 text-slate-500 ring-slate-200" href={can('validation.review') ? '/validation' : undefined} />
                  <PipeStep label="Ready for delivery" value={t.readyForDelivery} icon={PackageCheck} tone="bg-slate-50 text-slate-500 ring-slate-200" href={can('delivery.view') ? '/delivery' : undefined} />
                  <PipeStep label="Accepted" value={t.accepted} icon={CheckCircle2} tone="bg-slate-50 text-slate-500 ring-slate-200" />
                  <PipeStep label="Rejected" value={t.rejected} icon={ThumbsDown} tone="bg-red-50 text-red-600 ring-red-200" last />
                </div>
              ) : (
                <div className="p-5"><Skeleton className="h-[76px]" /></div>
              )}
            </Card>
            <Card>
              <CardHeader title="Live target" description="Accepted leads against the target of live campaigns" />
              {t ? (
                <CardBody className="flex items-center gap-6">
                  <Ring value={t.completionRatePct} label="complete" />
                  <dl className="flex-1 space-y-3 text-sm">
                    <div className="flex items-center justify-between"><dt className="text-slate-500">Target</dt><dd className="font-semibold tabular-nums">{fmtNumber(t.target)}</dd></div>
                    <div className="flex items-center justify-between"><dt className="text-slate-500">Outstanding</dt><dd className="font-semibold tabular-nums">{fmtNumber(t.outstanding)}</dd></div>
                    {t.revenue !== null && <div className="flex items-center justify-between"><dt className="flex items-center gap-1.5 text-slate-500"><Coins className="h-3.5 w-3.5" />Revenue</dt><dd className="font-semibold tabular-nums text-slate-900">{fmtMoney(t.revenue)}</dd></div>}
                    {t.averageCpl !== null && <div className="flex items-center justify-between"><dt className="text-slate-500">Average CPL</dt><dd className="font-semibold tabular-nums">{fmtMoney(t.averageCpl)}</dd></div>}
                  </dl>
                </CardBody>
              ) : (
                <CardBody><Skeleton className="h-[112px]" /></CardBody>
              )}
            </Card>
          </div>

          {/* Charts */}
          <div className="mb-8 grid gap-5 xl:grid-cols-5">
            <Card className="xl:col-span-3">
              <CardHeader title="Daily lead production" description={`Last ${days} days · submitted by agents, approved at final validation, delivered to clients`} />
              <CardBody>{data ? <DailyProductionChart data={data.daily} /> : <Skeleton className="h-[260px]" />}</CardBody>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader title="Leads by stage" description="Where every lead sits right now" />
              <CardBody>
                {data ? <StageBarChart data={data.leadsByStage.map((s: any) => ({ label: LEAD_STAGE_LABELS[s.stage as LeadStage], count: s.count }))} /> : <Skeleton className="h-[260px]" />}
              </CardBody>
            </Card>
          </div>

          {/* Live campaigns */}
          <Card className="overflow-hidden">
            <CardHeader
              title="Live campaign delivery"
              description="Sorted by end date. Pacing compares the daily rate needed with the last 7 days."
              actions={<Button asChild variant="secondary" size="sm"><Link href="/campaigns?group=active">All live campaigns<ArrowRight /></Link></Button>}
            />
            {data && !data.liveCampaigns.length ? (
              <EmptyState
                icon={Rocket}
                title="No live campaigns yet"
                description="Campaigns appear here once they go live. Drafts are waiting in Campaign Management."
                action={<Button asChild variant="secondary" size="sm"><Link href="/campaigns">Open campaigns</Link></Button>}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="bg-slate-50/80">
                    <tr>
                      {['Campaign', 'Ends', 'Progress', 'Pending QA', 'Pacing', 'Health'].map((h) => (
                        <th key={h} className="px-5 py-2.5 text-left text-2xs font-semibold uppercase tracking-wider text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!data && Array.from({ length: 3 }).map((_, i) => <tr key={i}><td colSpan={6} className="px-5 py-3"><Skeleton className="h-9" /></td></tr>)}
                    {data?.liveCampaigns.map((c: any) => (
                      <tr key={c.id} className="transition-colors hover:bg-slate-50/70">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <Avatar name={c.client ?? c.name} className="h-9 w-9 rounded-lg text-xs" />
                            <div className="min-w-0">
                              <Link href={`/campaigns/${c.id}`} className="block truncate font-semibold text-slate-900 hover:text-brand-700">{c.name}</Link>
                              <div className="flex items-center gap-1.5 text-2xs text-slate-500"><span className="font-mono">{c.code}</span><span>·</span><span className="truncate">{c.client}</span></div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-slate-600">{fmtDate(c.endsOn)}</td>
                        <td className="w-56 px-5 py-3.5">
                          <div className="mb-1.5 flex items-center justify-between text-2xs">
                            <span className="font-semibold text-slate-700">{fmtPct(c.completionPct, 0)}</span>
                            <span className="tabular-nums text-slate-500">{fmtNumber(c.accepted)} / {fmtNumber(c.target)}</span>
                          </div>
                          <Progress value={c.completionPct} tone={c.pacing.status === 'behind' ? 'red' : c.pacing.status === 'at_risk' ? 'amber' : 'brand'} />
                        </td>
                        <td className="px-5 py-3.5 tabular-nums text-slate-700">{fmtNumber(c.pendingQa)}</td>
                        <td className="px-5 py-3.5">
                          <PacingBadge status={c.pacing.status} />
                          <div className="mt-1 text-2xs text-slate-500">needs {c.pacing.requiredPerDay}/day · running {c.pacing.runRatePerDay}/day</div>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className={cn('inline-flex h-8 min-w-[2.5rem] items-center justify-center rounded-lg px-2 text-sm font-semibold tabular-nums ring-1 ring-inset', healthTone(c.healthScore))}>{c.healthScore}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
