'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { DataTable, SearchInput } from '@/components/data-table';
import { DI, EmailStatusBadge, GradeBadge, PhoneStatusBadge, personName, ProjectPicker, RecordSheet, RecordStateBadge, ScreeningBadge, useProjectId } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/form';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const STATES = ['IMPORTED', 'PROFILED', 'ENRICHMENT_PENDING', 'NEEDS_QC', 'APPROVED', 'EXPORT_READY', 'EXPORTED', 'PROMOTED', 'REJECTED', 'BLOCKED', 'MERGED'];
const EMAIL = ['VALID_SYNTAX', 'VALID_DOMAIN', 'MX_AVAILABLE', 'INVALID', 'DISPOSABLE', 'ROLE_BASED', 'FREE_PROVIDER', 'DUPLICATE', 'RISKY', 'UNKNOWN_DELIVERABILITY', 'MISSING'];

export default function ExplorerPage() {
  const can = useCan();
  const url = useUrlState();
  const [projectId, setProjectId] = useProjectId();
  const [scope, setScope] = useState<'project' | 'all'>('project');
  useEffect(() => { if (!projectId) setScope('all'); }, [projectId]);
  const f = { state: url.get('state'), emailStatus: url.get('email'), phoneStatus: url.get('phone'), screening: url.get('screening'), grade: url.get('grade'), q: url.get('q') };
  const page = Number(url.get('page', '1'));
  const [open, setOpen] = useState<string | null>(null);
  const pid = scope === 'project' ? projectId : '';
  const { data, isLoading } = useQuery({ queryKey: ['dice-records', pid, f, page], queryFn: () => api.get(`${DI}/records${qs({ projectId: pid, ...f, page, pageSize: 50 })}`) });
  return (
    <>
      <PageHeader title="Database explorer" description={`Every record across the projects you can see. ${can('leads.pii') ? '' : 'Emails and phone numbers are masked for your role.'}`} />
      <DataTable
        storageKey="dice-explorer"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={50}
        onPageChange={(p) => url.set({ page: p })}
        onRowClick={(r: any) => setOpen(r.id)}
        emptyTitle="No records match"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={scope} onChange={(e) => setScope(e.target.value as 'project' | 'all')} className="w-40"><option value="project">One project</option><option value="all">All my projects</option></Select>
            {scope === 'project' && <ProjectPicker value={projectId} onChange={setProjectId} />}
            <SearchInput value={f.q} onChange={(v) => url.set({ q: v, page: null })} placeholder={can('leads.pii') ? 'Email, surname, company or domain' : 'Surname, company or domain'} />
            <Select value={f.state} onChange={(e) => url.set({ state: e.target.value, page: null })} className="w-40"><option value="">Any state</option>{STATES.map((s) => <option key={s} value={s}>{humanize(s.toLowerCase())}</option>)}</Select>
            <Select value={f.emailStatus} onChange={(e) => url.set({ email: e.target.value, page: null })} className="w-40"><option value="">Any email status</option>{EMAIL.map((s) => <option key={s} value={s}>{humanize(s.toLowerCase())}</option>)}</Select>
            <Select value={f.phoneStatus} onChange={(e) => url.set({ phone: e.target.value, page: null })} className="w-36"><option value="">Any phone</option>{['VALID', 'POSSIBLE', 'INVALID', 'UNKNOWN', 'MISSING'].map((s) => <option key={s} value={s}>{humanize(s.toLowerCase())}</option>)}</Select>
            <Select value={f.screening} onChange={(e) => url.set({ screening: e.target.value, page: null })} className="w-36"><option value="">Any compliance</option>{['clear', 'suppressed', 'dnc', 'error', 'unscreened'].map((s) => <option key={s} value={s}>{s === 'dnc' ? 'DNC' : humanize(s)}</option>)}</Select>
            <Select value={f.grade} onChange={(e) => url.set({ grade: e.target.value, page: null })} className="w-40"><option value="">Any grade</option>{['Excellent', 'Good', 'Needs Improvement', 'Poor'].map((s) => <option key={s} value={s}>{s}</option>)}</Select>
          </div>
        }
        columns={[
          { header: 'Project', id: 'p', cell: ({ row }) => <span className="whitespace-nowrap font-mono text-xs">{row.original.projectCode}</span> },
          { header: 'Row', accessorKey: 'rowNo' },
          { header: 'Contact', id: 'name', cell: ({ row }) => <div><p className="font-medium">{personName(row.original.current)}</p><p className="text-xs text-slate-500">{row.original.current?.job_title ?? ''}</p></div> },
          { header: 'Email', id: 'email', cell: ({ row }) => <div><p className="font-mono text-xs">{row.original.current?.business_email ?? '—'}</p><EmailStatusBadge value={row.original.emailStatus} /></div> },
          { header: 'Phone', id: 'phone', cell: ({ row }) => <div><p className="font-mono text-xs">{row.original.current?.direct_phone ?? row.original.current?.mobile_phone ?? '—'}</p><PhoneStatusBadge value={row.original.phoneStatus} /></div> },
          { header: 'Company', id: 'co', cell: ({ row }) => <div><p>{row.original.current?.company_name ?? '—'}</p><p className="text-xs text-slate-500">{row.original.current?.company_domain ?? ''}</p></div> },
          { header: 'Country', id: 'country', cell: ({ row }) => row.original.current?.country ?? '—' },
          { header: 'Score', id: 'score', cell: ({ row }) => <GradeBadge grade={row.original.grade} score={row.original.qualityScore} /> },
          { header: 'Compliance', id: 'scr', cell: ({ row }) => <ScreeningBadge value={row.original.screeningStatus} /> },
          { header: 'State', id: 'state', cell: ({ row }) => <div className="space-y-1"><RecordStateBadge value={row.original.state} />{row.original.dupStatus !== 'none' && <Badge tone="violet">{humanize(row.original.dupStatus)}</Badge>}</div> },
          { header: 'Issues', id: 'iss', cell: ({ row }) => row.original.issueCount ? <Badge tone={row.original.errorIssueCount ? 'red' : 'amber'}>{row.original.issueCount}</Badge> : '—' },
        ]}
      />
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
    </>
  );
}
