'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, Flag, HelpCircle, PencilLine, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { DI, EmailStatusBadge, fieldLabel, FIELD_LABELS, GradeBadge, PhoneStatusBadge, personName, ProjectScoped, RecordSheet, RecordStateBadge, ScreeningBadge } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

type Decision = 'approve' | 'reject' | 'request-correction' | 'escalate' | 'unresolved';

export default function QcPage() {
  return (
    <>
      <PageHeader title="QC review" description="Exceptions come first. Approval re-screens every record; blocked and duplicate records cannot be approved by anyone." />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const can = useCan();
  const url = useUrlState();
  const view = url.get('view', 'exceptions');
  const page = Number(url.get('page', '1'));
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<any[]>([]);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [ackCount, setAckCount] = useState<number | null>(null);
  const [corrIds, setCorrIds] = useState<{ approve: string[]; reject: string[] }>({ approve: [], reject: [] });
  const [correct, setCorrect] = useState<any | null>(null);
  const [corr, setCorr] = useState({ field: 'job_title', value: '', reason: '' });
  const { data, isLoading, refetch } = useQuery({ queryKey: ['dice-qc', projectId, view, page], queryFn: () => api.get(`${DI}/qc/queue${qs({ projectId, view, page, pageSize: 100 })}`) });
  const single = selected.length === 1 ? selected[0] : null;
  const { data: singleDetail } = useQuery({ queryKey: ['dice-record', single?.id], queryFn: () => api.get(`${DI}/records/${single.id}`), enabled: !!single && decision === 'approve' });
  const proposed = (singleDetail?.corrections ?? []).filter((c: any) => c.status === 'proposed');
  const exceptionsSelected = selected.filter((r) => r.exceptions.length && r.state !== 'BLOCKED' && !['duplicate', 'merged'].includes(r.dupStatus)).length;
  const close = () => { setDecision(null); setComment(''); setReason(''); setAck(false); setAckCount(null); setCorrIds({ approve: [], reject: [] }); };
  const decide = useMutation({
    mutationFn: () => api.post(`${DI}/qc/${decision}`, {
      projectId, recordIds: selected.map((s) => s.id), comment: comment || undefined, reason: reason || undefined,
      ...(decision === 'approve' && selected.length > 1 ? { acknowledgedExceptions: ackCount ?? exceptionsSelected } : {}),
      ...(decision === 'approve' && corrIds.approve.length ? { approveCorrectionIds: corrIds.approve } : {}),
      ...(decision === 'approve' && corrIds.reject.length ? { rejectCorrectionIds: corrIds.reject } : {}),
    }),
    onSuccess: (r) => { toast.success(`${r.decided} record(s) ${decision === 'approve' ? `approved (${r.exportReady} campaign-ready)` : 'updated'}${r.refused ? `; ${r.refused} refused (compliance or duplicate)` : ''}`); close(); setSelected([]); refetch(); },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'ACKNOWLEDGE_EXCEPTIONS') {
        const d = e.details as { exceptions: number; blocked: number };
        setAckCount(d.exceptions);
        setAck(false);
        toast.error(`After re-screening, ${d.exceptions} record(s) have exceptions and ${d.blocked} cannot be approved. Review and confirm again.`);
      } else toast.error(errorMessage(e));
    },
  });
  const propose = useMutation({ mutationFn: () => api.post(`${DI}/corrections`, { recordId: correct.id, ...corr }), onSuccess: () => { toast.success('Correction proposed; it applies when a QC approver accepts it'); setCorrect(null); setCorr({ field: 'job_title', value: '', reason: '' }); refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  const c = data?.counts;
  const approver = can('data_intelligence.qc.approve');
  const needAck = decision === 'approve' && selected.length > 1 && (ackCount ?? exceptionsSelected) > 0;
  return (
    <>
      <Tabs value={view} onValueChange={(v) => url.set({ view: v, page: null })}>
        <TabsList className="mb-3">
          <TabsTrigger value="exceptions" count={c?.exceptions}>Exceptions</TabsTrigger>
          <TabsTrigger value="clean" count={c?.clean}>Clean</TabsTrigger>
          <TabsTrigger value="all" count={c ? c.needsQc + c.blocked : undefined}>All to review</TabsTrigger>
          <TabsTrigger value="blocked" count={c?.blocked}>Blocked</TabsTrigger>
          <TabsTrigger value="correction_requested" count={c?.correctionRequested}>Correction requested</TabsTrigger>
          <TabsTrigger value="escalated" count={c?.escalated}>Escalated</TabsTrigger>
        </TabsList>
      </Tabs>
      {c?.proposedCorrections > 0 && <Notice tone="blue" className="mb-3">{c.proposedCorrections} proposed field corrections are waiting. Select a single record and choose Approve to accept or reject its corrections.</Notice>}
      <DataTable
        storageKey="dice-qc"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={100}
        onPageChange={(p) => url.set({ page: p })}
        selectable
        onSelectionChange={setSelected}
        getRowId={(r: any) => r.id}
        onRowClick={(r: any) => setOpen(r.id)}
        emptyTitle="Nothing to review here"
        toolbar={selected.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-600">{selected.length} selected</span>
            {approver && <Button size="sm" onClick={() => setDecision('approve')}><Check />Approve</Button>}
            {approver && <Button size="sm" variant="secondary" onClick={() => setDecision('reject')}><X />Reject</Button>}
            <Button size="sm" variant="secondary" onClick={() => setDecision('request-correction')}><PencilLine />Request correction</Button>
            <Button size="sm" variant="ghost" onClick={() => setDecision('escalate')}><Flag />Escalate</Button>
            <Button size="sm" variant="ghost" onClick={() => setDecision('unresolved')}><HelpCircle />Unresolved</Button>
          </div>
        )}
        columns={[
          { header: 'Row', accessorKey: 'rowNo' },
          { header: 'Contact', id: 'name', cell: ({ row }) => <div><p className="font-medium">{personName(row.original.current)}</p><p className="text-xs text-slate-500">{row.original.current?.job_title ?? ''}</p></div> },
          { header: 'Company', id: 'co', cell: ({ row }) => row.original.current?.company_name ?? '—' },
          { header: 'Score', id: 'score', cell: ({ row }) => <GradeBadge grade={row.original.grade} score={row.original.qualityScore} /> },
          { header: 'Email', id: 'email', cell: ({ row }) => <EmailStatusBadge value={row.original.emailStatus} /> },
          { header: 'Phone', id: 'phone', cell: ({ row }) => <PhoneStatusBadge value={row.original.phoneStatus} /> },
          { header: 'Compliance', id: 'scr', cell: ({ row }) => <ScreeningBadge value={row.original.screeningStatus} /> },
          { header: 'Exceptions', id: 'exc', cell: ({ row }) => row.original.exceptions.length ? <div className="flex max-w-sm flex-wrap gap-1">{row.original.exceptions.map((x: string) => <Badge key={x} tone="amber">{x}</Badge>)}</div> : <span className="text-xs text-emerald-700">none</span> },
          { header: 'State', id: 'state', cell: ({ row }) => <div className="space-y-1"><RecordStateBadge value={row.original.state} />{row.original.qcStatus !== 'pending' && <p className="text-xs text-slate-500">{humanize(row.original.qcStatus)}</p>}</div> },
          { header: '', id: 'fix', cell: ({ row }) => (can('data_intelligence.qc.review') || can('data_intelligence.cleanse.run')) && row.original.state !== 'BLOCKED' && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setCorrect(row.original); }}><PencilLine />Correct</Button> },
        ]}
      />
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
      <Dialog open={!!decision} onOpenChange={(v) => !v && close()}>
        <DialogContent
          title={decision === 'approve' ? `Approve ${selected.length} record(s)` : decision === 'reject' ? `Reject ${selected.length} record(s)` : `${humanize(decision ?? '')} — ${selected.length} record(s)`}
          description={decision === 'approve' ? 'Records are screened again first. Approved records that meet every readiness rule become campaign-ready.' : 'Saved to the QC history; decisions cannot be edited afterwards.'}
          footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button variant={decision === 'reject' ? 'danger' : 'primary'} loading={decide.isPending} disabled={(decision === 'reject' && !reason.trim()) || (needAck && !ack)} onClick={() => decide.mutate()}>Confirm</Button></>}
        >
          <div className="space-y-4">
            {needAck && (
              <Notice tone="amber"><div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div><p>{ackCount ?? exceptionsSelected} of the selected records have exceptions (low score, open errors, possible duplicates, unreviewed enrichment).</p><Checkbox className="mt-2" checked={ack} onChange={(e) => setAck(e.target.checked)} label={`I have reviewed these ${ackCount ?? exceptionsSelected} exceptions`} /></div></div></Notice>
            )}
            {decision === 'approve' && proposed.length > 0 && (
              <div className="rounded-md border border-slate-200 p-3">
                <p className="mb-2 text-sm font-medium">Proposed corrections</p>
                {proposed.map((p: any) => (
                  <div key={p.id} className="flex items-center gap-3 py-1 text-sm">
                    <span className="w-28 text-slate-600">{fieldLabel(p.field)}</span>
                    <span className="flex-1 font-mono text-xs">{p.oldValue ?? '∅'} → {p.newValue}</span>
                    <Select aria-label="Decision" className="w-32" value={corrIds.approve.includes(p.id) ? 'a' : corrIds.reject.includes(p.id) ? 'r' : ''} onChange={(e) => setCorrIds({ approve: e.target.value === 'a' ? [...corrIds.approve.filter((x) => x !== p.id), p.id] : corrIds.approve.filter((x) => x !== p.id), reject: e.target.value === 'r' ? [...corrIds.reject.filter((x) => x !== p.id), p.id] : corrIds.reject.filter((x) => x !== p.id) })}><option value="">Leave</option><option value="a">Accept</option><option value="r">Reject</option></Select>
                  </div>
                ))}
              </div>
            )}
            {decision === 'reject' && <Field label="Reason" required><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong person, outside target, unverifiable" /></Field>}
            <Field label="Comment"><Textarea value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!correct} onOpenChange={(v) => !v && setCorrect(null)}>
        <DialogContent title={`Correct ${personName(correct?.current)}`} description="Proposes a new value. The supplied value is kept; the change applies when a QC approver accepts it." footer={<><Button variant="secondary" onClick={() => setCorrect(null)}>Cancel</Button><Button onClick={() => propose.mutate()} loading={propose.isPending} disabled={!corr.value.trim()}>Propose</Button></>}>
          <div className="space-y-4">
            <Field label="Field"><Select value={corr.field} onChange={(e) => setCorr({ ...corr, field: e.target.value })}>{Object.keys(FIELD_LABELS).map((f) => <option key={f} value={f}>{fieldLabel(f)}</option>)}</Select></Field>
            <p className="text-sm text-slate-600">Current: <span className="font-mono text-xs">{correct?.current?.[corr.field] ?? '∅'}</span></p>
            <Field label="New value" required><Input value={corr.value} onChange={(e) => setCorr({ ...corr, value: e.target.value })} /></Field>
            <Field label="Evidence or reason"><Input value={corr.reason} onChange={(e) => setCorr({ ...corr, reason: e.target.value })} placeholder="e.g. confirmed on company website" /></Field>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
