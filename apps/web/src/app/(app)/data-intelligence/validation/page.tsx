'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CategoryBarChart } from '@/components/charts';
import { DataTable } from '@/components/data-table';
import { DI, fieldLabel, JobProgress, personName, ProjectScoped, RecordSheet, RunJobButton, SeverityBadge, useJobWatcher } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, qs } from '@/lib/api';
import { fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function ValidationPage() {
  return (
    <>
      <PageHeader title="Data validation" description="What the checks found: email syntax, disposable and role addresses, domain and MX lookups, phone numbering plans, names, URLs and countries." />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const url = useUrlState();
  const code = url.get('code');
  const severity = url.get('severity');
  const page = Number(url.get('page', '1'));
  const watcher = useJobWatcher();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['dice-validation', projectId], queryFn: () => api.get(`${DI}/validation/${projectId}`) });
  const { data: list, isLoading: listLoading } = useQuery({ queryKey: ['dice-issues', projectId, code, severity, page], queryFn: () => api.get(`${DI}/validation/issues/list${qs({ projectId, code, severity, page, pageSize: 50 })}`) });
  if (isLoading || !data) return <Skeleton className="h-96" />;
  const codes = [...new Set(data.issues.map((i: any) => i.code))] as string[];
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <RunJobButton projectId={projectId} type="cleanse" perm="data_intelligence.cleanse.run" watcher={watcher} label="Re-run checks" />
        <RunJobButton projectId={projectId} type="validate" perm="data_intelligence.validation.run" watcher={watcher} label="Check email domains (DNS)" />
      </div>
      <JobProgress job={watcher.job} />
      <Notice tone="blue" className="mb-4">{data.limits.join('. ')}. Statuses never claim more than was checked. Domains checked: {fmtNumber(data.dns?.checked)}, lookups that could not complete: {fmtNumber(data.dns?.unknown)}.</Notice>
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card><CardHeader title="Email status" /><CardBody><CategoryBarChart name="Records" data={data.email.map((e: any) => ({ label: humanize(String(e.status).toLowerCase()), count: e.n }))} /></CardBody></Card>
        <Card><CardHeader title="Phone status" /><CardBody><CategoryBarChart name="Records" data={data.phone.map((e: any) => ({ label: humanize(String(e.status).toLowerCase()), count: e.n }))} /></CardBody></Card>
      </div>
      <Card className="mb-4">
        <CardHeader title="Open issues by type" />
        <table className="w-full text-sm">
          <tbody>
            {data.issues.map((i: any) => (
              <tr key={`${i.code}-${i.field}-${i.severity}`} className="cursor-pointer border-t border-slate-100 first:border-0 hover:bg-slate-50" onClick={() => url.set({ code: i.code, severity: i.severity, page: null })}>
                <td className="px-4 py-2"><SeverityBadge value={i.severity} /></td>
                <td className="px-4 py-2 font-mono text-xs">{i.code}</td>
                <td className="px-4 py-2">{fieldLabel(i.field)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(i.n)}</td>
              </tr>
            ))}
            {!data.issues.length && <tr><td className="px-4 py-6 text-center text-slate-500">No open issues. Run cleansing if you have not yet.</td></tr>}
          </tbody>
        </table>
      </Card>
      <DataTable
        storageKey="dice-issues"
        loading={listLoading}
        data={list?.items}
        total={list?.total}
        page={page}
        pageSize={50}
        onPageChange={(p) => url.set({ page: p })}
        onRowClick={(r: any) => setOpen(r.recordId)}
        emptyTitle="No matching issues"
        toolbar={
          <div className="flex flex-wrap gap-2">
            <Select value={code} onChange={(e) => url.set({ code: e.target.value, page: null })} className="w-56"><option value="">All issue types</option>{codes.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
            <Select value={severity} onChange={(e) => url.set({ severity: e.target.value, page: null })} className="w-36"><option value="">Any severity</option><option value="error">Error</option><option value="warning">Warning</option><option value="info">Info</option></Select>
          </div>
        }
        columns={[
          { header: 'Row', accessorKey: 'rowNo' },
          { header: 'Contact', id: 'name', cell: ({ row }) => personName(row.original.current) },
          { header: 'Severity', id: 'sev', cell: ({ row }) => <SeverityBadge value={row.original.severity} /> },
          { header: 'Field', id: 'field', cell: ({ row }) => fieldLabel(row.original.field) },
          { header: 'Problem', accessorKey: 'message' },
          { header: 'Suggestion', id: 'sugg', cell: ({ row }) => row.original.suggestion ? <span className="font-mono text-xs">{row.original.suggestion}</span> : '—' },
          { header: 'Email', id: 'email', cell: ({ row }) => <span className="font-mono text-xs">{row.original.current?.business_email ?? '—'}</span> },
        ]}
      />
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
    </>
  );
}

