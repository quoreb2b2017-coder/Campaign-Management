'use client';

import { DISPOSITION_LABELS, DISPOSITIONS, Disposition } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, ExternalLink, Phone } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { QuestionInput } from '@/components/campaign/content';
import { LeadStageBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { DefinitionList, Notice, Skeleton } from '@/components/ui/misc';
import { api, ApiError, errorMessage } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

const KEYED: Disposition[] = ['no_answer', 'busy', 'voicemail', 'callback', 'interested', 'not_interested', 'qualified', 'disqualified', 'invalid_number'];
const TONE: Partial<Record<Disposition, string>> = { qualified: 'bg-emerald-600 text-white hover:bg-emerald-700', interested: 'bg-sky-600 text-white hover:bg-sky-700', callback: 'bg-amber-500 text-white hover:bg-amber-600', do_not_contact: 'bg-red-600 text-white hover:bg-red-700', disqualified: 'bg-slate-700 text-white hover:bg-slate-800', not_interested: 'bg-slate-700 text-white hover:bg-slate-800' };

/** Three panes: contact and history, script and questionnaire, and a disposition bar with keys 1–9. */
export default function CallWorkspace() {
  const { leadId } = useParams<{ leadId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: l } = useQuery({ queryKey: ['lead', leadId], queryFn: () => api.get(`/leads/${leadId}`) });
  const workableStage = !!l && ['assigned', 'engaged'].includes(l.stage);
  const { data: gate } = useQuery({ queryKey: ['call-check', leadId], queryFn: () => api.post(`/leads/${leadId}/call-check`), enabled: workableStage, staleTime: 60_000, retry: false });
  const { data: docs } = useQuery({ queryKey: ['documents', l?.campaign.id, 'call_script'], queryFn: () => api.get(`/documents?campaignId=${l.campaign.id}`), enabled: !!l });
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [notes, setNotes] = useState('');
  const [startedAt] = useState(() => Date.now());
  const [followUpAt, setFollowUpAt] = useState('');
  const [recordingRef, setRecordingRef] = useState('');
  const [phone, setPhone] = useState('');
  const [title, setTitle] = useState('');
  const [needsAck, setNeedsAck] = useState(false);
  useEffect(() => { if (l) { setPhone(l.record.direct_phone ?? ''); setTitle(l.record.job_title ?? ''); } }, [l]);

  const ack = useMutation({ mutationFn: () => api.post(`/campaigns/${l.campaign.id}/spec/acknowledge`), onSuccess: () => { setNeedsAck(false); toast.success('Specification acknowledged'); }, onError: (e) => toast.error(errorMessage(e)) });
  const log = useMutation({
    mutationFn: (disposition: Disposition) => {
      const corrections: Record<string, string> = {};
      if (phone && phone !== l.record.direct_phone) corrections.direct_phone = phone;
      if (title && title !== l.record.job_title) corrections.job_title = title;
      return api.post(`/leads/${leadId}/calls`, {
        disposition, notes: notes || null, durationSeconds: Math.round((Date.now() - startedAt) / 1000), recordingRef: recordingRef || null,
        followUpAt: disposition === 'callback' && followUpAt ? new Date(followUpAt).toISOString() : null, answers, corrections,
      });
    },
    onSuccess: async (r, d) => {
      toast.success(`${DISPOSITION_LABELS[d]} saved${r.stage === 'qa' ? ' · sent to QA' : r.stage === 'closed' ? ' · lead closed' : ''}`);
      qc.invalidateQueries({ queryKey: ['queue'] });
      qc.invalidateQueries({ queryKey: ['calling-stats'] });
      const queue = await qc.fetchQuery({ queryKey: ['queue', ''], queryFn: () => api.get('/calling/queue') });
      const next = queue.find((x: any) => x.id !== leadId && x.insideCallingWindow) ?? queue.find((x: any) => x.id !== leadId);
      router.push(next ? `/telemarketing/${next.id}` : '/telemarketing');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'SPEC_ACK_REQUIRED') setNeedsAck(true);
      toast.error(errorMessage(e));
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || log.isPending) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) {
        const d = KEYED[n - 1];
        if (d === 'callback' && !followUpAt) { toast.info('Set a follow-up time first'); return; }
        log.mutate(d);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [log, followUpAt]);

  if (!l) return <Skeleton className="h-[600px]" />;
  const r = l.record;
  const workable = ['assigned', 'engaged'].includes(l.stage);
  const q = l.spec?.qualification ?? {};
  const scripts = (docs ?? []).filter((d: any) => ['call_script', 'survey_script', 'quality_guidelines', 'campaign_brief'].includes(d.category));

  return (
    <div className="pb-28">
      <div className="mb-4 flex items-center gap-3">
        <Button variant="ghost" size="sm" asChild><Link href="/telemarketing"><ArrowLeft />Queue</Link></Button>
        <span className="font-mono text-xs text-slate-500">{l.code}</span>
        <LeadStageBadge stage={l.stage} status={l.stageStatus} />
        <span className="text-sm text-slate-600">{l.campaign.code} · {l.campaign.name}</span>
      </div>
      {needsAck && <Notice tone="amber" className="mb-4 flex items-center justify-between">Acknowledge the current campaign specification before calling.<Button size="sm" onClick={() => ack.mutate()} loading={ack.isPending}>I have read it</Button></Notice>}
      {l.stageStatus === 'rework' && <Notice tone="amber" className="mb-4">QA sent this lead back: {l.qaReviews[0]?.comment ?? 'see failed items'} {l.qaReviews[0]?.checklist?.filter((c: any) => c.result === 'fail').map((c: any) => humanize(c.key)).join(', ')}</Notice>}
      {l.contactIsDnc && <Notice tone="red" className="mb-4">Do not contact.</Notice>}
      {gate && !gate.allowed && <Notice tone="red" className="mb-4">{gate.message}</Notice>}
      {!workable && <Notice tone="blue" className="mb-4">This lead is at {humanize(l.stage)} and cannot take calls.</Notice>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="space-y-4">
          <Card>
            <CardBody>
              <p className="text-xl font-semibold">{[r.first_name, r.last_name].join(' ')}</p>
              <p className="text-sm text-slate-600">{r.job_title} · {r.company_name}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {gate?.allowed && r.direct_phone && <Button asChild><a href={`tel:${r.direct_phone}`}><Phone />{r.direct_phone}</a></Button>}
                {gate?.allowed && r.company_phone && <Button variant="secondary" asChild><a href={`tel:${r.company_phone}`}>Company {r.company_phone}</a></Button>}
                {workableStage && !gate && <span className="text-sm text-slate-500">Checking do-not-call lists…</span>}
                {r.business_email && <Button variant="ghost" onClick={() => { navigator.clipboard?.writeText(r.business_email); toast.success('Email copied'); }}><Copy />{r.business_email}</Button>}
              </div>
              <div className="mt-4"><DefinitionList cols={3} items={[['Country', r.country], ['State', r.state], ['City', r.city], ['Industry', r.industry], ['Company size', r.employee_size], ['Website', r.company_website], ['Attempts', l.attempts], ['Local time zone', l.contactTimezone ?? '—'], ['LinkedIn', r.linkedin_url ? <a key="li" href={r.linkedin_url} target="_blank" rel="noreferrer noopener" className="text-brand-700">Profile <ExternalLink className="inline h-3 w-3" /></a> : '—']]} /></div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Corrections" description="Fix details you confirmed on the call. They go into this submission only." />
            <CardBody className="grid gap-3 sm:grid-cols-2">
              <Field label="Direct dial"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
              <Field label="Job title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Call history" />
            <ol className="divide-y divide-slate-100 text-sm">
              {!l.calls.length && <li className="px-4 py-3 text-slate-500">First attempt</li>}
              {l.calls.map((c: any) => <li key={c.id} className="px-4 py-2"><span className="font-medium">{DISPOSITION_LABELS[c.disposition as Disposition]}</span> <span className="text-xs text-slate-500">· {fmtDateTime(c.createdAt)} · {c.agent}</span>{c.notes && <p className="text-xs text-slate-600">{c.notes}</p>}</li>)}
            </ol>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Campaign requirements" />
            <CardBody className="space-y-2 text-sm">
              <p><span className="text-slate-500">Target titles:</span> {(q.requiredJobTitles ?? []).join(', ') || 'Any'}</p>
              <p><span className="text-slate-500">Countries:</span> {(l.campaign.targeting?.countries ?? []).join(', ') || 'Any'}</p>
              {q.minimumSeniority && <p><span className="text-slate-500">Minimum seniority:</span> {q.minimumSeniority}</p>}
              {q.requiredBusinessNeed && <p><span className="text-slate-500">Business need:</span> {q.requiredBusinessNeed}</p>}
              {q.disqualificationConditions && <p className="text-red-700"><span className="text-slate-500">Disqualify if:</span> {q.disqualificationConditions}</p>}
              {scripts.length > 0 && <div className="flex flex-wrap gap-2 pt-1">{scripts.map((d: any) => <a key={d.id} href={`/api/v1/documents/${d.id}/versions/${d.currentVersion}/download`} className="text-xs text-brand-700 hover:underline">📄 {d.title}</a>)}</div>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Qualification questions" description="Mandatory questions must be answered before marking Qualified." />
            <CardBody className="space-y-5">
              {!l.questions.length && <p className="text-sm text-slate-500">This campaign has no questionnaire.</p>}
              {l.questions.map((qq: any, i: number) => (
                <div key={qq.id}>
                  <p className="mb-2 text-sm font-medium text-slate-800">{i + 1}. {qq.text}{qq.mandatory && <span className="text-red-600"> *</span>}</p>
                  <QuestionInput q={qq} value={answers[qq.id]} onChange={(v) => setAnswers({ ...answers, [qq.id]: v })} />
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardBody className="grid gap-3 sm:grid-cols-2">
              <Field label="Call notes" className="sm:col-span-2"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              <Field label="Recording reference" hint="From the dialler (never invented)"><Input value={recordingRef} onChange={(e) => setRecordingRef(e.target.value)} /></Field>
              <Field label="Follow-up (for callback)"><Input type="datetime-local" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} /></Field>
            </CardBody>
          </Card>
        </div>
      </div>

      {workable && (
        <div className="fixed bottom-0 left-0 right-0 z-20 border-t border-slate-200 bg-white/95 px-6 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.04)] backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2">
            <span className="mr-2 text-xs font-medium text-slate-500">Outcome</span>
            {DISPOSITIONS.map((d) => {
              const key = KEYED.indexOf(d) + 1;
              return (
                <button key={d} disabled={log.isPending || (d === 'callback' && !followUpAt)} onClick={() => log.mutate(d)} title={d === 'callback' && !followUpAt ? 'Set a follow-up time first' : undefined}
                  className={cn('inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors disabled:opacity-40', TONE[d] ?? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>
                  {key > 0 && <kbd className="rounded bg-black/10 px-1 text-2xs">{key}</kbd>}{DISPOSITION_LABELS[d]}
                </button>
              );
            })}
            {log.isPending && <Badge tone="blue">Saving…</Badge>}
          </div>
        </div>
      )}
    </div>
  );
}
