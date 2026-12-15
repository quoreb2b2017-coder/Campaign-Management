'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Link2, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SearchInput } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { cn } from '@/lib/utils';

/** End client (brand): the company whose products the campaign promotes. One brand record, many advertisers. */
export const EMPTY_END_CLIENT = { name: '', website: '', industry: '', headquartersCountry: '', linkedinUrl: '', description: '', status: 'active' };

export function endClientValues(e: any) {
  const out: Record<string, string> = {};
  for (const k of Object.keys(EMPTY_END_CLIENT)) out[k] = e?.[k] ?? (EMPTY_END_CLIENT as Record<string, string>)[k];
  return out;
}

export const endClientPayload = (f: any) => ({
  name: f.name, status: f.status || 'active',
  website: f.website || null, industry: f.industry || null, headquartersCountry: f.headquartersCountry || null, linkedinUrl: f.linkedinUrl || null, description: f.description || null,
});

export function EndClientFormFields({ f, setF, hideStatus }: { f: any; setF: (v: any) => void; hideStatus?: boolean }) {
  const bind = (k: string) => ({ value: f[k] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Brand name" required hint="The company being promoted, e.g. Dell Technologies" className="sm:col-span-2"><Input {...bind('name')} /></Field>
      <Field label="Website" hint="Used to recognise the same brand under another name"><Input {...bind('website')} placeholder="dell.com" /></Field>
      <Field label="Industry"><Input {...bind('industry')} /></Field>
      <Field label="Headquarters country"><Input {...bind('headquartersCountry')} /></Field>
      <Field label="LinkedIn page"><Input {...bind('linkedinUrl')} /></Field>
      <Field label="Description" className="sm:col-span-2"><Textarea rows={2} {...bind('description')} /></Field>
      {!hideStatus && <Field label="Status"><Select {...bind('status')}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>}
    </div>
  );
}

type Option = { id: string; code: string; name: string; rootDomain: string | null; associated: boolean; advertisers: Array<{ advertiserId: string; advertiserName: string }> };

/**
 * Adds an end client to an advertiser: pick an existing brand (never duplicated) or create a new one. When the brand is
 * already promoted through another advertiser, the relationship is shown and must be confirmed.
 */
export function AddEndClientDialog({ advertiserId, advertiserName, open, onOpenChange, onDone }: { advertiserId: string; advertiserName?: string; open: boolean; onOpenChange: (v: boolean) => void; onDone?: (e: { id: string; name: string }) => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'existing' | 'new'>('existing');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Option | null>(null);
  const [confirm, setConfirm] = useState<{ endClient: { id: string; name: string }; advertisers: Array<{ id: string; name: string }> } | null>(null);
  const [note, setNote] = useState('');
  const [f, setF] = useState<any>(EMPTY_END_CLIENT);
  const [duplicate, setDuplicate] = useState<{ endClientId: string; name: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: options } = useQuery<Option[]>({ queryKey: ['end-client-options', advertiserId, q], queryFn: () => api.get(`/end-clients/options${qs({ advertiserId, q })}`), enabled: open });

  useEffect(() => {
    if (!open) { setTab('existing'); setQ(''); setPicked(null); setConfirm(null); setNote(''); setF(EMPTY_END_CLIENT); setDuplicate(null); }
  }, [open]);

  const finish = (e: { id: string; name: string }, msg: string) => {
    toast.success(msg);
    for (const k of [['client-end-clients', advertiserId], ['end-client-options'], ['end-clients'], ['client', advertiserId]]) qc.invalidateQueries({ queryKey: k });
    onDone?.(e);
    onOpenChange(false);
  };

  async function associate(endClient: { id: string; name: string }, confirmed: boolean) {
    setBusy(true);
    try {
      await api.post(`/clients/${advertiserId}/end-clients`, { endClientId: endClient.id, confirmSharedBrand: confirmed, note: note || null });
      finish(endClient, `${endClient.name} associated with ${advertiserName ?? 'the advertiser'}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONFIRM_SHARED_BRAND') setConfirm({ endClient, advertisers: (e.details as any)?.advertisers ?? [] });
      else toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    setDuplicate(null);
    try {
      const r = await api.post('/end-clients', { ...endClientPayload(f), advertiserId });
      finish({ id: r.id, name: f.name }, `${r.code} ${f.name} created and associated`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'END_CLIENT_EXISTS') setDuplicate({ endClientId: (e.details as any).endClientId, name: (e.details as any).name ?? 'the existing brand', message: e.message });
      else toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const footer = confirm ? (
    <><Button variant="secondary" onClick={() => setConfirm(null)}>Back</Button><Button onClick={() => associate(confirm.endClient, true)} loading={busy}><Check />Confirm shared brand</Button></>
  ) : tab === 'existing' ? (
    <><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!picked || picked.associated} loading={busy} onClick={() => picked && associate(picked, false)}><Link2 />Associate</Button></>
  ) : (
    <><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={(f.name ?? '').trim().length < 2} loading={busy} onClick={create}><Plus />Create end client</Button></>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Add end client${advertiserName ? ` for ${advertiserName}` : ''}`} description="Brands are kept once and shared between advertisers. Pick the existing brand when it is already in the directory." className="max-w-2xl" footer={footer}>
        {confirm ? (
          <div className="space-y-4">
            <Notice tone="amber">
              <p className="font-medium">{confirm.endClient.name} is already promoted through {confirm.advertisers.map((a) => a.name).join(', ')}.</p>
              <p className="mt-1">Confirm that {advertiserName ?? 'this advertiser'} also runs campaigns for this brand. The brand record is shared; suppression lists stay separate per advertiser.</p>
            </Notice>
            <Field label="Note (optional)" hint="Why this advertiser promotes the brand, e.g. regional programme"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        ) : (
          <>
            <Tabs value={tab} onValueChange={(v) => setTab(v as 'existing' | 'new')} className="mb-4">
              <TabsList><TabsTrigger value="existing">Select existing</TabsTrigger><TabsTrigger value="new">Create new</TabsTrigger></TabsList>
            </Tabs>
            {tab === 'existing' ? (
              <div className="space-y-3">
                <SearchInput value={q} onChange={setQ} placeholder="Search brand name or domain" />
                <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                  {!options?.length && <li className="px-3 py-6 text-center text-sm text-slate-500">No brands match. Create a new one instead.</li>}
                  {options?.map((o) => (
                    <li key={o.id}>
                      <button type="button" disabled={o.associated} onClick={() => setPicked(o)} className={cn('flex w-full items-start gap-3 px-3 py-2.5 text-left text-sm hover:bg-slate-50 disabled:cursor-default disabled:opacity-60', picked?.id === o.id && 'bg-brand-50')}>
                        <span className="flex-1">
                          <span className="font-medium text-slate-900">{o.name}</span> <span className="font-mono text-2xs text-slate-500">{o.code}</span>
                          {o.rootDomain && <span className="ml-2 text-xs text-slate-500">{o.rootDomain}</span>}
                          {o.advertisers.length > 0 && <span className="mt-0.5 block text-xs text-slate-500">Advertisers: {o.advertisers.map((a) => a.advertiserName).join(', ')}</span>}
                        </span>
                        {o.associated ? <Badge tone="green">Already associated</Badge> : o.advertisers.length > 0 ? <Badge tone="amber">Shared brand</Badge> : null}
                      </button>
                    </li>
                  ))}
                </ul>
                {picked && !picked.associated && <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
              </div>
            ) : (
              <div className="space-y-4">
                {duplicate && (
                  <Notice tone="amber">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="flex-1">
                        <p>{duplicate.message}</p>
                        <Button size="sm" className="mt-2" loading={busy} onClick={() => associate({ id: duplicate.endClientId, name: duplicate.name }, false)}><Link2 />Use {duplicate.name}</Button>
                      </div>
                    </div>
                  </Notice>
                )}
                <EndClientFormFields f={f} setF={setF} hideStatus />
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
