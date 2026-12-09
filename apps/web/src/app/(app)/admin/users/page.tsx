'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, Plus, RefreshCw, ShieldCheck, Unlock, UserX } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, SheetContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { PasswordInput } from '@/components/ui/password-input';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const arr = new Uint32Array(14);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('') + '#7';
}

export default function UsersPage() {
  const me = useMe();
  const can = useCan();
  // Only a Super Administrator (role manager) can make or change other Super Administrators.
  const canGrantAdmin = can('admin.roles.manage');
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [roleId, setRoleId] = useState('');
  const [active, setActive] = useState('true');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['users', q, roleId, active, page], queryFn: () => api.get(`/admin/users${qs({ q, roleId, active, page })}`), placeholderData: (p) => p });
  const { data: roles } = useQuery({ queryKey: ['role-options'], queryFn: () => api.get('/admin/role-options') });
  const adminRole = roles?.find((r: any) => r.key === 'super_admin');
  const otherRoles = roles?.filter((r: any) => r.key !== 'super_admin') ?? [];
  const { data: teams } = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/admin/teams') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const blank = { email: '', fullName: '', employeeCode: '', password: '', departmentId: '', roleIds: [] as string[], teamIds: [] as string[] };
  const [create, setCreate] = useState<typeof blank | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });

  const add = useMutation({
    mutationFn: () => api.post('/admin/users', { ...create, departmentId: create!.departmentId || null }),
    onSuccess: () => { toast.success(adminRole && create!.roleIds.includes(adminRole.id) ? `Administrator ${create!.email} created` : `User ${create!.email} created`); setIssued({ email: create!.email, password: create!.password }); setCreate(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () => {
      const rolesChanged = [...edit.roleIds].sort().join() !== [...edit.originalRoleIds].sort().join();
      return api.patch(`/admin/users/${edit.id}`, { fullName: edit.fullName, employeeCode: edit.employeeCode, departmentId: edit.departmentId || null, teamIds: edit.teamIds, isActive: edit.isActive, ...(rolesChanged ? { roleIds: edit.roleIds } : {}) }).then(() => rolesChanged || !edit.isActive);
    },
    onSuccess: (signedOut) => { toast.success(signedOut ? 'User updated. They were signed out and get the new access when they sign in again.' : 'User updated'); setEdit(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [newPw, setNewPw] = useState('');
  const reset = useMutation({
    mutationFn: ({ u, pw }: { u: any; pw: string }) => api.post(`/admin/users/${u.id}/reset-password`, { password: pw }).then(() => ({ email: u.email, password: pw })),
    onSuccess: (r) => { toast.success(`New password set for ${r.email}`); setIssued(r); setEdit(null); setNewPw(''); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unlock = useMutation({ mutationFn: (id: string) => api.post(`/admin/users/${id}/unlock`), onSuccess: () => { toast.success('Account unlocked'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const openEdit = async (u: any) => { const full = await api.get(`/admin/users/${u.id}`); setEdit({ ...full, departmentId: full.departmentId ?? '', originalRoleIds: full.roleIds }); };

  const RoleChecks = ({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) => {
    const isAdmin = !!adminRole && value.includes(adminRole.id);
    return (
      <div className="space-y-3">
        {adminRole && (
          <div className={cn('flex items-start gap-3 rounded-xl border p-3.5 transition-colors duration-200', isAdmin ? 'border-violet-300 bg-violet-50/70' : 'border-slate-200 bg-white')}>
            <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors', isAdmin ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-500')}><ShieldCheck className="h-[18px] w-[18px]" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">Administrator (Super Administrator)</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {canGrantAdmin
                  ? 'Full access to every module. Can add users, make other administrators, and change roles and settings.'
                  : 'Only a Super Administrator can give or remove administrator access.'}
              </p>
            </div>
            <Switch checked={isAdmin} disabled={!canGrantAdmin} onChange={(on) => onChange(on ? [...value, adminRole.id] : value.filter((x) => x !== adminRole.id))} />
          </div>
        )}
        <div className="grid max-h-56 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
          {otherRoles.map((r: any) => <Checkbox key={r.id} label={r.name} title={r.description ?? undefined} checked={value.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />)}
        </div>
      </div>
    );
  };
  const TeamChecks = ({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">{teams?.length ? teams.map((t: any) => <Checkbox key={t.id} label={t.name} checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />) : <span className="text-xs text-slate-500">No teams yet</span>}</div>
  );

  return (
    <>
      <PageHeader title="Users" description="Leadsmatics accounts are managed here, separately from WorkTrack. Deactivating a user ends their sessions immediately." actions={<>{canGrantAdmin && adminRole && <Button variant="secondary" onClick={() => setCreate({ ...blank, password: tempPassword(), roleIds: [adminRole.id] })}><ShieldCheck />Add administrator</Button>}<Button onClick={() => setCreate({ ...blank, password: tempPassword() })}><Plus />Add user</Button></>} />
      <DataTable
        storageKey="users"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        onPageChange={setPage}
        onRowClick={openEdit}
        toolbar={
          <>
            <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, email or employee code" />
            <Select value={roleId} onChange={(e) => { setRoleId(e.target.value); setPage(1); }} className="h-8 w-52 text-[13px]" aria-label="Role"><option value="">All roles</option>{roles?.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
            <Select value={active} onChange={(e) => { setActive(e.target.value); setPage(1); }} className="h-8 w-32 text-[13px]" aria-label="Status"><option value="true">Active</option><option value="false">Deactivated</option><option value="">All</option></Select>
          </>
        }
        columns={[
          { header: 'Name', id: 'name', cell: ({ row: { original: u } }) => <div><p className="font-medium text-slate-900">{u.fullName}</p><p className="text-xs text-slate-500">{u.email}</p></div> },
          { header: 'Employee code', id: 'code', cell: ({ row }) => <span className="font-mono text-xs">{row.original.employeeCode}</span> },
          { header: 'Roles', id: 'roles', cell: ({ row }) => <div className="flex flex-wrap gap-1">{row.original.roles.map((r: any) => r.id === adminRole?.id ? <Badge key={r.id} tone="violet"><ShieldCheck className="h-3 w-3" />Administrator</Badge> : <Badge key={r.id} tone="brand">{r.name}</Badge>)}</div> },
          { header: 'Department', accessorKey: 'department' },
          { header: 'Teams', id: 'teams', cell: ({ row }) => row.original.teams.map((t: any) => t.name).join(', ') || '—' },
          { header: 'Status', id: 'status', cell: ({ row: { original: u } }) => !u.isActive ? <Badge tone="red">Deactivated</Badge> : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <Badge tone="amber"><Lock className="h-3 w-3" />Locked</Badge> : <Badge tone="green">Active</Badge> },
          { header: 'Last sign-in', id: 'last', cell: ({ row }) => <span className="text-xs">{fmtDateTime(row.original.lastLoginAt)}</span> },
        ]}
      />
      <Dialog open={!!create} onOpenChange={(v) => !v && setCreate(null)}>
        <DialogContent title="Add user" description="They sign in with this password and can change it any time in their Profile." className="max-w-xl" footer={<><Button variant="secondary" onClick={() => setCreate(null)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending} disabled={!create?.email || !create?.fullName || !create?.employeeCode || !create?.roleIds.length || (create?.password.length ?? 0) < 12}>Create user</Button></>}>
          {create && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" required><Input value={create.fullName} onChange={(e) => setCreate({ ...create, fullName: e.target.value })} /></Field>
                <Field label="Work email" required><Input type="email" value={create.email} onChange={(e) => setCreate({ ...create, email: e.target.value })} /></Field>
                <Field label="Employee code" required><Input value={create.employeeCode} onChange={(e) => setCreate({ ...create, employeeCode: e.target.value })} /></Field>
                <Field label="Department"><Select value={create.departmentId} onChange={(e) => setCreate({ ...create, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
                <Field label="Password" hint="At least 12 characters. Generated for you; you can type your own. Shown once after creating." className="sm:col-span-2"><div className="flex gap-2"><div className="flex-1"><PasswordInput value={create.password} onChange={(e) => setCreate({ ...create, password: e.target.value })} className="font-mono" autoComplete="new-password" /></div><Button type="button" variant="secondary" onClick={() => setCreate({ ...create, password: tempPassword() })} title="Generate a new password"><RefreshCw /></Button></div></Field>
              </div>
              <Field label="Roles" required><RoleChecks value={create.roleIds} onChange={(v) => setCreate({ ...create, roleIds: v })} /></Field>
              <Field label="Teams"><TeamChecks value={create.teamIds} onChange={(v) => setCreate({ ...create, teamIds: v })} /></Field>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        <SheetContent title={edit?.fullName ?? 'User'} description={edit?.email} footer={<><Button variant="secondary" onClick={() => { setEdit(null); setNewPw(''); }}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save changes</Button></>}>
          {edit && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name"><Input value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} /></Field>
                <Field label="Employee code"><Input value={edit.employeeCode} onChange={(e) => setEdit({ ...edit, employeeCode: e.target.value })} /></Field>
                <Field label="Department" className="sm:col-span-2"><Select value={edit.departmentId} onChange={(e) => setEdit({ ...edit, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
              </div>
              <Field label="Roles"><RoleChecks value={edit.roleIds} onChange={(v) => setEdit({ ...edit, roleIds: v })} /></Field>
              <Field label="Teams"><TeamChecks value={edit.teamIds} onChange={(v) => setEdit({ ...edit, teamIds: v })} /></Field>
              <Switch label={edit.isActive ? 'Active' : 'Deactivated'} checked={edit.isActive} disabled={edit.id === me.id} onChange={(v) => setEdit({ ...edit, isActive: v })} />
              {!edit.isActive && <Notice tone="red"><UserX className="mr-1 inline h-4 w-4" />Saving ends every session for this user.</Notice>}
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                {edit.lockedUntil && <Button variant="secondary" onClick={() => unlock.mutate(edit.id)}><Unlock />Unlock account</Button>}
              </div>
              <div className="space-y-2 rounded-lg border border-slate-200 p-4">
                <p className="flex items-center gap-1.5 text-sm font-medium"><KeyRound className="h-4 w-4" />Set a new password</p>
                <p className="text-xs text-slate-500">At least 12 characters. The user is signed out everywhere and signs in with this password; they can change it later in their Profile.</p>
                <PasswordInput value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="Type a password or generate one" className="font-mono" autoComplete="new-password" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setNewPw(tempPassword())}><RefreshCw />Generate</Button>
                  <Button size="sm" onClick={() => reset.mutate({ u: edit, pw: newPw })} loading={reset.isPending} disabled={newPw.length < 12}>Set password</Button>
                  {newPw && newPw.length < 12 && <span className="self-center text-xs text-amber-600">{12 - newPw.length} more characters needed</span>}
                </div>
              </div>
              <p className="text-xs text-slate-500">Last sign-in {fmtDateTime(edit.lastLoginAt)} · created {fmtDateTime(edit.createdAt)}</p>
            </div>
          )}
        </SheetContent>
      </Dialog>
      <Dialog open={!!issued} onOpenChange={(v) => !v && setIssued(null)}>
        <DialogContent title="Password set" description="Share it with the user securely. It is not shown again. They can change it later in Profile > Change password." footer={<Button onClick={() => setIssued(null)}>Done</Button>}>
          <p className="text-sm">{issued?.email}</p>
          <p className="mt-2 select-all rounded-md bg-slate-100 px-3 py-2 font-mono text-sm">{issued?.password}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
