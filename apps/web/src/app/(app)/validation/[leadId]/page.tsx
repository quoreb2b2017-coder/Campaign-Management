'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { SubmissionView } from '@/components/review/queue';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';

export default function ValidationReviewPage() {
  const { leadId } = useParams<{ leadId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: l } = useQuery({ queryKey: ['lead', leadId], queryFn: () => api.get(`/leads/${leadId}`) });
  const { data: checks } = useQuery({ queryKey: ['val-checks', leadId], queryFn: () => api.get(`/leads/${leadId}/validation-checks`), enabled: l?.stage === 'validation' });
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: (decision: string) => api.post(`/leads/${leadId}/validation`, { decision, comment: comment || null }),
    onSuccess: async (_, d) => {
      toast.success(d === 'approved' ? 'Approved for delivery' : d === 'send_back' ? 'Sent back to QA' : 'Rejected');
      qc.invalidateQueries({ queryKey: ['review-queue'] });
      const q = await qc.fetchQuery({ queryKey: ['review-queue', '/validation/queue', ''], queryFn: () => api.get('/validation/queue') });
      const next = q.find((x: any) => x.id !== leadId);
      router.push(next ? `/validation/${next.id}` : '/validation');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!l) return <Skeleton className="h-[500px]" />;
  const failing = (checks ?? []).filter((c: any) => !c.passed);
  const lastQa = l.qaReviews[0];
  return (
    <>
      <PageHeader crumbs={[{ label: 'Validation', href: '/validation' }, { label: l.code }]} title={`Final validation · ${[l.record.first_name, l.record.last_name].join(' ')}`} description={`${l.campaign.code} · ${l.campaign.name}`} actions={<Button variant="ghost" asChild><Link href="/validation"><ArrowLeft />Back to queue</Link></Button>} />
      {l.stage !== 'validation' && <Notice tone="blue" className="mb-4">This lead is no longer awaiting validation.</Notice>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Approved submission" description={lastQa ? `QA approved by ${lastQa.reviewer}` : undefined} />
          <CardBody><SubmissionView l={l} /></CardBody>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Automatic checks" description="Run against the campaign spec, delivery format, DNC, suppressions and contact fatigue." />
            <CardBody className="space-y-2">
              {!checks ? <Skeleton className="h-32" /> : checks.map((c: any) => (
                <div key={c.key} className="flex items-start gap-2 text-sm">
                  {c.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
                  <div><p>{c.label}</p>{c.detail && <p className="text-xs text-slate-500">{c.detail}</p>}</div>
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardBody className="space-y-3">
              {failing.length > 0 && <Notice tone="red">{failing.length} check(s) failed. Approve is blocked; send back to QA or reject.</Notice>}
              <Field label="Comment"><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="success" disabled={failing.length > 0 || l.stage !== 'validation'} loading={decide.isPending && decide.variables === 'approved'} onClick={() => decide.mutate('approved')}>Approve for delivery</Button>
                <Button variant="secondary" disabled={l.stage !== 'validation'} onClick={() => decide.mutate('send_back')}>Send back to QA</Button>
                <Button variant="danger" disabled={l.stage !== 'validation'} onClick={() => decide.mutate('rejected')}>Reject</Button>
              </div>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
