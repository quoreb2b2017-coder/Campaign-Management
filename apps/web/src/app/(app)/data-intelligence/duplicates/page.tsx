'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, GitMerge, Split, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DI, fieldLabel, JobProgress, personName, ProjectScoped, RecordSheet, RunJobButton, useJobWatcher } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge, Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/form';
import { EmptyState, Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const SHOW = ['first_name', 'last_name', 'business_email', 'direct_phone', 'mobile_phone', 'job_title', 'company_name', 'company_domain', 'country', 'city', 'linkedin_url'];
const BAND_TONE: Record<string, Tone> = { auto: 'gray', strong: 'red', review: 'amber' };

export default function DuplicatesPage() {
  return (
    <>
      <PageHeader title="Duplicate management" description="Exact matches are classified automatically; probable matches wait for a person. Nothing is merged without a reviewer, and every merge can be undone." />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const can = useCan();
  const url = useUrlState();
  const status = url.get('status', 'open');
  const band = url.get('band');
  const page = Number(url.get('page', '1'));
  const watcher = useJobWatcher();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, refetch } = useQuery({ queryKey: ['dice-duplicates', projectId, status, band, page], queryFn: () => api.get(`${DI}/duplicates${qs({ projectId, status, band, page, pageSize: 10 })}`) });
  const pages = data ? Math.max(1, Math.ceil(data.total / 10)) : 1;
  const manage = can('data_intelligence.deduplication.manage');
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {manage && <RunJobButton projectId={projectId} type="deduplicate" endpoint={`${DI}/deduplication/run`} watcher={watcher} label="Find duplicates" />}
        <Select value={status} onChange={(e) => url.set({ status: e.target.value, page: null })} className="w-40"><option value="open">Waiting for review</option><option value="resolved">Resolved</option><option value="all">All</option></Select>
        <Select value={band} onChange={(e) => url.set({ band: e.target.value, page: null })} className="w-44"><option value="">Any confidence</option><option value="strong">Strong (≥ 90%)</option><option value="review">Needs review</option><option value="auto">Exact (automatic)</option></Select>
        <span className="text-sm text-slate-500">{fmtNumber(data?.total)} groups</span>
      </div>
      <JobProgress job={watcher.job} />
      {isLoading ? <Skeleton className="h-96" /> : !data?.items.length ? (
        <Card><EmptyState title={status === 'open' ? 'No duplicates waiting' : 'No groups'} description="Run “Find duplicates” after cleansing. Exact email and LinkedIn matches, shared phones, and similar names at the same company are compared." /></Card>
      ) : (
        <div className="space-y-4">
          {data.items.map((g: any) => <Group key={g.id} g={g} projectId={projectId} manage={manage} onChanged={() => refetch()} onOpen={setOpen} />)}
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => url.set({ page: page - 1 })}><ChevronLeft />Previous</Button>
            <span className="text-sm text-slate-500">Page {page} of {pages}</span>
            <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => url.set({ page: page + 1 })}>Next<ChevronRight /></Button>
          </div>
        </div>
      )}
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
    </>
  );
}

