'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Pencil, Plus, Unlink } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ClientFormFields, clientPayload, clientValues } from '@/components/client-form';
import { ConfirmDialog } from '@/components/confirm';
import { AddEndClientDialog } from '@/components/end-clients';
import { PageHeader } from '@/components/page';
import { PerformanceReport } from '@/components/performance-report';
import { CampaignStatusBadge, StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form';
import { DefinitionList, EmptyState, Progress, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function AdvertiserPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'overview');
  const { data: c } = useQuery({ queryKey: ['client', id], queryFn: () => api.get(`/clients/${id}`) });
  const { data: brands } = useQuery({ queryKey: ['client-end-clients', id], queryFn: () => api.get(`/clients/${id}/end-clients`) });
  const { data: report } = useQuery({ queryKey: ['client-report', id], queryFn: () => api.get(`/clients/${id}/report`), enabled: tab === 'report' });
  const [edit, setEdit] = useState<any>(null);
  const [io, setIo] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<any>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['client', id] }); qc.invalidateQueries({ queryKey: ['client-end-clients', id] }); };
  const save = useMutation({ mutationFn: () => api.patch(`/clients/${id}`, clientPayload(edit)), onSuccess: () => { toast.success('Advertiser updated'); setEdit(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const addIo = useMutation({ mutationFn: () => api.post(`/clients/${id}/insertion-orders`, { ...io, startsOn: io.startsOn || null, endsOn: io.endsOn || null }), onSuccess: () => { toast.success('Insertion order added'); setIo(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const endRelation = useMutation({ mutationFn: () => api.post(`/clients/${id}/end-clients/${ending.id}/deactivate`), onSuccess: () => { toast.success(`${ending.name} is no longer offered for new campaigns of this advertiser`); setEnding(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  if (!c) return <Skeleton className="h-96" />;
  const activeBrands = (brands ?? []).filter((b: any) => b.status === 'active');
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Advertisers', href: '/clients' }, { label: c.code }]}
        title={c.name}
        description="Advertiser / direct client"
        meta={<><span className="font-mono text-xs text-slate-500">{c.code}</span><StatusBadge value={c.status} />{c.website && <span>{c.website}</span>}</>}
        actions={<>
          {can('campaigns.create') && <Button asChild><Link href={`/campaigns/new?clientId=${id}`}><Plus />New campaign</Link></Button>}
          {can('clients.manage') && <Button variant="secondary" onClick={() => setAdding(true)}><Link2 />Add end client</Button>}
          {can('clients.manage') && <Button variant="secondary" onClick={() => setEdit(clientValues(c))}><Pencil />Edit</Button>}
        </>}
      />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'overview' ? null : v })} className="mb-4">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="end-clients" count={activeBrands.length}>End clients</TabsTrigger>
          <TabsTrigger value="campaigns" count={c.campaigns.length}>Campaigns</TabsTrigger>
          <TabsTrigger value="report">Report</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'overview' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            <Card>
              <CardHeader title="Insertion orders" description="Contracted volume and CPL. Campaigns draw down from these." actions={can('clients.manage') && can('commercial.edit') && <Button size="sm" onClick={() => setIo({ ioNumber: '', contractedQuantity: 500, cpl: 0, currency: 'USD', paymentTerms: 'Net 30', startsOn: '', endsOn: '' })}><Plus />Add IO</Button>} />
              {!c.insertionOrders.length ? <EmptyState title="No insertion orders" /> : (
                <table className="w-full text-[13px]">
                  <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['IO', 'Contracted', 'Used by campaigns', 'CPL', 'Terms', 'Period'].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                  <tbody>{c.insertionOrders.map((o: any) => (
                    <tr key={o.id} className="border-t border-slate-100">
                      <td className="px-4 py-2.5 font-medium">{o.ioNumber}</td>
                      <td className="px-4 py-2.5 tabular-nums">{fmtNumber(o.contractedQuantity)}</td>
                      <td className="w-48 px-4 py-2.5"><Progress value={(o.allocatedQuantity / o.contractedQuantity) * 100} /><span className="text-2xs text-slate-500">{fmtNumber(o.allocatedQuantity)} of {fmtNumber(o.contractedQuantity)}</span></td>
                      <td className="px-4 py-2.5">{o.cpl !== undefined ? fmtMoney(o.cpl, o.currency) : '—'}</td>
                      <td className="px-4 py-2.5">{o.paymentTerms ?? '—'}</td>
                      <td className="px-4 py-2.5 text-xs">{fmtDate(o.startsOn)} – {fmtDate(o.endsOn)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </Card>
            <Card>
              <CardHeader title="End clients" description="Brands this advertiser runs campaigns for" actions={<Button size="sm" variant="secondary" onClick={() => set({ tab: 'end-clients' })}>Manage</Button>} />
              <CardBody>{activeBrands.length ? <div className="flex flex-wrap gap-2">{activeBrands.map((b: any) => <Link key={b.id} href={`/end-clients/${b.id}`}><Badge tone="brand">{b.name}</Badge></Link>)}</div> : <p className="text-sm text-slate-500">No end clients yet.</p>}</CardBody>
            </Card>
          </div>
          <Card>
            <CardHeader title="Advertiser details" />
            <CardBody>
              <DefinitionList cols={2} items={[
                ['Industry', c.industry], ['Country', c.country], ['Account manager', c.accountManager], ['Created', fmtDate(c.createdAt)],
                ['Primary contact', [c.primaryContactName, c.primaryContactEmail, c.primaryContactPhone].filter(Boolean).join(' · ') || null],
                ['Billing contact', [c.billingContactName, c.billingEmail, c.billingContactPhone].filter(Boolean).join(' · ') || null],
                ...(c.commercialTerms !== undefined ? [['Commercial terms', c.commercialTerms] as [string, React.ReactNode]] : []),
                ['Notes', c.notes],
              ]} />
            </CardBody>
          </Card>
        </div>
      )}

      {tab === 'end-clients' && (
        <Card>
          <CardHeader title="End clients (brands)" description="A brand is stored once and can be shared with other advertisers. Ending a relationship keeps existing campaigns unchanged." actions={can('clients.manage') && <Button size="sm" onClick={() => setAdding(true)}><Plus />Add end client</Button>} />
          {!brands?.length ? <EmptyState title="No end clients yet" description="Add the brands this advertiser promotes so campaigns can be linked to them." /> : (
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['End client', 'Domain', 'Industry', 'Campaigns', 'Shared with', 'Relationship', ''].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>{brands.map((b: any) => (
                <tr key={b.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5"><Link className="font-medium text-brand-700 hover:underline" href={`/end-clients/${b.id}`}>{b.name}</Link> <span className="font-mono text-2xs text-slate-500">{b.code}</span>{b.note && <p className="text-xs text-slate-500">{b.note}</p>}</td>
                  <td className="px-4 py-2.5">{b.rootDomain ?? '—'}</td>
                  <td className="px-4 py-2.5">{b.industry ?? '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums"><Link className="hover:underline" href={`/campaigns?clientId=${id}&endClientId=${b.id}`}>{fmtNumber(b.campaigns)}</Link></td>
                  <td className="px-4 py-2.5">{b.otherAdvertisers ? <Badge tone="amber">{b.otherAdvertisers} other advertiser{b.otherAdvertisers > 1 ? 's' : ''}</Badge> : '—'}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={b.status} /><span className="ml-2 text-2xs text-slate-500">since {fmtDate(b.since)}</span></td>
                  <td className="px-4 py-2.5 text-right">{can('clients.manage') && b.status === 'active' && <Button size="sm" variant="ghost" onClick={() => setEnding(b)}><Unlink />End</Button>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'campaigns' && (
        <Card>
          <CardHeader title="Campaigns" actions={<Button size="sm" variant="secondary" asChild><Link href={`/campaigns?clientId=${id}&groupBy=end_client`}>Open in campaign list</Link></Button>} />
          {!c.campaigns.length ? <EmptyState title="No campaigns yet" /> : (
            <ul className="divide-y divide-slate-100">
              {c.campaigns.map((x: any) => (
                <li key={x.id} className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-slate-50" onClick={() => router.push(`/campaigns/${x.id}`)}>
                  <span className="w-32 font-mono text-xs text-slate-500">{x.code}</span>
                  <span className="flex-1"><span className="text-sm font-medium">{x.name}</span><span className="block text-xs text-slate-500">{x.end_client_name ?? 'No end client'} · {x.type_label}{x.external_campaign_id ? ` · Ref ${x.external_campaign_id}` : ''}</span></span>
                  <span className="text-xs text-slate-500">{fmtNumber(x.target_quantity)} leads · {fmtDate(x.starts_on)} – {fmtDate(x.ends_on)}</span>
                  <CampaignStatusBadge status={x.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === 'report' && (
        <PerformanceReport report={report} showEndClientColumn groups={report ? [
          { title: 'By end client', rows: report.byEndClient, first: 'End client' },
          { title: 'By campaign type', rows: report.byCampaignType, first: 'Type' },
          { title: 'By qualification model', rows: report.byQualificationModel, first: 'Model' },
        ] : []} />
      )}

      <AddEndClientDialog advertiserId={id} advertiserName={c.name} open={adding} onOpenChange={setAdding} />
      <ConfirmDialog open={!!ending} onOpenChange={(v) => !v && setEnding(null)} title={`End relationship with ${ending?.name ?? ''}?`} description="New campaigns of this advertiser can no longer use this brand. Existing campaigns keep it; you can add the brand again later." confirmLabel="End relationship" danger loading={endRelation.isPending} onConfirm={() => endRelation.mutate()} />
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        <DialogContent title="Edit advertiser" className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save</Button></>}>{edit && <ClientFormFields f={edit} setF={setEdit} />}</DialogContent>
      </Dialog>
      <Dialog open={!!io} onOpenChange={(v) => !v && setIo(null)}>
        <DialogContent title="Add insertion order" footer={<><Button variant="secondary" onClick={() => setIo(null)}>Cancel</Button><Button onClick={() => addIo.mutate()} loading={addIo.isPending} disabled={!io?.ioNumber}>Add</Button></>}>
          {io && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="IO number" required><Input value={io.ioNumber} onChange={(e) => setIo({ ...io, ioNumber: e.target.value })} /></Field>
              <Field label="Contracted quantity"><Input type="number" value={io.contractedQuantity} onChange={(e) => setIo({ ...io, contractedQuantity: Number(e.target.value) })} /></Field>
              <Field label="CPL"><Input type="number" step="0.01" value={io.cpl} onChange={(e) => setIo({ ...io, cpl: Number(e.target.value) })} /></Field>
              <Field label="Currency"><Input value={io.currency} maxLength={3} onChange={(e) => setIo({ ...io, currency: e.target.value.toUpperCase() })} /></Field>
              <Field label="Payment terms"><Input value={io.paymentTerms} onChange={(e) => setIo({ ...io, paymentTerms: e.target.value })} /></Field>
              <div />
              <Field label="Starts"><Input type="date" value={io.startsOn} onChange={(e) => setIo({ ...io, startsOn: e.target.value })} /></Field>
              <Field label="Ends"><Input type="date" value={io.endsOn} onChange={(e) => setIo({ ...io, endsOn: e.target.value })} /></Field>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
