'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form';
import { DefinitionList, EmptyState, Progress, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { ClientFormFields, clientPayload } from '@/components/client-form';

export default function ClientPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const { data: c } = useQuery({ queryKey: ['client', id], queryFn: () => api.get(`/clients/${id}`) });
  const [edit, setEdit] = useState<any>(null);
  const [io, setIo] = useState<any>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['client', id] });
  const save = useMutation({ mutationFn: () => api.patch(`/clients/${id}`, clientPayload(edit)), onSuccess: () => { toast.success('Client updated'); setEdit(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const addIo = useMutation({ mutationFn: () => api.post(`/clients/${id}/insertion-orders`, { ...io, startsOn: io.startsOn || null, endsOn: io.endsOn || null }), onSuccess: () => { toast.success('Insertion order added'); setIo(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  if (!c) return <Skeleton className="h-96" />;
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Clients', href: '/clients' }, { label: c.code }]}
        title={c.name}
        meta={<><span className="font-mono text-xs text-slate-500">{c.code}</span><StatusBadge value={c.status} />{c.website && <span>{c.website}</span>}</>}
        actions={<>{can('campaigns.create') && <Button asChild><Link href="/campaigns/new"><Plus />New campaign</Link></Button>}{can('clients.manage') && <Button variant="secondary" onClick={() => setEdit({ name: c.name, website: c.website ?? '', industry: c.industry ?? '', country: c.country ?? '', accountManagerId: c.accountManagerId ?? '', billingEmail: c.billingEmail ?? '', notes: c.notes ?? '', status: c.status })}><Pencil />Edit</Button>}</>}
      />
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
            <CardHeader title="Campaigns" />
            {!c.campaigns.length ? <EmptyState title="No campaigns yet" /> : (
              <ul className="divide-y divide-slate-100">
                {c.campaigns.map((x: any) => (
                  <li key={x.id} className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-slate-50" onClick={() => router.push(`/campaigns/${x.id}`)}>
                    <span className="font-mono text-xs text-slate-500">{x.code}</span>
                    <span className="flex-1 text-sm font-medium">{x.name}</span>
                    <span className="text-xs text-slate-500">{fmtNumber(x.target_quantity)} leads · {fmtDate(x.starts_on)} – {fmtDate(x.ends_on)}</span>
                    <CampaignStatusBadge status={x.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card>
          <CardHeader title="Client details" />
          <CardBody><DefinitionList cols={2} items={[['Industry', c.industry], ['Country', c.country], ['Account manager', c.accountManager], ['Billing email', c.billingEmail], ['Created', fmtDate(c.createdAt)], ['Notes', c.notes]]} /></CardBody>
        </Card>
      </div>
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        <DialogContent title="Edit client" footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save</Button></>}>{edit && <ClientFormFields f={edit} setF={setEdit} />}</DialogContent>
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