function Group({ g, projectId, manage, onChanged, onOpen }: { g: any; projectId: string; manage: boolean; onChanged: () => void; onOpen: (id: string) => void }) {
  const records = g.members.filter((m: any) => m.recordId);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [survivor, setSurvivor] = useState<string>(records[0]?.recordId ?? '');
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const differing = SHOW.filter((f) => new Set(records.map((m: any) => m.values?.[f] ?? '')).size > 1);
  const done = () => { onChanged(); setMergeOpen(false); setNote(''); };
  const resolve = useMutation({ mutationFn: (b: any) => api.post(`${DI}/duplicates/resolve`, { projectId, groupId: g.id, ...b }), onSuccess: () => { toast.success('Decision saved'); done(); }, onError: (e) => toast.error(errorMessage(e)) });
  const merge = useMutation({ mutationFn: () => api.post(`${DI}/duplicates/merge`, { projectId, groupId: g.id, survivorRecordId: survivor, fieldChoices: choices, note: note || undefined }), onSuccess: () => { toast.success('Records merged. The merge can be undone.'); done(); }, onError: (e) => toast.error(errorMessage(e)) });
  const unmerge = useMutation({ mutationFn: () => api.post(`${DI}/duplicates/unmerge`, { projectId, mergeId: g.mergeId }), onSuccess: () => { toast.success('Merge undone; both records restored'); done(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">
        <Badge tone={BAND_TONE[g.band] ?? 'gray'}>{g.band === 'auto' ? 'Exact match' : g.band === 'strong' ? 'Strong match' : 'Possible match'}</Badge>
        <span className="text-sm font-medium tabular-nums">{Math.round(g.confidence * 100)}%</span>
        <Badge>{humanize(g.level)}</Badge>
        {g.status === 'resolved' && <Badge tone="green">{humanize(g.resolution)}</Badge>}
        {g.note && <span className="text-xs text-slate-500">{g.note}</span>}
        {g.resolvedBy && <span className="text-xs text-slate-500">· {g.resolvedBy} {fmtDateTime(g.resolvedAt)}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          {manage && g.status === 'open' && records.length > 1 && (
            <>
              <Button size="sm" variant="secondary" onClick={() => resolve.mutate({ resolution: 'keep_separate', note: 'Different people' })} loading={resolve.isPending}><Split />Not duplicates</Button>
              <Button size="sm" variant="secondary" onClick={() => resolve.mutate({ resolution: 'duplicate', survivorRecordId: survivor })}>Mark duplicate</Button>
              <Button size="sm" onClick={() => setMergeOpen(true)}><GitMerge />Merge…</Button>
              <Button size="sm" variant="ghost" onClick={() => resolve.mutate({ resolution: 'escalated', note: 'Escalated for a second opinion' })}>Escalate</Button>
            </>
          )}
          {manage && g.status === 'open' && records.length === 1 && <Button size="sm" variant="secondary" onClick={() => resolve.mutate({ resolution: 'linked', survivorRecordId: records[0]?.recordId })}>Link to existing contact</Button>}
          {manage && g.resolution === 'merged' && g.mergeId && <Button size="sm" variant="secondary" onClick={() => unmerge.mutate()} loading={unmerge.isPending}><Undo2 />Undo merge</Button>}
        </div>
      </div>
      <CardBody className="overflow-x-auto p-0">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="px-4 py-2 font-medium">Field</th>
              {g.members.map((m: any) => (
                <th key={m.memberKey} className="px-4 py-2 font-medium">
                  {m.existingContact ? <Badge tone="brand">Existing contact</Badge> : <button className="font-medium text-brand-700 hover:underline" onClick={() => onOpen(m.recordId)}>Row {m.rowNo}{m.fileName ? ` · ${m.fileName}` : ''}</button>}
                  {m.recordId && <span className="ml-1 text-slate-400">score {m.qualityScore ?? '—'}</span>}
                  {m.recordId && g.status === 'open' && records.length > 1 && <label className="ml-2 inline-flex items-center gap-1 text-slate-600"><input type="radio" name={`surv-${g.id}`} className="accent-brand-600" checked={survivor === m.recordId} onChange={() => setSurvivor(m.recordId)} />keep</label>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SHOW.filter((f) => g.members.some((m: any) => m.values?.[f])).map((f) => (
              <tr key={f} className={`border-t border-slate-100 ${differing.includes(f) ? 'bg-amber-50/40' : ''}`}>
                <td className="px-4 py-1.5 text-slate-600">{fieldLabel(f)}</td>
                {g.members.map((m: any) => <td key={m.memberKey} className="px-4 py-1.5 font-mono [overflow-wrap:anywhere]">{m.values?.[f] ?? '—'}</td>)}
              </tr>
            ))}
            <tr className="border-t border-slate-100">
              <td className="px-4 py-1.5 text-slate-600">Evidence</td>
              {g.members.map((m: any) => <td key={m.memberKey} className="px-4 py-1.5">{(m.matchFields ?? []).map((x: string) => <Badge key={x} tone="green" className="mr-1">{fieldLabel(x)}</Badge>)}{(m.conflictFields ?? []).map((x: string) => <Badge key={x} tone="red" className="mr-1">≠ {fieldLabel(x)}</Badge>)}</td>)}
            </tr>
          </tbody>
        </table>
      </CardBody>
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent title="Merge records" description="The kept record takes the values you choose. The others are marked merged (not deleted) and a snapshot is saved so the merge can be undone." footer={<><Button variant="secondary" onClick={() => setMergeOpen(false)}>Cancel</Button><Button onClick={() => merge.mutate()} loading={merge.isPending} disabled={!survivor}><GitMerge />Merge {records.length} records</Button></>}>
          <div className="space-y-4">
            <Field label="Record to keep">
              <Select value={survivor} onChange={(e) => setSurvivor(e.target.value)}>{records.map((m: any) => <option key={m.recordId} value={m.recordId}>Row {m.rowNo} · {personName(m.values)} · score {m.qualityScore ?? '—'}</option>)}</Select>
            </Field>
            {differing.length > 0 ? (
              <div>
                <p className="mb-2 text-sm font-medium text-slate-700">Values that differ</p>
                <div className="space-y-2">
                  {differing.map((f) => (
                    <div key={f} className="rounded-md border border-slate-200 p-2">
                      <p className="mb-1 text-xs font-medium text-slate-500">{fieldLabel(f)}</p>
                      {records.filter((m: any) => m.values?.[f]).map((m: any) => (
                        <label key={m.recordId} className="flex items-center gap-2 text-sm">
                          <input type="radio" name={`f-${g.id}-${f}`} className="accent-brand-600" checked={(choices[f] ?? survivor) === m.recordId} onChange={() => setChoices({ ...choices, [f]: m.recordId })} />
                          <span className="font-mono text-xs">{m.values[f]}</span><span className="text-xs text-slate-400">row {m.rowNo}</span>
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ) : <Notice tone="green">The records agree on every shown field.</Notice>}
            <Field label="Note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why these are the same person" /></Field>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
