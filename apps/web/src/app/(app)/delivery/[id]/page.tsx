'use client';

import { REJECTION_REASONS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Download, Send, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';

export default function BatchPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const { data: b } = useQuery({ queryKey: ['batch', id], queryFn: () => api.get(`/delivery/batches/${id}`) });
  const [decisions, setDecisions] = useState<Record<string, { decision: string; reasonCode?: string }>>({});
  const [confirm, setConfirm] = useState<'release' | 'void' | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['batch', id] }); qc.invalidateQueries({ queryKey: ['batches'] }); };
  const release = useMutation({ mutationFn: () => api.post(`/delivery/batches/${id}/release`), onSuccess: (r) => { toast.success(`Released ${r.fileName}${r.voided ? ` (${r.voided} no longer eligible, voided)` : ''}`); setConfirm(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const voidB = useMutation({ mutationFn: () => api.post(`/delivery/batches/${id}/void`), onSuccess: () => { toast.success('Batch voided; leads return to Ready for delivery'); setConfirm(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const feedback = useMutation({
    mutationFn: () => api.post(`/delivery/batches/${id}/feedback`, { items: Object.entries(decisions).map(([leadId, d]) => ({ leadId, decision: d.decision, reasonCode: d.reasonCode ?? null })) }),
    onSuccess: (r) => { toast.success(`${r.accepted} accepted, ${r.rejected} rejected`); setDecisions({}); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!b) return <Skeleton className="h-96" />;
  const items = b.items.filter((i: any) => i.status === 'included');
  const undecided = items.filter((i: any) => !i.clientDecision);
  const acc = items.filter((i: any) => i.clientDecision === 'accepted').length;
  const rej = items.filter((i: any) => i.clientDecision === 'rejected').length;
  const canFeedback = can('delivery.feedback') && b.status === 'released';
  const missingReason = Object.values(decisions).some((d) => d.decision === 'rejected' && !d.reasonCode);

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Client delivery', href: '/delivery' }, { label: b.code }]}
        title={`Batch ${b.code}`}
        meta={<><StatusBadge value={b.status} /><Link href={`/campaigns/${b.campaignId}`} className="hover:text-brand-700">{b.campaignCode} · {b.campaignName}</Link>{b.fileName && <span className="font-mono text-xs">{b.fileName}</span>}</>}
        actions={
          <>
            {b.status === 'pending_approval' && can('delivery.batch.release') && <Button variant="success" onClick={() => setConfirm('release')}><Send />Release to client</Button>}
            {b.status === 'pending_approval' && can('delivery.batch.create') && <Button variant="secondary" onClick={() => setConfirm('void')}><XCircle />Void</Button>}
            {b.status === 'released' && can('leads.export') && <Button variant="secondary" asChild><a href={`/api/v1/delivery/batches/${id}/file`}><Download />Download file</a></Button>}
          </>
        }
      />
      {b.status === 'pending_approval' && <Notice tone="amber" className="mb-4">Awaiting release. Eligibility is re-checked at release; any lead that changed since (DNC, closure) is voided, not sent.</Notice>}
      <KpiStrip className="mb-5">
        <KpiCard label="Leads in batch" value={fmtNumber(items.length)} />
        <KpiCard label="Accepted" value={fmtNumber(acc)} />
        <KpiCard label="Rejected" value={fmtNumber(rej)} tone={rej ? 'warn' : 'default'} />
        <KpiCard label="Awaiting decision" value={fmtNumber(b.status === 'released' ? undecided.length : 0)} />
        <KpiCard label="Excluded at build" value={fmtNumber(b.excluded?.length ?? 0)} />
        <KpiCard label="Released" value={b.releasedAt ? fmtDateTime(b.releasedAt) : '—'} sub={humanize(b.deliveryMethod)} />
      </KpiStrip>
      <Card>
        <CardHeader
          title="Leads"
          description={canFeedback ? 'Record the client’s decision per lead. Every rejection needs a reason; replacements become due within the campaign window.' : undefined}
          actions={canFeedback && (<>
            {undecided.length > 0 && <Button size="sm" variant="secondary" onClick={() => setDecisions({ ...Object.fromEntries(undecided.map((i: any) => [i.leadId, { decision: 'accepted' }])), ...decisions })}><CheckCheck />Accept all remaining</Button>}
            <Button size="sm" disabled={!Object.keys(decisions).length || missingReason} loading={feedback.isPending} onClick={() => feedback.mutate()}>Save {Object.keys(decisions).length || ''} decision(s)</Button>
          </>)}
        />
        <table className="w-full text-[13px]">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Lead', 'Contact', 'Title', 'Company', 'Country', 'Version', 'Client decision'].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {b.items.map((i: any) => {
              const d = decisions[i.leadId];
              return (
                <tr key={i.leadId} className={`border-t border-slate-100 ${i.status === 'voided' ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-2"><Link href={`/leads/${i.leadId}`} className="font-mono text-xs text-brand-700 hover:underline">{i.code}</Link></td>
                  <td className="px-4 py-2 font-medium">{i.name}</td>
                  <td className="px-4 py-2">{i.jobTitle}</td>
                  <td className="px-4 py-2">{i.company}</td>
                  <td className="px-4 py-2">{i.country}</td>
                  <td className="px-4 py-2">v{i.leadVersionNo}</td>
                  <td className="px-4 py-2">
                    {i.status === 'voided' ? <StatusBadge value="voided" /> : i.clientDecision ? <span><StatusBadge value={i.clientDecision} />{i.reasonCode && <span className="ml-1 text-xs text-slate-500">{REJECTION_REASONS.find((r) => r.code === i.reasonCode)?.label}</span>}</span> : canFeedback ? (
                      <div className="flex items-center gap-1.5">
                        <Select value={d?.decision ?? ''} onChange={(e) => setDecisions({ ...decisions, [i.leadId]: { decision: e.target.value } })} className="h-7 w-28 text-xs" aria-label="Decision"><option value="">—</option><option value="accepted">Accept</option><option value="rejected">Reject</option></Select>
                        {d?.decision === 'rejected' && <Select value={d.reasonCode ?? ''} onChange={(e) => setDecisions({ ...decisions, [i.leadId]: { ...d, reasonCode: e.target.value } })} className="h-7 w-52 text-xs" aria-label="Reason"><option value="">Reason…</option>{REJECTION_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</Select>}
                      </div>
                    ) : <span className="text-xs text-slate-400">Pending</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      {b.excluded?.length > 0 && (
        <Card className="mt-4">
          <CardHeader title="Excluded when the batch was built" />
          <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto text-xs">{b.excluded.map((x: any) => <li key={x.leadId} className="px-4 py-1.5"><Link href={`/leads/${x.leadId}`} className="font-mono text-brand-700">{x.leadId.slice(-8)}</Link> · {x.reason}</li>)}</ul>
        </Card>
      )}
      <ConfirmDialog open={confirm === 'release'} onOpenChange={(v) => !v && setConfirm(null)} title={`Release ${b.code}?`} description={`${items.length} leads will be written to the client file, marked delivered and frozen. This cannot be undone.`} confirmLabel="Release" loading={release.isPending} onConfirm={() => release.mutate()} />
      <ConfirmDialog open={confirm === 'void'} onOpenChange={(v) => !v && setConfirm(null)} title={`Void ${b.code}?`} confirmLabel="Void batch" danger loading={voidB.isPending} onConfirm={() => voidB.mutate()} />
    </>
  );
}
