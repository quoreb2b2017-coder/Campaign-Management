'use client';

import { ALLOCATION_MODELS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Plus, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { EmptyState, Notice, Progress, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtNumber, humanize } from '@/lib/format';
import { useDirectory } from '@/lib/hooks';

const MODEL_HELP: Record<string, string> = {
  equal: 'Split the total evenly between everyone listed.',
  percentage: 'Give each line a percentage; they must add up to 100.',
  quantity: 'Type an exact quantity for each line.',
  performance: 'Weighted by each person’s approved leads over the last 30 days.',
  manual: 'Exact quantities, recorded as a manual decision.',
  rule: 'Quantities set by a business rule (recorded as rule-based).',
};

export function DistributionTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['allocations', c.id], queryFn: () => api.get(`/campaigns/${c.id}/allocations`) });
  const { data: people } = useDirectory();
  const { data: teams } = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/admin/teams') });
  const [plan, setPlan] = useState(false);
  const [model, setModel] = useState('equal');
  const [total, setTotal] = useState(0);
  const [dueOn, setDueOn] = useState('');
  const [lines, setLines] = useState<Array<{ kind: 'user' | 'team'; id: string; percentage?: number; quantity?: number; dailyLimit?: number }>>([{ kind: 'user', id: '' }]);
  const [preview, setPreview] = useState<any>(null);
  const [exOpen, setExOpen] = useState(false);
  const [ex, setEx] = useState({ extraQuantity: 10, reason: '' });
  const [assign, setAssign] = useState<{ userId: string; count: number } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['allocations', c.id] }); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); };
  useEffect(() => { if (data && plan && !total) setTotal(Math.max(0, data.available)); }, [data, plan, total]);

  const body = () => ({ model, total: Number(total), dueOn: dueOn || null, targets: lines.filter((l) => l.id).map((l) => ({ userId: l.kind === 'user' ? l.id : null, teamId: l.kind === 'team' ? l.id : null, percentage: l.percentage, quantity: l.quantity, dailyLimit: l.dailyLimit || null })) });
  useEffect(() => {
    if (!plan || !lines.some((l) => l.id) || !total) { setPreview(null); return; }
    const t = setTimeout(() => api.post(`/campaigns/${c.id}/allocations/preview`, body()).then(setPreview).catch(() => setPreview(null)), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, model, total, lines]);

  const save = useMutation({ mutationFn: () => api.post(`/campaigns/${c.id}/allocations`, body()), onSuccess: () => { toast.success('Allocation saved; people notified'); setPlan(false); setLines([{ kind: 'user', id: '' }]); setTotal(0); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const requestEx = useMutation({ mutationFn: () => api.post(`/campaigns/${c.id}/allocation-exceptions`, ex), onSuccess: () => { toast.success('Exception requested from Management'); setExOpen(false); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const decide = useMutation({ mutationFn: ({ id, approve }: { id: string; approve: boolean }) => api.post(`/allocation-exceptions/${id}/decide`, { approve }), onSuccess: (_r, v) => { toast.success(v.approve ? 'Exception approved' : 'Exception rejected'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const patch = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/allocations/${id}`, { status }), onSuccess: (_r, v) => { toast.success(`Allocation ${v.status}`); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const doAssign = useMutation({ mutationFn: () => api.post(`/campaigns/${c.id}/assign`, assign), onSuccess: (r) => { toast.success(`${r.assigned} leads assigned`); setAssign(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });

  if (isLoading || !data) return <Skeleton className="h-80" />;
  const pct = c.targetQuantity ? (data.allocated / (data.target + data.extra)) * 100 : 0;
  const canManage = can('allocation.manage') && !['draft', 'pending_approval', 'cancelled', 'archived', 'reconciled'].includes(c.status);

  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="grid gap-4 md:grid-cols-4">
          <div><p className="text-xs text-slate-500">Campaign target</p><p className="text-xl font-semibold tabular-nums">{fmtNumber(data.target)}</p></div>
          <div><p className="text-xs text-slate-500">Approved exceptions</p><p className="text-xl font-semibold tabular-nums">+{fmtNumber(data.extra)}</p></div>
          <div><p className="text-xs text-slate-500">Allocated</p><p className="text-xl font-semibold tabular-nums">{fmtNumber(data.allocated)}</p><Progress value={pct} className="mt-1" tone={pct > 100 ? 'red' : 'brand'} /></div>
          <div><p className="text-xs text-slate-500">Still available</p><p className="text-xl font-semibold tabular-nums">{fmtNumber(data.available)}</p><p className="text-2xs text-slate-500">{fmtNumber(data.unassignedReady)} verified leads waiting to be assigned</p></div>
        </CardBody>
      </Card>
      {['draft', 'pending_approval'].includes(c.status) && <Notice tone="blue">Work can be allocated once the campaign is approved.</Notice>}
      <Card>
        <CardHeader
          title="Allocations"
          description="Who works this campaign and how much of the target each person or team owns."
          actions={canManage && (<>
            {can('allocation.exception.request') && <Button size="sm" variant="secondary" onClick={() => setExOpen(true)}><AlertTriangle />Request exception</Button>}
            <Button size="sm" onClick={() => setPlan(true)}><Plus />Allocate work</Button>
          </>)}
        />
        {!data.allocations.length ? <EmptyState title="No allocations yet" description="Allocate the target to teams or people. Over-allocation is blocked unless Management approves an exception." /> : (
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Assigned to', 'Model', 'Quantity', 'Assigned leads', 'Submitted', 'Approved', 'Daily limit', 'Due', 'Status', ''].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {data.allocations.map((a: any) => (
                <tr key={a.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 font-medium">{a.userName ?? `Team: ${a.teamName}`}</td>
                  <td className="px-4 py-2.5">{humanize(a.model)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.quantity)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.assigned)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.submitted)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.approved)}</td>
                  <td className="px-4 py-2.5">{a.dailyLimit ?? '—'}</td>
                  <td className="px-4 py-2.5">{fmtDate(a.dueOn)}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={a.status} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {canManage && a.userId && a.status === 'active' && <Button size="sm" variant="secondary" onClick={() => setAssign({ userId: a.userId, count: Math.max(1, Math.min(data.unassignedReady, a.quantity - a.assigned)) })}><UserPlus />Assign leads</Button>}
                    {canManage && <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: a.id, status: a.status === 'active' ? 'paused' : 'active' })}>{a.status === 'active' ? 'Pause' : 'Resume'}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {data.exceptions.length > 0 && (
        <Card>
          <CardHeader title="Allocation exceptions" description="Requests to allocate beyond the target. The requester cannot approve their own." />
          <table className="w-full text-[13px]">
            <tbody>
              {data.exceptions.map((e: any) => (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 font-medium tabular-nums">+{e.extraQuantity}</td>
                  <td className="px-4 py-2.5">{e.reason}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">by {e.requestedBy}{e.decidedBy ? ` · decided by ${e.decidedBy}` : ''}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={e.status} /></td>
                  <td className="px-4 py-2.5 text-right">{e.status === 'pending' && can('allocation.exception.approve') && (<><Button size="sm" variant="success" onClick={() => decide.mutate({ id: e.id, approve: true })}>Approve</Button> <Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: e.id, approve: false })}>Reject</Button></>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Dialog open={plan} onOpenChange={setPlan}>
        <DialogContent title="Allocate work" description={`${fmtNumber(data.available)} of ${fmtNumber(data.target + data.extra)} still available`} className="max-w-3xl" footer={<><Button variant="secondary" onClick={() => setPlan(false)}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!preview?.ok || !preview?.limit?.ok}>Save allocation</Button></>}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Allocation model"><Select value={model} onChange={(e) => setModel(e.target.value)}>{ALLOCATION_MODELS.map((m) => <option key={m} value={m}>{humanize(m)}</option>)}</Select></Field>
              <Field label="Total to allocate"><Input type="number" min={1} value={total} onChange={(e) => setTotal(Number(e.target.value))} /></Field>
              <Field label="Due date"><Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
            </div>
            <p className="text-xs text-slate-500">{MODEL_HELP[model]}</p>
            <div className="space-y-2">
              {lines.map((l, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Select value={l.kind} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, kind: e.target.value as 'user' | 'team', id: '' } : x)))} className="w-28" aria-label="Person or team"><option value="user">Person</option><option value="team">Team</option></Select>
                  <Select value={l.id} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))} className="min-w-[200px] flex-1" aria-label="Assignee">
                    <option value="">Choose…</option>
                    {(l.kind === 'user' ? people : teams)?.map((u: any) => <option key={u.id} value={u.id}>{u.fullName ?? u.name}</option>)}
                  </Select>
                  {model === 'percentage' && <Input type="number" className="w-24" placeholder="%" value={l.percentage ?? ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, percentage: Number(e.target.value) } : x)))} aria-label="Percentage" />}
                  {['quantity', 'manual', 'rule'].includes(model) && <Input type="number" className="w-24" placeholder="Qty" value={l.quantity ?? ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: Number(e.target.value) } : x)))} aria-label="Quantity" />}
                  <Input type="number" className="w-28" placeholder="Daily limit" value={l.dailyLimit ?? ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, dailyLimit: Number(e.target.value) || undefined } : x)))} aria-label="Daily limit" />
                  <span className="w-16 text-right text-sm font-semibold tabular-nums">{preview?.quantities?.[i]?.quantity ?? '—'}</span>
                  <Button size="icon" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label="Remove line"><Trash2 /></Button>
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setLines([...lines, { kind: 'user', id: '' }])}><Plus />Add line</Button>
            </div>
            {preview && !preview.ok && <Notice tone="red">{preview.error}</Notice>}
            {preview?.limit && !preview.limit.ok && <Notice tone="red">This is {preview.limit.excess} over the target. Only {preview.limit.available} can be allocated without a Management-approved exception.</Notice>}
            {preview?.ok && preview.limit.ok && <Notice tone="green">Plan adds up: {fmtNumber(total)} allocated, {fmtNumber(preview.limit.available - total)} left afterwards.</Notice>}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={exOpen} onOpenChange={setExOpen}>
        <DialogContent title="Request allocation exception" description="Management approves or rejects; you cannot approve your own request." footer={<><Button variant="secondary" onClick={() => setExOpen(false)}>Cancel</Button><Button onClick={() => requestEx.mutate()} loading={requestEx.isPending} disabled={ex.reason.length < 5}>Send request</Button></>}>
          <div className="space-y-4">
            <Field label="Extra quantity"><Input type="number" min={1} value={ex.extraQuantity} onChange={(e) => setEx({ ...ex, extraQuantity: Number(e.target.value) })} /></Field>
            <Field label="Reason" required><Textarea value={ex.reason} onChange={(e) => setEx({ ...ex, reason: e.target.value })} placeholder="e.g. Buffer for expected client rejections" /></Field>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!assign} onOpenChange={(v) => !v && setAssign(null)}>
        <DialogContent title="Assign verified leads" description={`${fmtNumber(data.unassignedReady)} verified leads are waiting.`} footer={<><Button variant="secondary" onClick={() => setAssign(null)}>Cancel</Button><Button onClick={() => doAssign.mutate()} loading={doAssign.isPending}>Assign</Button></>}>
          {assign && <Field label={`Leads to assign to ${people?.find((p) => p.id === assign.userId)?.fullName ?? ''}`} hint="Capped at the person's remaining allocation"><Input type="number" min={1} value={assign.count} onChange={(e) => setAssign({ ...assign, count: Number(e.target.value) })} /></Field>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
