'use client';

import { ASSET_TYPES, QUESTION_TYPES } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Plus, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { EmptyState, Notice } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, humanize } from '@/lib/format';

export function AssetsTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('campaigns.edit');
  const { data } = useQuery({ queryKey: ['assets', c.id], queryFn: () => api.get(`/campaigns/${c.id}/assets`) });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<any>({ name: '', type: 'whitepaper', url: '', title: '', description: '', touchpointNumber: 1, activatesOn: '', expiresOn: '' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['assets', c.id] }); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); };
  const add = useMutation({
    mutationFn: () => api.post(`/campaigns/${c.id}/assets`, { ...f, activatesOn: f.activatesOn || null, expiresOn: f.expiresOn || null, url: f.url || null }),
    onSuccess: () => { toast.success('Asset added'); setOpen(false); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api.patch(`/campaigns/${c.id}/assets/${id}`, body), onSuccess: () => { toast.success('Asset updated'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/campaigns/${c.id}/assets/${id}`), onSuccess: () => { toast.success('Asset removed'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const touchpoints = [...new Set((data ?? []).map((a: any) => a.touchpointNumber))].sort((a: any, b: any) => a - b) as number[];

  return (
    <Card>
      <CardHeader
        title="Assets & touchpoints"
        description="Single-touch campaigns use touchpoint 1 only. Add touchpoints 2, 3… for multi-touch journeys."
        actions={editable && <Button size="sm" onClick={() => setOpen(true)}><Plus />Add asset</Button>}
      />
      {!data?.length ? <EmptyState title="No assets yet" description="Content syndication and multi-touch campaigns need at least one approved asset before going live." /> : (
        <div className="divide-y divide-slate-100">
          {touchpoints.map((tp) => (
            <div key={tp} className="px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Touchpoint {tp}</p>
              <div className="space-y-2">
                {data.filter((a: any) => a.touchpointNumber === tp).map((a: any) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-md border border-slate-100 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900">{a.name} <span className="font-normal text-slate-500">· v{a.assetVersion}</span></p>
                      <p className="text-xs text-slate-500">{humanize(a.type)}{a.title ? ` · ${a.title}` : ''}{a.expiresOn ? ` · expires ${fmtDate(a.expiresOn)}` : ''}</p>
                    </div>
                    {a.url && <a href={a.url} target="_blank" rel="noreferrer noopener" className="text-xs text-brand-700 hover:underline"><ExternalLink className="inline h-3.5 w-3.5" /> Open</a>}
                    <StatusBadge value={a.approvalStatus} />
                    {editable && a.approvalStatus !== 'approved' && <Button size="sm" variant="secondary" onClick={() => update.mutate({ id: a.id, body: { approvalStatus: 'approved' } })}><CheckCircle2 />Approve</Button>}
                    {editable && a.approvalStatus === 'approved' && <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: a.id, body: { approvalStatus: 'rejected' } })}><XCircle />Withdraw</Button>}
                    {editable && c.status === 'draft' && <Button size="icon" variant="ghost" aria-label="Remove asset" onClick={() => del.mutate(a.id)}><Trash2 /></Button>}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Add asset" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending} disabled={f.name.length < 2}>Add asset</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Asset name" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{ASSET_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}</Select></Field>
            <Field label="Touchpoint"><Input type="number" min={1} value={f.touchpointNumber} onChange={(e) => setF({ ...f, touchpointNumber: Number(e.target.value) })} /></Field>
            <Field label="Asset URL" className="sm:col-span-2"><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>
            <Field label="Content title" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Activation date"><Input type="date" value={f.activatesOn} onChange={(e) => setF({ ...f, activatesOn: e.target.value })} /></Field>
            <Field label="Expiry date"><Input type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></Field>
            <Field label="Description" className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** Renders one question as the agent will see it. Shared with the telemarketing workspace. */
export function QuestionInput({ q, value, onChange }: { q: any; value: any; onChange: (v: any) => void }) {
  const opts: string[] = q.options ?? [];
  switch (q.type) {
    case 'yes_no':
      return <div className="flex gap-2">{['yes', 'no'].map((o) => <Button key={o} type="button" size="sm" variant={value === o ? 'primary' : 'secondary'} onClick={() => onChange(o)}>{humanize(o)}</Button>)}</div>;
    case 'single_select':
      return <div className="flex flex-wrap gap-2">{opts.map((o) => <Button key={o} type="button" size="sm" variant={value === o ? 'primary' : 'secondary'} onClick={() => onChange(o)}>{o}</Button>)}</div>;
    case 'multi_select':
      return <div className="flex flex-wrap gap-x-4 gap-y-2">{opts.map((o) => <Checkbox key={o} label={o} checked={(value ?? []).includes(o)} onChange={(e) => onChange(e.target.checked ? [...(value ?? []), o] : (value ?? []).filter((x: string) => x !== o))} />)}</div>;
    case 'dropdown':
      return <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{opts.map((o) => <option key={o}>{o}</option>)}</Select>;
    case 'numeric':
      return <Input type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'rating':
      return <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <Button key={n} type="button" size="icon" variant={Number(value) === n ? 'primary' : 'secondary'} onClick={() => onChange(String(n))}>{n}</Button>)}</div>;
    default:
      return <Textarea rows={2} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function QuestionsTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('campaigns.edit');
  const { data } = useQuery({ queryKey: ['questions', c.id], queryFn: () => api.get(`/campaigns/${c.id}/questions`) });
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Record<string, any>>({});
  const blank = { text: '', type: 'single_select', optionsText: '', mandatory: true, weight: 10, disqualifyText: '', touchpointNumber: 1, displayOrder: 0 };
  const [f, setF] = useState<any>(blank);
  const refresh = () => qc.invalidateQueries({ queryKey: ['questions', c.id] });
  const add = useMutation({
    mutationFn: () => api.post(`/campaigns/${c.id}/questions`, {
      text: f.text, type: f.type, mandatory: f.mandatory, weight: Number(f.weight), touchpointNumber: Number(f.touchpointNumber), displayOrder: (data?.length ?? 0) + 1,
      options: f.type === 'yes_no' ? [] : f.optionsText.split('\n').map((s: string) => s.trim()).filter(Boolean),
      disqualifyOn: f.disqualifyText.split(',').map((s: string) => s.trim()).filter(Boolean),
    }),
    onSuccess: () => { toast.success('Question added'); setOpen(false); setF(blank); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const retire = useMutation({ mutationFn: (id: string) => api.del(`/campaigns/${c.id}/questions/${id}`), onSuccess: () => { toast.success('Question retired'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const score = (data ?? []).reduce((s: number, q: any) => {
    const a = preview[q.id];
    if (a === undefined || a === '') return s;
    const vals = Array.isArray(a) ? a : [String(a)];
    return (q.disqualifyOn ?? []).some((d: string) => vals.includes(d)) ? s : s + q.weight;
  }, 0);
  const disq = (data ?? []).some((q: any) => { const a = preview[q.id]; const vals = Array.isArray(a) ? a : a ? [String(a)] : []; return (q.disqualifyOn ?? []).some((d: string) => vals.includes(d)); });

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Questionnaire" description="Answers are stored against each lead. Weights add up to the qualification score." actions={editable && <Button size="sm" onClick={() => setOpen(true)}><Plus />Add question</Button>} />
        {!data?.length ? <EmptyState title="No questions yet" description="Add the qualification questions agents must ask." /> : (
          <ol className="divide-y divide-slate-100">
            {data.map((q: any, i: number) => (
              <li key={q.id} className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5 text-xs font-semibold text-slate-400">Q{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-900">{q.text}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Badge>{humanize(q.type)}</Badge>
                    {q.mandatory && <Badge tone="brand">Mandatory</Badge>}
                    <Badge tone="blue">Weight {q.weight}</Badge>
                    <Badge>Touchpoint {q.touchpointNumber}</Badge>
                    {q.disqualifyOn?.length > 0 && <Badge tone="red">Disqualifies on: {q.disqualifyOn.join(', ')}</Badge>}
                  </div>
                  {q.options?.length > 0 && <p className="mt-1 text-xs text-slate-500">Options: {q.options.join(' · ')}</p>}
                </div>
                {editable && <Button size="icon" variant="ghost" aria-label="Retire question" onClick={() => retire.mutate(q.id)}><Trash2 /></Button>}
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card>
        <CardHeader title="Live preview" description="Exactly what agents see on a call." actions={<Badge tone={disq ? 'red' : 'green'}>{disq ? 'Disqualified' : `Score ${score}`}</Badge>} />
        <CardBody className="space-y-5">
          {!data?.length && <p className="text-sm text-slate-500">Questions appear here as you add them.</p>}
          {data?.map((q: any, i: number) => (
            <div key={q.id}>
              <p className="mb-2 text-sm font-medium text-slate-800">{i + 1}. {q.text}{q.mandatory && <span className="text-red-600"> *</span>}</p>
              <QuestionInput q={q} value={preview[q.id]} onChange={(v) => setPreview({ ...preview, [q.id]: v })} />
            </div>
          ))}
        </CardBody>
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Add question" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending} disabled={f.text.length < 3}>Add question</Button></>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Question" required className="sm:col-span-2"><Textarea rows={2} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
            <Field label="Answer type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{QUESTION_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}</Select></Field>
            <Field label="Touchpoint"><Input type="number" min={1} value={f.touchpointNumber} onChange={(e) => setF({ ...f, touchpointNumber: e.target.value })} /></Field>
            {['single_select', 'multi_select', 'dropdown'].includes(f.type) && <Field label="Answer options" hint="One per line" className="sm:col-span-2"><Textarea rows={4} value={f.optionsText} onChange={(e) => setF({ ...f, optionsText: e.target.value })} /></Field>}
            <Field label="Qualification weight"><Input type="number" min={0} max={100} value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></Field>
            <Field label="Disqualify on answers" hint="Comma-separated, e.g. no"><Input value={f.disqualifyText} onChange={(e) => setF({ ...f, disqualifyText: e.target.value })} /></Field>
            <Checkbox label="Mandatory" checked={f.mandatory} onChange={(e) => setF({ ...f, mandatory: e.target.checked })} />
          </div>
          {f.type === 'yes_no' && <Notice tone="blue" className="mt-4">Yes/No answers are stored as “yes” or “no”.</Notice>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
