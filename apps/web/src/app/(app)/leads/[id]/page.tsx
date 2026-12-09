'use client';

import { CLOSE_REASONS, DISPOSITION_LABELS, Disposition, QA_CHECKLIST, SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Phone } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { PageHeader } from '@/components/page';
import { LeadStageBadge, StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { DefinitionList, ErrorState, Notice, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime, humanize } from '@/lib/format';

const LABEL = Object.fromEntries(SYSTEM_FIELDS.map((f) => [f.key, f.label]));

/** The "lead passport": one page tracing a lead from source to client decision. */
export default function LeadPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const { data: l, error, refetch } = useQuery({ queryKey: ['lead', id], queryFn: () => api.get(`/leads/${id}`) });
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('other');
  const close = useMutation({
    mutationFn: (note?: string) => api.post(`/leads/${id}/transition`, { to: 'closed', reason, note }),
    onSuccess: () => { toast.success('Lead closed'); setClosing(false); qc.invalidateQueries({ queryKey: ['lead', id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  if (!l) return <Skeleton className="h-96" />;
  const r = l.record;
  const v1 = l.versions.at(-1);
  const latest = l.versions[0];
  const changed = v1 && latest && v1.versionNo !== latest.versionNo ? Object.keys(latest.data).filter((k) => JSON.stringify(latest.data[k]) !== JSON.stringify(v1.data[k]) && k !== 'submitted_at') : [];

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Leads', href: '/leads' }, { label: l.code }]}
        title={[r.first_name, r.last_name].filter(Boolean).join(' ') || l.code}
        meta={<><span className="font-mono text-xs text-slate-500">{l.code}</span><LeadStageBadge stage={l.stage} status={l.stageStatus} />{l.closeReason && <Badge tone="red">{humanize(l.closeReason)}</Badge>}<span>{r.job_title} · {r.company_name}</span><span>·</span><Link className="hover:text-brand-700" href={`/campaigns/${l.campaign.id}`}>{l.campaign.code}</Link></>}
        actions={
          <>
            {l.assignedUserId === me.id && ['assigned', 'engaged'].includes(l.stage) && <Button asChild><Link href={`/telemarketing/${l.id}`}><Phone />Work this lead</Link></Button>}
            {can('qa.review') && l.stage === 'qa' && <Button asChild><Link href={`/qa/${l.id}`}>Review in QA</Link></Button>}
            {can('validation.review') && l.stage === 'validation' && <Button asChild><Link href={`/validation/${l.id}`}>Validate</Link></Button>}
            {(can('leads.import') || can('allocation.manage')) && !['closed', 'client_review'].includes(l.stage) && <Button variant="secondary" onClick={() => setClosing(true)}><Ban />Close lead</Button>}
          </>
        }
      />
      {l.contactIsDnc && <Notice tone="red" className="mb-4">This contact asked not to be contacted. They will never be called or delivered again.</Notice>}
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader title="Contact & company" description={l.currentVersionNo ? `Showing live data. Submission v${l.currentVersionNo} is frozen below.` : 'Not yet submitted'} />
            <CardBody>
              <DefinitionList cols={3} items={['first_name', 'last_name', 'business_email', 'direct_phone', 'mobile_phone', 'job_title', 'job_function', 'seniority', 'company_name', 'company_website', 'industry', 'employee_size', 'city', 'state', 'country', 'linkedin_url'].map((k) => [LABEL[k], r[k] ?? '—'])} />
            </CardBody>
          </Card>
          <Tabs defaultValue="history">
            <TabsList className="mb-3">
              <TabsTrigger value="history" count={l.events.length}>Lifecycle</TabsTrigger>
              <TabsTrigger value="calls" count={l.calls.length}>Calls</TabsTrigger>
              <TabsTrigger value="versions" count={l.versions.length}>Submissions</TabsTrigger>
              <TabsTrigger value="qa" count={l.qaReviews.length + l.validations.length}>QA & validation</TabsTrigger>
            </TabsList>
            <TabsContent value="history">
              <Card>
                <ol className="divide-y divide-slate-100">
                  {l.events.map((e: any) => (
                    <li key={e.id} className="flex gap-4 px-4 py-2.5 text-sm">
                      <span className="w-32 shrink-0 text-xs text-slate-500">{fmtDateTime(e.occurredAt)}</span>
                      <div>
                        <p><span className="font-medium">{e.actor ?? 'System'}</span> · {humanize(e.type)}{e.toStage && <> → <LeadStageBadge stage={e.toStage} status={e.toStatus} /></>}</p>
                        {e.payload?.disposition && <p className="text-xs text-slate-500">Disposition: {DISPOSITION_LABELS[e.payload.disposition as Disposition]}</p>}
                        {e.payload?.reasons?.length > 0 && <p className="text-xs text-red-600">{e.payload.reasons.join('; ')}</p>}
                        {e.payload?.comment && <p className="text-xs text-slate-500">{e.payload.comment}</p>}
                        {e.payload?.batch && <p className="text-xs text-slate-500">Batch {e.payload.batch}</p>}
                        {e.payload?.reasonCode && <p className="text-xs text-red-600">Reason: {humanize(e.payload.reasonCode)}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>
            </TabsContent>
            <TabsContent value="calls">
              <Card>
                {!l.calls.length ? <p className="p-4 text-sm text-slate-500">No calls logged.</p> : (
                  <table className="w-full text-[13px]">
                    <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['When', 'Agent', 'Disposition', 'Duration', 'Recording', 'Notes'].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                    <tbody>{l.calls.map((c: any) => <tr key={c.id} className="border-t border-slate-100"><td className="px-4 py-2">{fmtDateTime(c.createdAt)}</td><td className="px-4 py-2">{c.agent}</td><td className="px-4 py-2">{DISPOSITION_LABELS[c.disposition as Disposition]}</td><td className="px-4 py-2">{c.durationSeconds ? `${Math.round(c.durationSeconds / 60)}m ${c.durationSeconds % 60}s` : '—'}</td><td className="px-4 py-2 font-mono text-xs">{c.recordingRef ?? '—'}</td><td className="px-4 py-2">{c.notes}</td></tr>)}</tbody>
                  </table>
                )}
              </Card>
            </TabsContent>
            <TabsContent value="versions">
              <Card>
                <CardBody className="space-y-4">
                  {!l.versions.length && <p className="text-sm text-slate-500">Nothing submitted yet.</p>}
                  {changed.length > 0 && <Notice tone="blue">Changed since version 1: {changed.map((k) => LABEL[k] ?? k).join(', ')}</Notice>}
                  {l.versions.map((v: any) => (
                    <div key={v.versionNo} className="rounded-md border border-slate-100 p-3">
                      <p className="mb-2 text-sm font-medium">Version {v.versionNo} · {v.reason} <span className="font-normal text-slate-500">· {v.createdBy} · {fmtDateTime(v.createdAt)}</span></p>
                      <DefinitionList cols={4} items={Object.entries(v.data).filter(([k, val]) => val && !['campaign_name', 'submitted_at'].includes(k)).slice(0, 24).map(([k, val]) => [LABEL[k] ?? k, String(val)])} />
                      {Object.keys(v.answers ?? {}).length > 0 && (
                        <div className="mt-3 border-t border-slate-100 pt-2 text-xs">
                          {Object.entries(v.answers).map(([qid, a]) => <p key={qid}><span className="text-slate-500">{l.questions.find((q: any) => q.id === qid)?.text ?? 'Question'}:</span> {Array.isArray(a) ? a.join(', ') : String(a)}</p>)}
                        </div>
                      )}
                    </div>
                  ))}
                </CardBody>
              </Card>
            </TabsContent>
            <TabsContent value="qa">
              <Card>
                <CardBody className="space-y-3">
                  {!l.qaReviews.length && !l.validations.length && <p className="text-sm text-slate-500">No reviews yet.</p>}
                  {l.qaReviews.map((q: any) => (
                    <div key={q.id} className="rounded-md border border-slate-100 p-3 text-sm">
                      <p className="font-medium">QA: <StatusBadge value={q.decision} /> <span className="font-normal text-slate-500">· {q.reviewer} · v{q.leadVersionNo} · {fmtDateTime(q.createdAt)}</span></p>
                      {q.comment && <p className="mt-1 text-slate-600">{q.comment}</p>}
                      <div className="mt-2 flex flex-wrap gap-1">{q.checklist.map((c: any) => <Badge key={c.key} tone={c.result === 'pass' ? 'green' : c.result === 'fail' ? 'red' : 'gray'}>{QA_CHECKLIST.find((x) => x.key === c.key)?.label}{c.comment ? `: ${c.comment}` : ''}</Badge>)}</div>
                    </div>
                  ))}
                  {l.validations.map((v: any) => (
                    <div key={v.id} className="rounded-md border border-slate-100 p-3 text-sm">
                      <p className="font-medium">Final validation: <StatusBadge value={v.decision} /> <span className="font-normal text-slate-500">· {v.validator} · {fmtDateTime(v.createdAt)}</span></p>
                      {v.comment && <p className="mt-1 text-slate-600">{v.comment}</p>}
                    </div>
                  ))}
                </CardBody>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Lead summary" />
            <CardBody>
              <DefinitionList cols={2} items={[
                ['Campaign', <Link key="c" href={`/campaigns/${l.campaign.id}`} className="text-brand-700 hover:underline">{l.campaign.name}</Link>],
                ['Source', humanize(l.source)], ['Assignee', l.assignee], ['Attempts', l.attempts], ['Last disposition', l.lastDisposition ? DISPOSITION_LABELS[l.lastDisposition as Disposition] : '—'],
                ['Next follow-up', fmtDateTime(l.nextFollowUpAt)], ['Qualification score', l.qualificationScore ?? '—'], ['Spec version', l.spec ? `v${l.spec.versionNo}` : '—'],
                ['Delivered', fmtDateTime(l.deliveredAt)], ['Client decision', l.clientDecision ? humanize(l.clientDecision) : '—'], ['Rejection reason', l.clientReasonCode ? humanize(l.clientReasonCode) : '—'], ['Created', fmtDateTime(l.createdAt)],
              ]} />
            </CardBody>
          </Card>
        </div>
      </div>
      <ConfirmDialog open={closing} onOpenChange={setClosing} title="Close this lead" description="Closed leads keep their full history and can never be delivered." confirmLabel="Close lead" danger reason="optional" loading={close.isPending} onConfirm={(note) => close.mutate(note)}>
        <Field label="Close reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>{CLOSE_REASONS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
        </Field>
      </ConfirmDialog>
    </>
  );
}
