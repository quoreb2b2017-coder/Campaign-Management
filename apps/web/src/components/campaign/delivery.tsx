'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Link2, Package, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';

export function DeliveryFormatTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const { data: schemas } = useQuery({ queryKey: ['delivery-schemas'], queryFn: () => api.get('/delivery-schemas') });
  const [choice, setChoice] = useState('');
  const vid = c.deliverySchema?.versionId;
  const { data: sample } = useQuery({ queryKey: ['sample', vid, c.id], queryFn: () => api.get(`/delivery-schema-versions/${vid}/sample?campaignId=${c.id}&format=json`), enabled: !!vid });
  const attach = useMutation({ mutationFn: () => api.put(`/campaigns/${c.id}/delivery-schema`, { schemaVersionId: choice }), onSuccess: () => { toast.success('Delivery format attached'); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const active = (schemas ?? []).filter((s: any) => s.activeVersionId);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Delivery format" description="The exact columns, order and formatting the client receives." actions={c.deliverySchema && <Button size="sm" variant="secondary" asChild><Link href={`/delivery/formats/${c.deliverySchema.schemaId}`}>Open mapping editor</Link></Button>} />
        <CardBody className="space-y-4">
          {c.deliverySchema ? <p className="text-sm">Using <strong>{c.deliverySchema.name}</strong>, version {c.deliverySchema.versionNo}.</p> : <Notice tone="amber">No delivery format attached. Go-live and delivery are blocked until one is.</Notice>}
          {can('delivery_schema.manage') && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Attach an active format" className="min-w-[320px]">
                <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Choose a format…</option>
                  {active.map((s: any) => <option key={s.id} value={s.activeVersionId}>{s.name} · v{s.activeVersionNo}{s.isTemplate ? ' (template)' : ''}{s.client ? ` · ${s.client}` : ''}</option>)}
                </Select>
              </Field>
              <Button onClick={() => attach.mutate()} disabled={!choice} loading={attach.isPending}><Link2 />Attach</Button>
              <Button variant="ghost" asChild><Link href="/delivery/formats">Build a client-specific format</Link></Button>
            </div>
          )}
        </CardBody>
      </Card>
      {vid && (
        <Card>
          <CardHeader title="Sample export" description="Built from this campaign's most recent submitted leads (or example values if none yet)." actions={<Button size="sm" variant="secondary" asChild><a href={`/api/v1/delivery-schema-versions/${vid}/sample?campaignId=${c.id}`}><Download />Download sample</a></Button>} />
          {!sample ? <Skeleton className="m-4 h-24" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr>{sample.header.map((h: string) => <th key={h} className="whitespace-nowrap px-3 py-2 text-left font-medium text-slate-600">{h}</th>)}</tr></thead>
                <tbody>{sample.rows.map((r: string[], i: number) => <tr key={i} className="border-t border-slate-100">{r.map((v, j) => <td key={j} className="whitespace-nowrap px-3 py-1.5 text-slate-700">{v}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

export function BatchesTable({ campaignId }: { campaignId?: string }) {
  const router = useRouter();
  const { data, isLoading } = useQuery({ queryKey: ['batches', campaignId ?? 'all'], queryFn: () => api.get(`/delivery/batches${campaignId ? `?campaignId=${campaignId}` : ''}`) });
  return (
    <DataTable
      storageKey="batches"
      loading={isLoading}
      data={data}
      onRowClick={(b: any) => router.push(`/delivery/${b.id}`)}
      emptyTitle="No delivery batches yet"
      columns={[
        { header: 'Batch', id: 'code', cell: ({ row }) => <span className="font-mono text-xs font-medium">{row.original.code}</span> },
        ...(!campaignId ? [{ header: 'Campaign', id: 'campaign', cell: ({ row }: any) => <div><p className="font-medium">{row.original.campaignName}</p><p className="font-mono text-2xs text-slate-500">{row.original.campaignCode}</p></div> }, { header: 'Client', accessorKey: 'client' }] : []),
        { header: 'Status', id: 'status', cell: ({ row }) => <StatusBadge value={row.original.status} /> },
        { header: 'Leads', id: 'leads', cell: ({ row }) => fmtNumber(row.original.leadCount) },
        { header: 'Client decision', id: 'clientDecision', cell: ({ row: { original: b } }) => b.status === 'released' ? <span className="text-xs"><StatusBadge value={b.clientStatus} /> {b.accepted} ✓ · {b.rejected} ✗</span> : '—' },
        { header: 'Format', id: 'format', cell: ({ row }) => <span className="text-xs">{row.original.schemaName} v{row.original.schemaVersionNo}</span> },
        { header: 'Method', id: 'method', cell: ({ row }) => humanize(row.original.deliveryMethod) },
        { header: 'Created', id: 'created', cell: ({ row }) => <span className="text-xs">{fmtDateTime(row.original.createdAt)} · {row.original.generatedBy}</span> },
        { header: 'Released', id: 'released', cell: ({ row }) => <span className="text-xs">{row.original.releasedAt ? `${fmtDateTime(row.original.releasedAt)} · ${row.original.approvedBy}` : '—'}</span> },
      ]}
    />
  );
}

/** Builds a batch through the delivery gate; shows every excluded lead and why. */
export function NewBatchDialog({ campaignId, open, onOpenChange }: { campaignId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [maxLeads, setMax] = useState(100);
  const [method, setMethod] = useState('download');
  const { data: elig, isLoading } = useQuery({ queryKey: ['eligibility', campaignId], queryFn: () => api.get(`/delivery/eligibility?campaignId=${campaignId}`), enabled: open && !!campaignId });
  const create = useMutation({
    mutationFn: () => api.post('/delivery/batches', { campaignId, maxLeads, deliveryMethod: method }),
    onSuccess: (r) => { toast.success(`${r.code}: ${r.included} leads, awaiting release`); qc.invalidateQueries({ queryKey: ['batches'] }); onOpenChange(false); router.push(`/delivery/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reasons = (elig?.excluded ?? []).reduce((m: Record<string, number>, x: any) => ({ ...m, [x.reason]: (m[x.reason] ?? 0) + 1 }), {});
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create delivery batch" description="Only leads that passed every required stage can be included." footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={!elig?.included?.length || !!elig?.blocked}><Package />Create batch</Button></>}>
        {isLoading ? <Skeleton className="h-24" /> : elig?.blocked ? <Notice tone="red">{elig.blocked}</Notice> : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-md bg-emerald-50 p-3"><p className="text-xl font-semibold text-emerald-700">{fmtNumber(elig?.included?.length)}</p><p className="text-xs text-emerald-800">Eligible</p></div>
              <div className="rounded-md bg-slate-50 p-3"><p className="text-xl font-semibold">{fmtNumber(elig?.excluded?.length)}</p><p className="text-xs text-slate-600">Excluded</p></div>
              <div className="rounded-md bg-slate-50 p-3"><p className="text-xl font-semibold">{elig?.capRemaining ?? '∞'}</p><p className="text-xs text-slate-600">Cap room</p></div>
            </div>
            {Object.keys(reasons).length > 0 && <ul className="space-y-1 text-xs text-slate-600">{Object.entries(reasons).map(([r, n]) => <li key={r}>• {n as number} × {r}</li>)}</ul>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Maximum leads in this batch"><Input type="number" min={1} value={maxLeads} onChange={(e) => setMax(Number(e.target.value))} /></Field>
              <Field label="Delivery method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['download', 'email', 'portal', 'sftp'].map((m) => <option key={m} value={m}>{humanize(m)}</option>)}</Select></Field>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DeliveryTab({ c }: { c: any }) {
  const can = useCan();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-600">{fmtNumber(c.counts.readyForDelivery)} leads are ready to deliver.</p>
        {can('delivery.batch.create') && <Button size="sm" onClick={() => setOpen(true)}><Send />New delivery batch</Button>}
      </div>
      <BatchesTable campaignId={c.id} />
      <NewBatchDialog campaignId={c.id} open={open} onOpenChange={setOpen} />
    </div>
  );
}
