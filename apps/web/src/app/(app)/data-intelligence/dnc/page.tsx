'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCheck, Plus, Search, Upload } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { DataTable } from '@/components/data-table';
import { DI } from '@/components/dice';
import { FileDrop } from '@/components/file-drop';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const SOURCES = ['national_registry', 'client_list', 'call_opt_out', 'email_unsubscribe', 'internal_request', 'legal_request'];
const EMPTY = { value: '', kind: '', scope: 'global', clientId: '', campaignId: '', country: '', source: 'internal_request', jurisdiction: '', reason: '' };

export default function DncPage() {
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const url = useUrlState();
  const status = url.get('status', 'active');
  const source = url.get('source');
  const scope = url.get('scope');
  const page = Number(url.get('page', '1'));
  const [lookup, setLookup] = useState('');
  const [q, setQ] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['dice-dnc', status, source, scope, page, q], queryFn: () => api.get(`${DI}/dnc${qs({ status, source, scope, page, q, pageSize: 50 })}`) });
  const { data: imports } = useQuery({ queryKey: ['dice-dnc-imports'], queryFn: () => api.get(`${DI}/dnc/imports`) });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const { data: campaigns } = useQuery({ queryKey: ['campaign-options-dice'], queryFn: () => api.get('/campaigns?pageSize=200') });
  const [add, setAdd] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [bulk, setBulk] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [request, setRequest] = useState<any | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['dice-dnc'] }); qc.invalidateQueries({ queryKey: ['dice-dnc-imports'] }); };
  const body = () => ({ ...form, kind: form.kind || undefined, clientId: form.scope === 'client' ? form.clientId : null, campaignId: form.scope === 'campaign' ? form.campaignId : null, country: form.country || null, jurisdiction: form.jurisdiction || null, reason: form.reason || null });
  const addOne = useMutation({ mutationFn: () => api.post(`${DI}/dnc`, body()), onSuccess: (r) => { toast.success(r.duplicate ? 'Already in the vault' : 'Added to the DNC vault'); setAdd(false); setForm(EMPTY); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      for (const [k, v] of Object.entries(body())) if (v !== null && v !== undefined && k !== 'value') fd.append(k, String(v));
      return api.upload(`${DI}/dnc/import`, fd);
    },
    onSuccess: (r) => { toast.success(`${fmtNumber(r.added)} added · ${fmtNumber(r.duplicates)} already present · ${fmtNumber(r.invalid)} not usable`); setBulk(false); setFile(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ask = useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post(`${DI}/dnc/${id}/deactivate-request`, { reason }), onSuccess: () => { toast.success('Request recorded. A second authorised person must approve it.'); setRequest(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const approve = useMutation({ mutationFn: (id: string) => api.post(`${DI}/dnc/${id}/deactivate-approve`), onSuccess: () => { toast.success('Entry deactivated'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const count = (k: string, st = 'active') => (data?.stats ?? []).filter((s: any) => s.kind === k && s.status === st).reduce((n: number, s: any) => n + s.n, 0);
  const scopeFields = (
    <>
      <Field label="Applies to">
        <Select value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}><option value="global">Everyone (global)</option><option value="client">One client</option><option value="campaign">One campaign</option></Select>
      </Field>
      {form.scope === 'client' && <Field label="Client" required><Select value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })}><option value="">Choose…</option>{clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
      {form.scope === 'campaign' && <Field label="Campaign" required><Select value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}><option value="">Choose…</option>{campaigns?.items?.map((c: any) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select></Field>}
      <Field label="Source"><Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>{SOURCES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
      <Field label="Jurisdiction" hint="e.g. US-TCPA, UK-TPS, IN-NCPR"><Input value={form.jurisdiction} onChange={(e) => setForm({ ...form, jurisdiction: e.target.value })} /></Field>
      <Field label="Default country for local numbers" hint="Numbers without +country code need this"><Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} placeholder="United States" /></Field>
      <Field label="Reason"><Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
    </>
  );
  return (
    <>
      <PageHeader
        title="DNC vault"
        description="Do-not-call and do-not-contact entries: registry, client lists and opt-outs captured on calls. Checked at import, cleansing, QC, export, promotion, allocation, before every call and before every delivery."
        actions={can('dnc.manage') && <><Button variant="secondary" onClick={() => setBulk(true)}><Upload />Import list</Button><Button onClick={() => setAdd(true)}><Plus />Add number or email</Button></>}
      />
      <Notice tone="blue" className="mb-4">Numbers and emails are stored only as keyed hashes with a masked hint, so the vault can be checked but not read. Entries are never deleted: removal needs a request and a second person’s approval, and both are kept.</Notice>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Active phone entries</p><p className="mt-1 text-2xl font-semibold tabular-nums">{fmtNumber(count('phone'))}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Active email entries</p><p className="mt-1 text-2xl font-semibold tabular-nums">{fmtNumber(count('email'))}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Deactivated</p><p className="mt-1 text-2xl font-semibold tabular-nums">{fmtNumber(count('phone', 'inactive') + count('email', 'inactive'))}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Files imported</p><p className="mt-1 text-2xl font-semibold tabular-nums">{fmtNumber(imports?.length)}</p></Card>
      </div>
      <Tabs defaultValue="entries">
        <TabsList><TabsTrigger value="entries">Entries</TabsTrigger><TabsTrigger value="imports" count={imports?.length}>Imported files</TabsTrigger></TabsList>
        <TabsContent value="entries" className="pt-3">
          <DataTable
            storageKey="dice-dnc"
            loading={isLoading}
            data={data?.items}
            total={data?.total}
            page={page}
            pageSize={50}
            onPageChange={(p) => url.set({ page: p })}
            emptyTitle={q ? 'Not in the vault' : 'No entries'}
            emptyDescription={q ? 'That number or email has no entry with these filters.' : undefined}
            toolbar={
              <div className="flex flex-wrap items-center gap-2">
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQ(lookup.trim()); url.set({ page: null }); }}>
                  <Input value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Check an exact number (+…) or email" className="w-72" />
                  <Button type="submit" variant="secondary" size="sm"><Search />Check</Button>
                  {q && <Button type="button" size="sm" variant="ghost" onClick={() => { setQ(''); setLookup(''); }}>Clear</Button>}
                </form>
                <Select value={status} onChange={(e) => url.set({ status: e.target.value, page: null })} className="w-36"><option value="active">Active</option><option value="inactive">Deactivated</option><option value="all">All</option></Select>
                <Select value={source} onChange={(e) => url.set({ source: e.target.value, page: null })} className="w-44"><option value="">All sources</option>{SOURCES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
                <Select value={scope} onChange={(e) => url.set({ scope: e.target.value, page: null })} className="w-36"><option value="">Any scope</option><option value="global">Global</option><option value="client">Client</option><option value="campaign">Campaign</option></Select>
              </div>
            }
            columns={[
              { header: 'Type', id: 'kind', cell: ({ row }) => <Badge tone={row.original.kind === 'phone' ? 'blue' : 'violet'}>{row.original.kind}</Badge> },
              { header: 'Entry', id: 'hint', cell: ({ row }) => <span className="font-mono text-xs">{row.original.displayHint}</span> },
              { header: 'Scope', id: 'scope', cell: ({ row }) => row.original.scope === 'global' ? <span className="flex items-center gap-1"><Ban className="h-3.5 w-3.5" />Global</span> : row.original.scope === 'client' ? `Client: ${row.original.client}` : `Campaign: ${row.original.campaign}` },
              { header: 'Source', id: 'src', cell: ({ row }) => <div>{humanize(row.original.source)}{row.original.jurisdiction && <p className="text-xs text-slate-500">{row.original.jurisdiction}</p>}</div> },
              { header: 'Reason', accessorKey: 'reason' },
              { header: 'Added', id: 'at', cell: ({ row }) => <div className="text-xs">{fmtDateTime(row.original.createdAt)}<p className="text-slate-500">{row.original.createdBy}</p></div> },
              { header: 'Status', id: 'status', cell: ({ row }) => row.original.status === 'inactive'
                ? <div className="text-xs"><Badge>Deactivated</Badge><p className="mt-1 text-slate-500">{row.original.deactivationRequestedBy} → {row.original.deactivatedBy}: {row.original.deactivationReason}</p></div>
                : row.original.deactivationRequestedAt ? <div className="text-xs"><Badge tone="amber">Removal requested</Badge><p className="mt-1 text-slate-500">{row.original.deactivationRequestedBy}: {row.original.deactivationReason}</p></div>
                : <Badge tone="green">Active</Badge> },
              ...(can('dnc.deactivate') ? [{ header: '', id: 'act', cell: ({ row }: any) => row.original.status !== 'active' ? null : row.original.deactivationRequestedAt
                ? (row.original.deactivationRequestedBy !== me.fullName && <Button size="sm" variant="secondary" onClick={() => approve.mutate(row.original.id)}><CheckCheck />Approve removal</Button>)
                : <Button size="sm" variant="ghost" onClick={() => setRequest(row.original)}>Request removal</Button> }] : []),
            ]}
          />
        </TabsContent>
        <TabsContent value="imports" className="pt-3">
          <Card>
            <CardHeader title="Imported DNC files" />
            <table className="w-full text-sm">
              <tbody>
                {(imports ?? []).map((i: any) => (
                  <tr key={i.id} className="border-t border-slate-100 first:border-0"><td className="px-4 py-2 font-medium">{i.fileName}</td><td className="px-4 py-2">{humanize(i.scope)} · {humanize(i.source)}{i.jurisdiction ? ` · ${i.jurisdiction}` : ''}</td><td className="px-4 py-2 tabular-nums">{fmtNumber(i.added)} added · {fmtNumber(i.duplicates)} present · {fmtNumber(i.invalid)} unusable</td><td className="px-4 py-2 text-right text-slate-500">{i.by} · {fmtDateTime(i.createdAt)}</td></tr>
                ))}
                {!imports?.length && <tr><td className="px-4 py-6 text-center text-slate-500">No files imported.</td></tr>}
              </tbody>
            </table>
          </Card>
        </TabsContent>
      </Tabs>
      <Dialog open={add} onOpenChange={setAdd}>
        <DialogContent title="Add to the DNC vault" footer={<><Button variant="secondary" onClick={() => setAdd(false)}>Cancel</Button><Button onClick={() => addOne.mutate()} loading={addOne.isPending} disabled={form.value.trim().length < 3}><Plus />Add</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone number or email" required className="sm:col-span-2"><Input value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder="+1 415 555 0100 or name@company.com" autoFocus /></Field>
            {scopeFields}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={bulk} onOpenChange={setBulk}>
        <DialogContent title="Import a DNC list" description="CSV or XLSX. Every cell that is a valid phone number or email is added; anything else is counted as unusable." footer={<><Button variant="secondary" onClick={() => setBulk(false)}>Cancel</Button><Button onClick={() => upload.mutate()} disabled={!file} loading={upload.isPending}><Upload />Import</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><FileDrop file={file} onFile={setFile} accept=".csv,.xlsx" /></div>
            <Field label="Values are"><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="">Detect (phones and emails)</option><option value="phone">Phone numbers</option><option value="email">Emails</option></Select></Field>
            {scopeFields}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!request} onOpenChange={(v) => !v && setRequest(null)} title="Request removal" description={`Ask for ${request?.displayHint} to be deactivated. A different person with DNC rights must approve it.`} reason="required" confirmLabel="Send request" onConfirm={(reason) => ask.mutate({ id: request.id, reason: reason! })} loading={ask.isPending} />
    </>
  );
}
