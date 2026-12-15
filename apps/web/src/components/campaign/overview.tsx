'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Circle, Lock, Pencil, ShieldCheck, ShieldOff, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { DefinitionList, Skeleton } from '@/components/ui/misc';
import { CampaignStatusBadge } from '@/components/status';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

const list = (v?: string[]) => (v?.length ? v.join(', ') : 'Any');

/** Advertiser Campaign Reference: editable (campaigns.edit) without touching the internal campaign ID. */
function ReferenceField({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const [value, setValue] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/campaigns/${c.id}/reference`, { externalCampaignId: value?.trim() || null }),
    onSuccess: () => { toast.success('Advertiser campaign reference updated'); setValue(null); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const editable = can('campaigns.edit') && !['archived', 'cancelled'].includes(c.status);
  if (value !== null) {
    return (
      <span className="flex items-center gap-1">
        <Input value={value} onChange={(e) => setValue(e.target.value)} className="h-7 w-40 text-[13px]" maxLength={80} autoFocus aria-label="Advertiser campaign reference" />
        <Button size="icon" variant="ghost" aria-label="Save reference" loading={save.isPending} onClick={() => save.mutate()}><Check /></Button>
        <Button size="icon" variant="ghost" aria-label="Cancel" onClick={() => setValue(null)}><X /></Button>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1">
      {c.externalCampaignId ?? <span className="text-slate-400">Not set</span>}
      {editable && <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Edit reference" onClick={() => setValue(c.externalCampaignId ?? '')}><Pencil /></Button>}
    </span>
  );
}

export function OverviewTab({ c }: { c: any }) {
  const t = c.targeting ?? {};
  const hasMoney = c.cpl !== undefined;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <Card>
          <CardHeader title="Identity & commercial relationship" />
          <CardBody>
            <DefinitionList cols={3} items={[
              ['Internal Campaign ID', <span className="flex items-center gap-1 font-mono"><Lock className="h-3 w-3 text-slate-400" />{c.code}</span>],
              ['Advertiser Campaign Reference', <ReferenceField c={c} />],
              ['Priority', humanize(c.priority)],
              ['Advertiser / Direct Client', c.advertiser ? <Link className="text-brand-700 hover:underline" href={`/clients/${c.advertiser.id}`}>{c.advertiser.name}</Link> : null],
              ['End client', c.endClient ? <Link className="text-brand-700 hover:underline" href={`/end-clients/${c.endClient.id}`}>{c.endClient.name}</Link> : 'None'],
              ['Advertiser contact', [c.advertiserContactName, c.advertiserContactEmail].filter(Boolean).join(' · ') || null],
              ['End client contact', [c.endClientContactName, c.endClientContactEmail].filter(Boolean).join(' · ') || null],
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Classification" />
          <CardBody>
            <DefinitionList cols={3} items={[
              ['Campaign type', <span>{c.campaignType?.label}{c.campaignType && !c.campaignType.active && <Badge className="ml-2">inactive in catalogue</Badge>}</span>],
              ['Qualification model', c.qualificationModel ? <span>{c.qualificationModel.label}{!c.qualificationModel.active && <Badge className="ml-2">inactive in catalogue</Badge>}</span> : 'Not set'],
              ['Category', c.category],
            ]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Ownership & schedule" />
          <CardBody>
            <DefinitionList cols={3} items={[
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
          <CardHeader title="Suppression & compliance" description="Applied at import, enrichment and delivery" />
          <CardBody className="space-y-2 text-sm">
            {[['Global suppression', c.screening?.suppressionGlobal], ['Client-level suppression', c.screening?.suppressionClient, `${c.advertiser?.name ?? 'Advertiser'} only`], ['Campaign suppression', c.screening?.suppressionCampaign]].map(([label, on, note]) => (
              <div key={label as string} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">{on ? <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" /> : <ShieldOff className="h-4 w-4 shrink-0 text-amber-600" />}{label as string}{note && <span className="text-xs text-slate-500">({note as string})</span>}</span>
                <Badge tone={on ? 'green' : 'amber'}>{on ? 'On' : 'Off'}</Badge>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <span className="flex items-center gap-2"><Lock className="h-4 w-4 text-slate-500" />Global DNC</span>
              <Badge tone="green">Always on</Badge>
            </div>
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
