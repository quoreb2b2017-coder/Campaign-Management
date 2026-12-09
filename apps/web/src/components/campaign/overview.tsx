'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DefinitionList, Skeleton } from '@/components/ui/misc';
import { CampaignStatusBadge } from '@/components/status';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

const list = (v?: string[]) => (v?.length ? v.join(', ') : 'Any');

export function OverviewTab({ c }: { c: any }) {
  const t = c.targeting ?? {};
  const hasMoney = c.cpl !== undefined;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <Card>
          <CardHeader title="Campaign details" />
          <CardBody>
            <DefinitionList cols={3} items={[
              ['Campaign ID', <span className="font-mono">{c.code}</span>], ['External ID', c.externalCampaignId], ['Category', c.category],
              ['Owner', c.ownerName], ['Account manager', c.accountManagerName], ['Campaign manager', c.campaignManagerName],
              ['Operations manager', c.operationsManagerName], ['Created by', c.createdByName], ['Time zone', c.timezone],
              ['Start', fmtDate(c.startsOn)], ['End', fmtDate(c.endsOn)], ['First delivery', fmtDate(c.firstDeliveryOn)],
              ['Delivery frequency', humanize(c.deliveryFrequency)], ['Weekend delivery', c.weekendDelivery ? 'Allowed' : 'No'], ['Client approval', c.clientApprovalRequired ? 'Required' : 'Not required'],
            ]} />
            {c.description && <p className="mt-4 whitespace-pre-wrap border-t border-slate-100 pt-4 text-sm text-slate-700">{c.description}</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Audience & targeting" />
          <CardBody>
            <DefinitionList cols={2} items={[
              ['Countries', list(t.countries)], ['Regions', list(t.regions)], ['Industries', list(t.industries)], ['Job functions', list(t.jobFunctions)],
              ['Seniority', list(t.seniority)], ['Company size', list(t.companySizes)], ['Job titles', list(t.jobTitles)],
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Commercial & delivery terms" description={hasMoney ? undefined : 'Commercial values are hidden for your role.'} />
          <CardBody>
            <DefinitionList cols={3} items={[
              ['Target quantity', fmtNumber(c.targetQuantity)],
              ...(hasMoney ? [['Contracted quantity', fmtNumber(c.contractedQuantity)], ['CPL', fmtMoney(c.cpl, c.currency)], ['Budget', fmtMoney(c.budget, c.currency)], ['Campaign value', fmtMoney(c.campaignValue, c.currency)], ['Accepted value', fmtMoney(c.acceptedValue, c.currency)], ['Billing', humanize(c.billingModel)], ['Payment terms', c.paymentTerms]] as Array<[string, React.ReactNode]> : []),
              ['Daily cap', c.dailyCap ?? 'None'], ['Weekly cap', c.weeklyCap ?? 'None'], ['Monthly cap', c.monthlyCap ?? 'None'],
              ['Rejection window', `${c.rejectionWindowDays} days`], ['Duplicate policy', c.duplicatePolicy], ['Replacement policy', c.replacementPolicy],
            ]} />
          </CardBody>
        </Card>
      </div>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Go-live checklist" description="Live is blocked until every item passes." />
          <CardBody className="space-y-2.5">
            {c.checklist.map((i: any) => (
              <div key={i.key} className="flex items-start gap-2.5 text-sm">
                {i.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />}
                <div><p className={cn(i.passed ? 'text-slate-700' : 'font-medium text-slate-900')}>{i.label}</p>{i.detail && <p className="text-xs text-amber-700">{i.detail}</p>}</div>
              </div>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Pacing" />
          <CardBody>
            <DefinitionList cols={2} items={[
              ['Working days left', c.pacing.daysLeft], ['Needed per day', c.pacing.requiredPerDay], ['Running per day (7d)', c.pacing.runRatePerDay],
              ['Days to finish at this rate', c.pacing.projectedDaysToFinish ?? '—'], ['QA pass rate', c.qaPassRatePct === null ? '—' : `${c.qaPassRatePct}%`], ['Health score', c.healthScore],
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Delivery format" />
          <CardBody className="text-sm">{c.deliverySchema ? <p>{c.deliverySchema.name} · version {c.deliverySchema.versionNo}</p> : <p className="text-slate-500">Not attached yet</p>}</CardBody>
        </Card>
      </div>
    </div>
  );
}

export function ActivityTab({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['campaign-events', id], queryFn: () => api.get(`/campaigns/${id}/events`) });
  if (!data) return <Skeleton className="h-64" />;
  return (
    <Card>
      <CardHeader title="Activity & audit trail" description="Every change to this campaign, newest first. Lead-level history lives on each lead." />
      <ol className="divide-y divide-slate-100">
        {data.map((e: any) => (
          <li key={e.id} className="flex gap-4 px-4 py-3 text-sm">
            <span className="w-32 shrink-0 text-xs text-slate-500">{fmtDateTime(e.createdAt)}</span>
            <div className="min-w-0">
              <p className="text-slate-900"><span className="font-medium">{e.actor ?? 'System'}</span> · {humanize(e.type)}{e.toStatus && <> → <CampaignStatusBadge status={e.toStatus} /></>}</p>
              {e.note && <p className="mt-0.5 text-[13px] text-slate-600">{e.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
