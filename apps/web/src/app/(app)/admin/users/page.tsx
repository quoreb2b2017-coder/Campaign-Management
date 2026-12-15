'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Lock, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { RolePicker, TeamPicker, tempPassword } from '@/components/admin/pickers';
import { fmtDateTime } from '@/lib/format';


export default function UsersPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [roleId, setRoleId] = useState('');
  const [active, setActive] = useState('true');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['users', q, roleId, active, page], queryFn: () => api.get(`/admin/users${qs({ q, roleId, active, page })}`), placeholderData: (p) => p });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/admin/roles') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const blank = { email: '', fullName: '', employeeCode: '', designation: '', password: '', departmentId: '', roleIds: [] as string[], teamIds: [] as string[] };
  const [create, setCreate] = useState<typeof blank | null>(null);
  const [conflicts, setConflicts] = useState<Array<{ label: string }> | null>(null);
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });

  const add = useMutation({
    mutationFn: (ack: boolean) => api.post('/admin/users', { ...create, departmentId: create!.departmentId || null, designation: create!.designation || null, acknowledgeConflicts: ack }),
    onSuccess: () => { setIssued({ email: create!.email, password: create!.password }); setCreate(null); setConflicts(null); refresh(); },
    onError: (e) => (e instanceof ApiError && e.code === 'SOD_CONFLICT' ? setConflicts((e.details as any)?.conflicts ?? []) : toast.error(errorMessage(e))),
  });

  return (
    <>
      <PageHeader title="Users" description="One account per employee: roles, department, team and campaign access. Deactivating a user ends their sessions immediately." actions={<Button onClick={() => { setConflicts(null); setCreate({ ...blank, password: tempPassword() }); }}><Plus />Add user</Button>} />
      <DataTable
        storageKey="users"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        onPageChange={setPage}
        onRowClick={(u: any) => router.push(`/admin/users/${u.id}`)}
        toolbar={
          <>
            <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, email or employee code" />
            <Select value={roleId} onChange={(e) => { setRoleId(e.target.value); setPage(1); }} className="h-8 w-52 text-[13px]" aria-label="Role"><option value="">All roles</option>{roles?.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
            <Select value={active} onChange={(e) => { setActive(e.target.value); setPage(1); }} className="h-8 w-32 text-[13px]" aria-label="Status"><option value="true">Active</option><option value="false">Deactivated</option><option value="">All</option></Select>
          </>
        }
        columns={[
          { header: 'Name', id: 'name', cell: ({ row: { original: u } }) => <div><p className="font-medium text-slate-900">{u.fullName}</p><p className="text-xs text-slate-500">{u.email}{u.designation ? ` · ${u.designation}` : ''}</p></div> },
          { header: 'Employee code', id: 'code', cell: ({ row }) => <span className="font-mono text-xs">{row.original.employeeCode}</span> },
          { header: 'Roles', id: 'roles', cell: ({ row }) => <div className="flex flex-wrap gap-1">{row.original.roles.map((r: any) => <Badge key={r.id} tone="brand">{r.name}</Badge>)}</div> },
          { header: 'Department', accessorKey: 'department' },
          { header: 'Teams', id: 'teams', cell: ({ row }) => row.original.teams.map((t: any) => t.name).join(', ') || '—' },
          { header: 'Status', id: 'status', cell: ({ row: { original: u } }) => !u.isActive ? <Badge tone="red">Deactivated</Badge> : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <Badge tone="amber"><Lock className="h-3 w-3" />Locked</Badge> : <Badge tone="green">Active</Badge> },
          { header: 'Last sign-in', id: 'last', cell: ({ row }) => <span className="text-xs">{fmtDateTime(row.original.lastLoginAt)}</span> },
        ]}
      />
      <Dialog open={!!create} onOpenChange={(v) => !v && setCreate(null)}>
        <DialogContent title="Add user" description="They sign in with this temporary password and must choose their own. Assign campaigns from the user's page or the campaign's Team tab." className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setCreate(null)}>Cancel</Button><Button onClick={() => add.mutate(!!conflicts)} loading={add.isPending} disabled={!create?.email || !create?.fullName || !create?.employeeCode || !create?.roleIds.length}>{conflicts ? 'Confirm and create' : 'Create user'}</Button></>}>
          {create && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" required><Input value={create.fullName} onChange={(e) => setCreate({ ...create, fullName: e.target.value })} /></Field>
                <Field label="Work email" required><Input type="email" value={create.email} onChange={(e) => setCreate({ ...create, email: e.target.value })} /></Field>
                <Field label="Employee code" required><Input value={create.employeeCode} onChange={(e) => setCreate({ ...create, employeeCode: e.target.value })} /></Field>
                <Field label="Designation" hint="Job title, e.g. Senior QA Analyst"><Input value={create.designation} onChange={(e) => setCreate({ ...create, designation: e.target.value })} /></Field>
                <Field label="Department"><Select value={create.departmentId} onChange={(e) => setCreate({ ...create, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
                <Field label="Temporary password" hint="Generated; shown once after creating" className="sm:col-span-2"><Input value={create.password} onChange={(e) => setCreate({ ...create, password: e.target.value })} className="font-mono" /></Field>
              </div>
              <Field label="Roles" required hint="Give only what the job needs; roles add up"><RolePicker roles={roles} value={create.roleIds} onChange={(v) => { setConflicts(null); setCreate({ ...create, roleIds: v }); }} /></Field>
              <Field label="Teams"><TeamPicker value={create.teamIds} onChange={(v) => setCreate({ ...create, teamIds: v })} /></Field>
              {conflicts && (
                <Notice tone="amber">
                  <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" />These roles together break separation of duties</p>
                  <ul className="mt-1 list-disc pl-5">{conflicts.map((c) => <li key={c.label}>{c.label}</li>)}</ul>
                  <p className="mt-1">Workflow checks still stop one person acting twice on the same record. Confirm only if the job really needs both.</p>
                </Notice>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!issued} onOpenChange={(v) => !v && setIssued(null)}>
        <DialogContent title="Temporary password" description="Share it securely. It is not shown again." footer={<Button onClick={() => setIssued(null)}>Done</Button>}>
          <p className="text-sm">{issued?.email}</p>
          <p className="mt-2 select-all rounded-md bg-slate-100 px-3 py-2 font-mono text-sm">{issued?.password}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
