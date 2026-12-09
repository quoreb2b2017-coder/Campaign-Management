'use client';

import { DISPOSITION_LABELS, Disposition, QA_CHECKLIST } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { SubmissionView } from '@/components/review/queue';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

type Result = 'pass' | 'fail' | 'na';

export default function QaReviewPage() {
  const { leadId } = useParams<{ leadId: string }>();
  const router = useRouter();
  const me = useMe();
  const qc = useQueryClient();
  const { data: l } = useQuery({ queryKey: ['lead', leadId], queryFn: () => api.get(`/leads/${leadId}`) });
  const [items, setItems] = useState<Record<string, { result: Result; comment?: string }>>({});
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: (decision: string) => api.post(`/leads/${leadId}/qa`, { decision, comment: comment || null, checklist: Object.entries(items).map(([key, v]) => ({ key, result: v.result, comment: v.comment || null })) }),
    onSuccess: async (_, d) => {
      toast.success(`Lead ${d === 'rework' ? 'sent back for rework' : d}`);
      qc.invalidateQueries({ queryKey: ['review-queue'] });
      const q = await qc.fetchQuery({ queryKey: ['review-queue', '/qa/queue', ''], queryFn: () => api.get('/qa/queue') });
      const next = q.find((x: any) => x.id !== leadId);
      router.push(next ? `/qa/${next.id}` : '/qa');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!l) return <Skeleton className="h-[600px]" />;
  const failed = Object.values(items).some((i) => i.result === 'fail');
  const own = l.submittedBy === me.id;
  const setAll = (r: Result) => setItems(Object.fromEntries(QA_CHECKLIST.map((c) => [c.key, { result: r }])));

  return (
    <>
      <PageHeader crumbs={[{ label: 'QA queue', href: '/qa' }, { label: l.code }]} title={`QA review · ${[l.record.first_name, l.record.last_name].join(' ')}`} description={`${l.campaign.code} · ${l.campaign.name} · submission v${l.currentVersionNo}`} actions={<Button variant="ghost" asChild><Link href="/qa"><ArrowLeft />Back to queue</Link></Button>} />
      {l.stage !== 'qa' && <Notice tone="blue" className="mb-4">This lead is no longer in QA.</Notice>}
      {own && <Notice tone="red" className="mb-4">You submitted this lead, so you cannot review it.</Notice>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card>
          <CardHeader title="Submission (read-only)" description={l.versions[0] ? `v${l.versions[0].versionNo} by ${l.versions[0].createdBy} · ${fmtDateTime(l.versions[0].createdAt)}` : undefined} />
          <CardBody><SubmissionView l={l} /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Evidence" />
          <CardBody className="space-y-3 text-sm">
            {l.calls.map((c: any) => (
              <div key={c.id} className="rounded-md border border-slate-100 p-2.5">
                <p className="font-medium">{DISPOSITION_LABELS[c.disposition as Disposition]} <span className="text-xs font-normal text-slate-500">· {fmtDateTime(c.createdAt)} · {c.agent}{c.durationSeconds ? ` · ${Math.round(c.durationSeconds / 60)} min` : ''}</span></p>
                {c.recordingRef ? <p className="mt-1 font-mono text-xs text-slate-600">Recording: {c.recordingRef}</p> : <p className="mt-1 text-xs text-slate-400">No recording reference</p>}
                {c.notes && <p className="mt-1 text-xs text-slate-600">{c.notes}</p>}
              </div>
            ))}
            {!l.calls.length && <p className="text-slate-500">No calls on this lead (form or email submission).</p>}
            {l.qaReviews.length > 0 && <div className="border-t border-slate-100 pt-2"><p className="text-xs font-semibold text-slate-500">Earlier reviews</p>{l.qaReviews.map((q: any) => <p key={q.id} className="text-xs">{q.reviewer}: {q.decision} on v{q.leadVersionNo}{q.comment ? ` — ${q.comment}` : ''}</p>)}</div>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Checklist" actions={<><Button size="sm" variant="ghost" onClick={() => setAll('pass')}>All pass</Button><Button size="sm" variant="ghost" onClick={() => setItems({})}>Clear</Button></>} />
          <CardBody className="space-y-1.5">
            {QA_CHECKLIST.map((c) => {
              const v = items[c.key];
              return (
                <div key={c.key} className="rounded-md px-1 py-1 hover:bg-slate-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-slate-700">{c.label}</span>
                    <div className="flex gap-1">
                      {(['pass', 'fail', 'na'] as Result[]).map((r) => (
                        <button key={r} onClick={() => setItems({ ...items, [c.key]: { ...v, result: r } })} className={cn('rounded px-2 py-0.5 text-xs font-medium ring-1 ring-inset', v?.result === r ? (r === 'pass' ? 'bg-emerald-600 text-white ring-emerald-600' : r === 'fail' ? 'bg-red-600 text-white ring-red-600' : 'bg-slate-600 text-white ring-slate-600') : 'text-slate-500 ring-slate-200 hover:bg-white')}>{r === 'na' ? 'N/A' : r === 'pass' ? 'Pass' : 'Fail'}</button>
                      ))}
                    </div>
                  </div>
                  {v?.result === 'fail' && <Input className="mt-1 h-8 text-xs" placeholder="What is wrong?" value={v.comment ?? ''} onChange={(e) => setItems({ ...items, [c.key]: { ...v, comment: e.target.value } })} />}
                </div>
              );
            })}
            <Field label="Reviewer comment" className="pt-2"><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <Button variant="success" disabled={failed || own || l.stage !== 'qa'} loading={decide.isPending && decide.variables === 'approved'} onClick={() => decide.mutate('approved')}>Approve</Button>
              <Button variant="secondary" disabled={own || l.stage !== 'qa'} loading={decide.isPending && decide.variables === 'rework'} onClick={() => decide.mutate('rework')}>Rework required</Button>
              <Button variant="danger" disabled={own || l.stage !== 'qa'} loading={decide.isPending && decide.variables === 'rejected'} onClick={() => decide.mutate('rejected')}>Reject</Button>
              <Button variant="ghost" disabled={own || l.stage !== 'qa'} onClick={() => decide.mutate('escalated')}>Escalate</Button>
            </div>
            {failed && <p className="text-xs text-red-600">Failed items block approval.</p>}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
