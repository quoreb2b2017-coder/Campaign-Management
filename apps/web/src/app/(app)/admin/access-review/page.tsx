'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DataTable, SearchInput } from '@/components/data-table';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';

/** Periodic access review: who holds sensitive or approval rights, conflicts, dormant accounts, and when each was last reviewed. */
export default function AccessReviewPage() {
  const router = useRouter();
  const can = useCan();
  const { data, isLoading } = useQuery({ queryKey: ['access-review'], queryFn: () => api.get('/admin/access-review') });
  const [q, setQ] = useState('');
  const [view, setView] = useState('due');
  const list: any[] = data ?? [];
  const shown = useMemo(() => list.filter((u) => {
    if (q && !`${u.fullName} ${u.email}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (view === 'due') return u.isActive && u.reviewDue;
    if (view === 'sensitive') return u.isActive && u.sensitive.length > 0;
    if (view === 'conflicts') return u.conflicts.length > 0;
    if (view === 'dormant') return u.dormant;
    if (view === 'inactive') return !u.isActive;
    return true;
  }), [list, q, view]);
  const active = list.filter((u) => u.isActive);
  return (
    <>
      <PageHeader title="Access review" description="Review each person's roles at least every 90 days. Open a person to record the outcome; another administrator must review your own access." />
      <KpiStrip>
        <KpiCard label="Active users" value={active.length} />
        <KpiCard label="Review due" value={active.filter((u) => u.reviewDue).length} tone={active.some((u) => u.reviewDue) ? 'warn' : 'default'} />
        <KpiCard label="With sensitive rights" value={active.filter((u) => u.sensitive.length).length} />
        <KpiCard label="With conflicts" value={active.filter((u) => u.conflicts.length).length} />
        <KpiCard label="Dormant (no sign-in 90 days)" value={active.filter((u) => u.dormant).length} />
      </KpiStrip>
      <div className="mt-4">
        <DataTable
          storageKey="access-review"
          loading={isLoading}
          data={shown}
          onRowClick={can('admin.users.manage') ? (u: any) => router.push(`/admin/users/${u.id}`) : undefined}
          toolbar={<>
            <SearchInput value={q} onChange={setQ} placeholder="Name or email" />
            <Select value={view} onChange={(e) => setView(e.target.value)} className="h-8 w-56 text-[13px]" aria-label="View">
              <option value="due">Review due</option><option value="sensitive">Sensitive rights</option><option value="conflicts">Conflicts</option><option value="dormant">Dormant</option><option value="inactive">Deactivated</option><option value="all">Everyone</option>
            </Select>
          </>}
          columns={[
            { header: 'Person', id: 'name', cell: ({ row: { original: u } }) => <div><p className="font-medium text-slate-900">{u.fullName}{!u.isActive && <Badge tone="red" className="ml-1">Deactivated</Badge>}</p><p className="text-xs text-slate-500">{u.email}{u.designation ? ` · ${u.designation}` : ''}</p></div> },
            { header: 'Department', id: 'dept', cell: ({ row }) => row.original.department ?? '—' },
            { header: 'Roles', id: 'roles', cell: ({ row }) => <div className="flex max-w-xs flex-wrap gap-1">{row.original.roles.map((r: any) => <Badge key={r.id} tone="brand">{r.name}</Badge>)}</div> },
            { header: 'Sensitive', id: 'sens', cell: ({ row }) => <span title={row.original.sensitive.join('\n')}>{row.original.sensitive.length || '—'}</span> },
            { header: 'Approvals', id: 'appr', cell: ({ row }) => <span title={row.original.approvals.join('\n')}>{row.original.approvals.length || '—'}</span> },
            { header: 'Global scope', id: 'glob', cell: ({ row }) => <span className="text-xs" title={row.original.globalScopes.join('\n')}>{row.original.globalScopes.length ? row.original.globalScopes.map((k: string) => k.split('.')[0]).join(', ') : '—'}</span> },
            { header: 'Conflicts', id: 'conf', cell: ({ row }) => row.original.conflicts.length ? <span className="flex items-center gap-1 text-xs text-amber-700" title={row.original.conflicts.join('\n')}><AlertTriangle className="h-3.5 w-3.5" />{row.original.conflicts.length}</span> : '—' },
            { header: 'Last sign-in', id: 'login', cell: ({ row }) => <span className="text-xs">{row.original.lastLoginAt ? fmtDateTime(row.original.lastLoginAt) : 'Never'}{row.original.dormant && <Badge tone="amber" className="ml-1">dormant</Badge>}</span> },
            { header: 'Last review', id: 'rev', cell: ({ row: { original: u } }) => u.lastReview ? <span className="text-xs">{humanize(u.lastReview.decision)} · {fmtDate(u.lastReview.at)}<span className="block text-slate-500">{u.lastReview.reviewer}</span></span> : <Badge tone="amber">Never</Badge> },
          ]}
        />
      </div>
    </>
  );
}
