'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/form';
import { api, qs } from '@/lib/api';
import { fmtNumber } from '@/lib/format';

/** Oldest-first review queue with SLA flags; shared by QA and final validation. */
export function ReviewQueue({ path, base, empty, view, selectable, onSelectionChange, toolbarExtra }: { path: string; base: string; empty: string; view?: string; selectable?: boolean; onSelectionChange?: (rows: any[]) => void; toolbarExtra?: React.ReactNode }) {
  const router = useRouter();
  const [campaignId, setCampaignId] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['review-queue', path, campaignId, view ?? ''], queryFn: () => api.get(`${path}${qs({ campaignId, view })}`), refetchInterval: 30_000 });
  const camps = [...new Map((data ?? []).map((l: any) => [l.campaignId, { id: l.campaignId, code: l.campaignCode, name: l.campaignName }])).values()] as any[];
  return (
    <>
      <div className="mb-4 flex items-center gap-3 text-sm text-slate-600">
        <span><strong className="text-slate-900">{fmtNumber(data?.length)}</strong> waiting</span>
        {data?.some((x: any) => x.slaBreached) && <Badge tone="red">{data.filter((x: any) => x.slaBreached).length} past SLA</Badge>}
      </div>
      <DataTable
        storageKey={`queue-${base}`}
        loading={isLoading}
        data={data}
        onRowClick={(l: any) => router.push(`${base}/${l.id}`)}
        selectable={selectable}
        onSelectionChange={onSelectionChange}
        getRowId={(l: any) => l.id}
        emptyTitle={empty}
        toolbar={<>
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="h-8 w-72 text-[13px]" aria-label="Campaign">
            <option value="">All campaigns</option>
            {camps.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </Select>
          {toolbarExtra}
        </>}
        columns={[
          { header: 'Lead', id: 'code', cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span> },
          { header: 'Contact', id: 'name', cell: ({ row: { original: l } }) => <div><p className="font-medium text-slate-900">{l.name}</p><p className="text-xs text-slate-500">{l.jobTitle} · {l.company}</p></div> },
          { header: 'Country', accessorKey: 'country' },
          { header: 'Campaign', id: 'campaign', cell: ({ row }) => <span className="font-mono text-xs">{row.original.campaignCode}</span> },
          { header: 'Submitted by', accessorKey: 'submittedBy' },
          ...(path.startsWith('/qa') ? [{ header: 'QA reviewer', id: 'qa', cell: ({ row }: any) => row.original.qaAssignee ?? <span className="text-slate-400">Shared queue</span> }] : []),
          { header: 'Version', id: 'v', cell: ({ row }) => `v${row.original.versionNo}` },
          { header: 'Score', id: 'score', cell: ({ row }) => row.original.qualificationScore ?? '—' },
          { header: 'Waiting', id: 'age', cell: ({ row: { original: l } }) => <span className={l.slaBreached ? 'font-medium text-red-600' : ''} title={l.escalation ?? undefined}>{l.ageHours < 1 ? '<1h' : `${Math.round(l.ageHours)}h`}{l.stageStatus === 'on_hold' ? ' · escalated' : ''}</span> },
        ]}
      />
    </>
  );
}

/** The frozen submission next to the evidence, read-only. */
export function SubmissionView({ l }: { l: any }) {
  const v = l.versions[0];
  const data = v?.data ?? l.record;
  const rows: Array<[string, string]> = [
    ['First name', 'first_name'], ['Last name', 'last_name'], ['Business email', 'business_email'], ['Direct dial', 'direct_phone'], ['Job title', 'job_title'], ['Seniority', 'seniority'],
    ['Company', 'company_name'], ['Website', 'company_website'], ['Industry', 'industry'], ['Employees', 'employee_size'], ['Country', 'country'], ['State', 'state'],
  ];
  const v1 = l.versions.at(-1)?.data ?? {};
  return (
    <div className="space-y-4">
      <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {rows.map(([label, k]) => (
          <div key={k} className="min-w-0">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-sm text-slate-900 [overflow-wrap:anywhere]">{data[k] ?? '—'}{l.versions.length > 1 && v1[k] !== data[k] && <span className="ml-1.5 rounded bg-amber-100 px-1 text-2xs text-amber-800">changed from {String(v1[k] ?? '—')}</span>}</p>
          </div>
        ))}
      </div>
      {Object.keys(v?.answers ?? {}).length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Questionnaire answers</p>
          {Object.entries(v.answers).map(([qid, a]) => <p key={qid} className="text-sm"><span className="text-slate-500">{l.questions.find((q: any) => q.id === qid)?.text ?? 'Question'}</span><br /><span className="font-medium">{Array.isArray(a) ? a.join(', ') : String(a)}</span></p>)}
        </div>
      )}
    </div>
  );
}
