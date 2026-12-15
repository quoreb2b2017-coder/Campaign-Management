'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Copy, Download, MoreHorizontal, Pause, Pencil, Play, Send, Share2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActivityTab, OverviewTab } from '@/components/campaign/overview';
import { AssetsTab, QuestionsTab } from '@/components/campaign/content';
import { DistributionTab } from '@/components/campaign/distribution';
import { DeliveryFormatTab, DeliveryTab } from '@/components/campaign/delivery';
import { LeadsTab } from '@/components/campaign/leads';
import { SpecTab } from '@/components/campaign/spec';
import { TeamTab } from '@/components/campaign/team';
import { DocumentsPanel } from '@/components/documents-panel';
import { ConfirmDialog } from '@/components/confirm';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge, PacingBadge, PriorityBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { ErrorState, Notice, Progress, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber, fmtPct } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const PRIMARY_ACTIONS = ['submit', 'approve', 'go_live', 'resume'];

export default function CampaignWorkspace() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'overview');
  const { data: c, isLoading, error, refetch } = useQuery({ queryKey: ['campaign', id], queryFn: () => api.get(`/campaigns/${id}`) });
  const [pending, setPending] = useState<{ action: string; label: string; reasonRequired: boolean } | null>(null);

  const act = useMutation({
    mutationFn: ({ action, reason }: { action: string; reason?: string }) => api.post(`/campaigns/${id}/actions/${action}`, { reason }),
    onSuccess: (r) => {
      toast.success(`Campaign is now ${String(r.status).replace(/_/g, ' ')}`);
      setPending(null);
      qc.invalidateQueries({ queryKey: ['campaign', id] });
      qc.invalidateQueries({ queryKey: ['campaigns'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const clone = useMutation({
    mutationFn: () => api.post(`/campaigns/${id}/clone`),
    onSuccess: (r) => { toast.success(`Cloned as ${r.code}`); router.push(`/campaigns/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ack = useMutation({
    mutationFn: () => api.post(`/campaigns/${id}/spec/acknowledge`),
    onSuccess: () => { toast.success('Specification acknowledged'); qc.invalidateQueries({ queryKey: ['campaign', id] }); },
  });

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  if (isLoading || !c) return <div className="space-y-4"><Skeleton className="h-20" /><Skeleton className="h-28" /><Skeleton className="h-96" /></div>;

  const actions: Array<{ action: string; label: string; reasonRequired: boolean }> = c.actions ?? [];
  const primary = actions.filter((a) => PRIMARY_ACTIONS.includes(a.action));
  const secondary = actions.filter((a) => !PRIMARY_ACTIONS.includes(a.action));
  const run = (a: { action: string; label: string; reasonRequired: boolean }) => (a.reasonRequired || ['cancel', 'complete', 'reconcile', 'archive', 'reject'].includes(a.action) ? setPending(a) : act.mutate({ action: a.action }));
  const editable = ['draft', 'pending_approval', 'approved', 'scheduled', 'live', 'paused'].includes(c.status);
  const failing = c.checklist?.filter((i: any) => !i.passed) ?? [];
  const isAgent = can('leads.work') && !can('campaigns.edit');

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Campaigns', href: '/campaigns' }, { label: c.code }]}
        title={c.name}
        meta={
          <>
            <span className="font-mono text-xs text-slate-500">{c.code}</span>
            <CampaignStatusBadge status={c.status} />
            <PriorityBadge value={c.priority} />
            <span>·</span>
            {c.externalCampaignId && <span className="text-xs">Ref {c.externalCampaignId}</span>}
            <span>·</span>
            <Link href={`/clients/${c.client.id}`} className="font-medium hover:text-brand-700" title="Advertiser / direct client">{c.client.name}</Link>
            {c.endClient && (<><span>for</span><Link href={`/end-clients/${c.endClient.id}`} className="font-medium hover:text-brand-700" title="End client">{c.endClient.name}</Link></>)}
            <span>·</span>
            <span>{c.campaignType?.label}{c.qualificationModel ? ` · ${c.qualificationModel.label}` : ''}</span>
            <span>·</span>
            <span>{fmtDate(c.startsOn)} – {fmtDate(c.endsOn)}</span>
            {c.ownerName && (<><span>·</span><span>Owner {c.ownerName}</span></>)}
          </>
        }
        actions={
          <>
            {primary.map((a) => (
              <Button key={a.action} onClick={() => run(a)} loading={act.isPending && act.variables?.action === a.action} variant={a.action === 'go_live' || a.action === 'approve' ? 'success' : 'primary'}>
                {a.action === 'go_live' || a.action === 'resume' ? <Play /> : a.action === 'approve' ? <CheckCircle2 /> : <Send />}{a.label}
              </Button>
            ))}
            {actions.some((a) => a.action === 'pause') && <Button variant="secondary" onClick={() => run(actions.find((a) => a.action === 'pause')!)}><Pause />Pause</Button>}
            {can('campaigns.edit') && editable && <Button variant="secondary" asChild><Link href={`/campaigns/${id}/edit`}><Pencil />Edit</Link></Button>}
            {can('allocation.manage') && <Button variant="secondary" onClick={() => set({ tab: 'distribution' })}><Share2 />Distribute</Button>}
            <Menu>
              <MenuTrigger asChild><Button variant="secondary" size="icon" aria-label="More actions"><MoreHorizontal /></Button></MenuTrigger>
              <MenuContent>
                {can('leads.import') && <MenuItem onSelect={() => set({ tab: 'leads', import: '1' })}><Upload />Upload leads</MenuItem>}
                {can('delivery.view') && <MenuItem onSelect={() => set({ tab: 'delivery' })}><Download />Delivery batches</MenuItem>}
                {can('campaigns.create') && <MenuItem onSelect={() => clone.mutate()}><Copy />Clone campaign</MenuItem>}
                {secondary.filter((a) => a.action !== 'pause').length > 0 && <MenuSeparator />}
                {secondary.filter((a) => a.action !== 'pause').map((a) => (
                  <MenuItem key={a.action} danger={['cancel', 'reject'].includes(a.action)} onSelect={() => run(a)}>{a.label}</MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </>
        }
      />

      {c.activeSpecVersionId && !c.specAcknowledged && can('leads.work') && (
        <Notice tone="amber" className="mb-4 flex items-center justify-between gap-3">
          <span>Read the current specification before working this campaign. Calls are blocked until you acknowledge it.</span>
          <span className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => set({ tab: 'specifications' })}>Read spec</Button><Button size="sm" onClick={() => ack.mutate()} loading={ack.isPending}>I have read it</Button></span>
        </Notice>
      )}
      {['approved', 'scheduled'].includes(c.status) && failing.length > 0 && (
        <Notice tone="amber" className="mb-4">
          <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" />Go-live checklist: {failing.length} item(s) open</p>
          <ul className="mt-1 list-disc pl-6 text-[13px]">{failing.map((f: any) => <li key={f.key}>{f.detail ?? f.label}</li>)}</ul>
        </Notice>
      )}
      {c.status === 'paused' && c.statusReason && <Notice tone="amber" className="mb-4">Paused: {c.statusReason}</Notice>}

      <KpiStrip className="mb-5">
        <KpiCard label="Target leads" value={fmtNumber(c.targetQuantity)} sub={c.campaignValue !== undefined ? `Value ${fmtMoney(c.campaignValue, c.currency)}` : undefined} />
        <KpiCard label="Generated" value={fmtNumber(c.counts.generated)} sub={`${fmtNumber(c.counts.inPipeline)} still in pipeline`} />
        <KpiCard label="Approved" value={fmtNumber(c.counts.approved)} sub={`${fmtNumber(c.counts.pendingQa)} in QA · ${fmtNumber(c.counts.pendingValidation)} in validation`} />
        <KpiCard label="Delivered" value={fmtNumber(c.counts.delivered)} sub={`${fmtNumber(c.counts.readyForDelivery)} ready to send`} />
        <KpiCard label="Accepted" value={fmtNumber(c.counts.accepted)} sub={`${fmtNumber(c.counts.rejected)} rejected · ${fmtPct(c.rejectionRatePct)} rate`} />
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between"><p className="text-xs font-medium text-slate-500">Progress</p><PacingBadge status={c.pacing.status} /></div>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{fmtPct(c.completionPct, 0)}</p>
          <Progress value={c.completionPct} className="mt-1.5" tone={c.pacing.status === 'behind' ? 'red' : c.pacing.status === 'at_risk' ? 'amber' : 'brand'} />
          <p className="mt-1.5 text-2xs text-slate-500">{fmtNumber(c.remaining)} remaining · needs {c.pacing.requiredPerDay}/day · health {c.healthScore}</p>
        </div>
      </KpiStrip>

      <Tabs value={tab} onValueChange={(v) => set({ tab: v, import: null })}>
        <TabsList className="mb-5">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="specifications">Specifications</TabsTrigger>
          <TabsTrigger value="assets">Assets & touchpoints</TabsTrigger>
          <TabsTrigger value="questions">Questionnaire</TabsTrigger>
          {can('documents.view') && <TabsTrigger value="documents">Documents</TabsTrigger>}
          {can('delivery_schema.view') && <TabsTrigger value="format">Delivery format</TabsTrigger>}
          {can('allocation.view') && <TabsTrigger value="distribution">Distribution</TabsTrigger>}
          {!isAgent && <TabsTrigger value="team">Team & access</TabsTrigger>}
          {can('leads.view') && !isAgent && <TabsTrigger value="leads" count={c.counts.total}>Leads</TabsTrigger>}
          {can('delivery.view') && <TabsTrigger value="delivery">Delivery</TabsTrigger>}
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="overview"><OverviewTab c={c} /></TabsContent>
        <TabsContent value="specifications"><SpecTab c={c} /></TabsContent>
        <TabsContent value="assets"><AssetsTab c={c} /></TabsContent>
        <TabsContent value="questions"><QuestionsTab c={c} /></TabsContent>
        <TabsContent value="documents"><DocumentsPanel campaignId={id} /></TabsContent>
        <TabsContent value="format"><DeliveryFormatTab c={c} /></TabsContent>
        <TabsContent value="distribution"><DistributionTab c={c} /></TabsContent>
        <TabsContent value="team"><TeamTab c={c} /></TabsContent>
        <TabsContent value="leads"><LeadsTab c={c} openImport={get('import') === '1'} /></TabsContent>
        <TabsContent value="delivery"><DeliveryTab c={c} /></TabsContent>
        <TabsContent value="activity"><ActivityTab id={id} /></TabsContent>
      </Tabs>

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(v) => !v && setPending(null)}
        title={pending ? `${pending.label}: ${c.code}` : ''}
        description={pending?.action === 'cancel' ? 'Cancelled campaigns keep their full history but no further work can be done.' : undefined}
        confirmLabel={pending?.label}
        danger={['cancel', 'reject', 'pause'].includes(pending?.action ?? '')}
        reason={pending?.reasonRequired ? 'required' : 'optional'}
        loading={act.isPending}
        onConfirm={(reason) => pending && act.mutate({ action: pending.action, reason })}
      />
    </>
  );
}
