'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Switch } from '@/components/ui/form';
import { Badge } from '@/components/ui/badge';
import { useCan } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { useDirectory } from '@/lib/hooks';

type TeamForm = { id?: string; name: string; departmentId: string; leaderId: string; memberIds: string[]; isActive: boolean };

export default function TeamsPage() {
  const qc = useQueryClient();
  const can = useCan();
  const manage = can('teams.manage') || can('admin.users.manage');
  const { data, isLoading } = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/admin/teams') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const { data: people } = useDirectory();
  const [f, setF] = useState<TeamForm | null>(null);
  const [filter, setFilter] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f!.name, departmentId: f!.departmentId || null, leaderId: f!.leaderId || null, memberIds: f!.memberIds, isActive: f!.isActive };
      return f!.id ? api.patch(`/admin/teams/${f!.id}`, body) : api.post('/admin/teams', body);
    },
    onSuccess: () => { toast.success('Team saved'); setF(null); qc.invalidateQueries({ queryKey: ['teams'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const shown = people?.filter((p) => !filter || p.fullName.toLowerCase().includes(filter.toLowerCase())) ?? [];
  return (
    <>
      <PageHeader title="Teams" description={manage ? 'Teams drive team-scoped permissions: a team leader sees and assigns work only inside their own team. Production figures cover the last 7 days.' : 'Your teams and their last 7 days of production.'} actions={manage && <Button onClick={() => setF({ name: '', departmentId: '', leaderId: '', memberIds: [], isActive: true })}><Plus />New team</Button>} />
      <DataTable
        storageKey="teams"
        loading={isLoading}
        data={data}
        onRowClick={manage ? (t: any) => setF({ id: t.id, name: t.name, departmentId: t.departmentId ?? '', leaderId: t.leaderId ?? '', memberIds: t.members.map((m: any) => m.id), isActive: t.isActive }) : undefined}
        columns={[
          { header: 'Team', id: 'name', cell: ({ row: { original: t } }) => <span className="font-medium text-slate-900">{t.name}{!t.isActive && <Badge className="ml-2">Inactive</Badge>}</span> },
          { header: 'Department', id: 'dept', cell: ({ row }) => row.original.department ?? '—' },
          { header: 'Leader', id: 'leader', cell: ({ row }) => row.original.leader ?? '—' },
          { header: 'Members', id: 'members', cell: ({ row }) => <span title={row.original.members.map((m: any) => m.fullName).join(', ')}>{row.original.memberCount}</span> },
          { header: 'Campaigns', id: 'camps', cell: ({ row }) => <div className="flex max-w-xs flex-wrap gap-1">{row.original.campaigns.length ? row.original.campaigns.map((c: any) => <a key={c.id} href={`/campaigns/${c.id}`} onClick={(e) => e.stopPropagation()}><Badge tone="brand">{c.code}</Badge></a>) : '—'}</div> },
          { header: 'Calls (7d)', id: 'calls', cell: ({ row }) => row.original.week.calls },
          { header: 'Submitted (7d)', id: 'sub', cell: ({ row }) => row.original.week.submitted },
          { header: 'QA-approved (7d)', id: 'appr', cell: ({ row }) => row.original.week.approved },
          { header: 'Open rework', id: 'rework', cell: ({ row }) => row.original.week.rework },
        ]}
      />
      <Dialog open={!!f} onOpenChange={(v) => !v && setF(null)}>
        <DialogContent title={f?.id ? 'Edit team' : 'New team'} className="max-w-xl" footer={<><Button variant="secondary" onClick={() => setF(null)}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f || f.name.length < 2}>Save team</Button></>}>
          {f && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Team name" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
                <Field label="Department"><Select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
                <Field label="Team leader" hint="Sees and assigns work for this team only"><Select value={f.leaderId} onChange={(e) => setF({ ...f, leaderId: e.target.value })}><option value="">None</option>{people?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select></Field>
                <Switch checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label={f.isActive ? 'Active' : 'Inactive (kept for history)'} />
              </div>
              <Field label={`Members (${f.memberIds.length})`}>
                <SearchInput value={filter} onChange={setFilter} placeholder="Filter people" />
                <div className="mt-2 grid max-h-64 gap-1.5 overflow-y-auto rounded-md border border-slate-200 p-3 sm:grid-cols-2">
                  {shown.map((p) => <Checkbox key={p.id} label={p.fullName} checked={f.memberIds.includes(p.id)} onChange={(e) => setF({ ...f, memberIds: e.target.checked ? [...f.memberIds, p.id] : f.memberIds.filter((x) => x !== p.id) })} />)}
                </div>
              </Field>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
