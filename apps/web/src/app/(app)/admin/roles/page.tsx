'use client';

import { PermissionDef, PERMISSIONS, SCOPE_LABELS, Scope } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Columns2, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { useUrlState } from '@/lib/hooks';

const ALL = PERMISSIONS as readonly PermissionDef[];
const SHORT: Record<Scope, string> = { own: 'Own', team: 'Team', campaign: 'Campaign', global: 'All' };

/** Roles list, the full permission matrix (roles × permissions with scope) and side-by-side comparison. */
export default function RolesPage() {
  const router = useRouter();
  const can = useCan();
  const manage = can('admin.roles.manage');
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'roles');
  const { data, isLoading } = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/admin/roles') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', description: '', cloneFromRoleId: '', departmentId: '' });
  const [cmp, setCmp] = useState<[string, string]>(['', '']);
  const create = useMutation({
    mutationFn: () => api.post('/admin/roles', { ...f, cloneFromRoleId: f.cloneFromRoleId || undefined, departmentId: f.departmentId || null }),
    onSuccess: (r) => { toast.success('Role created'); qc.invalidateQueries({ queryKey: ['roles'] }); router.push(`/admin/roles/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const matrixRoles: any[] = data ?? [];
  const compared = useMemo(() => cmp.map((id) => matrixRoles.find((r) => r.id === id)), [cmp, matrixRoles]);

  return (
    <>
      <PageHeader title="Roles & permissions" description="What each role can and cannot do, by actual grants and scope. Default roles cannot be deleted; clone one to make a variant." actions={manage && <Button onClick={() => setOpen(true)}><Plus />New role</Button>} />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'roles' ? null : v })} className="mb-4">
        <TabsList>
          <TabsTrigger value="roles" count={matrixRoles.length}>Roles</TabsTrigger>
          <TabsTrigger value="matrix">Permission matrix</TabsTrigger>
          <TabsTrigger value="compare">Compare roles</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'roles' && (
        <DataTable
          storageKey="roles-v2"
          loading={isLoading}
          data={data}
          onRowClick={(r: any) => router.push(`/admin/roles/${r.id}`)}
          columns={[
            { header: 'Role', id: 'name', enableHiding: false, cell: ({ row: { original: r } }) => <div className="min-w-[220px]"><p className="font-medium text-slate-900">{r.name} {r.isSystem ? <Badge>Default</Badge> : <Badge tone="brand">Custom</Badge>}</p><p className="font-mono text-2xs text-slate-400">{r.key ?? 'custom'}</p><p className="text-xs text-slate-500">{r.description}</p></div> },
            { header: 'Department', id: 'dept', cell: ({ row }) => row.original.department ?? <span className="text-slate-400">—</span> },
            { header: 'Data scope', id: 'scope', cell: ({ row: { original: r } }) => <div className="text-xs">{r.dataScope ?? '—'}<div className="mt-0.5 flex flex-wrap gap-1">{Object.entries(r.scopes).map(([k, v]) => <span key={k} className="text-2xs text-slate-500">{k.split('.')[0]}: {SHORT[v as Scope]}</span>)}</div></div> },
            { header: 'Users', id: 'users', cell: ({ row }) => row.original.userCount },
            { header: 'Permissions', id: 'perms', cell: ({ row }) => row.original.permissionCount },
            { header: 'Sensitive', id: 'sens', cell: ({ row }) => row.original.sensitive.length ? <Badge tone="red">{row.original.sensitive.length}</Badge> : '—' },
            { header: 'Approval rights', id: 'appr', cell: ({ row }) => <div className="flex max-w-xs flex-wrap gap-1">{row.original.approvals.map((k: string) => <Badge key={k} tone="brand">{ALL.find((p) => p.key === k)?.label.split(' (')[0] ?? k}</Badge>)}</div> },
            { header: 'Built-in conflicts', id: 'conf', cell: ({ row }) => row.original.conflicts.length ? <span className="flex items-center gap-1 text-xs text-amber-700" title={row.original.conflicts.join('\n')}><AlertTriangle className="h-3.5 w-3.5" />{row.original.conflicts.length}</span> : '—' },
          ]}
        />
      )}

      {tab === 'matrix' && (
        <Card className="overflow-x-auto">
          <table className="text-[12px]">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>
                <th className="sticky left-0 z-10 min-w-[260px] bg-slate-50 px-3 py-2 text-left font-medium">Permission</th>
                {matrixRoles.map((r) => <th key={r.id} className="px-1 py-2 align-bottom font-medium"><button onClick={() => router.push(`/admin/roles/${r.id}`)} className="h-32 whitespace-nowrap text-left hover:text-brand-700 [writing-mode:vertical-rl] rotate-180">{r.name}</button></th>)}
              </tr>
            </thead>
            <tbody>
              {[...new Set(ALL.map((p) => p.module))].map((m) => (
                <Fragment key={m}>
                  <tr><td colSpan={matrixRoles.length + 1} className="sticky left-0 bg-white px-3 pb-1 pt-3 text-2xs font-semibold uppercase tracking-wide text-slate-500">{m}</td></tr>
                  {ALL.filter((p) => p.module === m).map((p) => (
                    <tr key={p.key} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="sticky left-0 bg-white px-3 py-1.5">{p.label}{p.sensitive && <span className="ml-1 text-red-600" title="Sensitive">●</span>}{p.approval && <span className="ml-1 text-brand-600" title="Approval right">◆</span>}<span className="block font-mono text-2xs text-slate-400">{p.key}</span></td>
                      {matrixRoles.map((r) => {
                        const g = r.grants.find((x: any) => x.key === p.key);
                        return <td key={r.id} className="px-1 py-1.5 text-center">{g ? <span title={SCOPE_LABELS[g.scope as Scope]} className={`inline-block min-w-[40px] rounded px-1 py-0.5 text-2xs font-medium ${g.scope === 'global' ? 'bg-brand-100 text-brand-800' : 'bg-emerald-100 text-emerald-800'}`}>{p.scoped ? SHORT[g.scope as Scope] : '✓'}</span> : <span className="text-slate-300">·</span>}</td>;
                      })}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="px-3 py-2 text-2xs text-slate-500">● sensitive data or administration · ◆ approval authority · scoped permissions show their scope (Own, Team, Campaign, All)</p>
        </Card>
      )}

      {tab === 'compare' && (
        <Card>
          <CardHeader title="Compare two roles" description="Every permission either role holds, with each role's scope" />
          <div className="flex flex-wrap gap-3 px-4 pb-3">
            {[0, 1].map((i) => (
              <Select key={i} value={cmp[i]} onChange={(e) => setCmp(i === 0 ? [e.target.value, cmp[1]] : [cmp[0], e.target.value])} className="w-64" aria-label={`Role ${i + 1}`}>
                <option value="">Choose a role</option>{matrixRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            ))}
          </div>
          {compared[0] && compared[1] ? (
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2 text-left font-medium">Permission</th><th className="px-4 py-2 text-left font-medium">{compared[0].name}</th><th className="px-4 py-2 text-left font-medium">{compared[1].name}</th></tr></thead>
              <tbody>{ALL.filter((p) => compared.some((r) => r.grants.some((g: any) => g.key === p.key))).map((p) => {
                const [a, b] = compared.map((r) => r.grants.find((g: any) => g.key === p.key));
                const differs = !a || !b || a.scope !== b.scope;
                return (
                  <tr key={p.key} className={`border-t border-slate-100 ${differs ? 'bg-amber-50/60' : ''}`}>
                    <td className="px-4 py-1.5">{p.label} <span className="font-mono text-2xs text-slate-400">{p.key}</span></td>
                    {[a, b].map((g, i) => <td key={i} className="px-4 py-1.5 text-xs">{g ? (p.scoped ? SCOPE_LABELS[g.scope as Scope] : 'Yes') : <span className="text-slate-400">—</span>}</td>)}
                  </tr>
                );
              })}</tbody>
            </table>
          ) : <p className="flex items-center gap-2 px-4 pb-4 text-sm text-slate-500"><Columns2 className="h-4 w-4" />Choose two roles.</p>}
        </Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New role" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={f.name.length < 2}>Create</Button></>}>
          <div className="space-y-4">
            <Field label="Role name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Department"><Select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
            <Field label="Start from"><Select value={f.cloneFromRoleId} onChange={(e) => setF({ ...f, cloneFromRoleId: e.target.value })}><option value="">No permissions</option>{data?.map((r: any) => <option key={r.id} value={r.id}>Copy of {r.name}</option>)}</Select></Field>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
