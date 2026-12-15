'use client';

import { PermissionDef, PERMISSIONS, Scope, SCOPE_LABELS, SCOPES } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useCan } from '@/lib/auth';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';

const ALL = PERMISSIONS as readonly PermissionDef[];
const MODULES = [...new Set(ALL.map((p) => p.module))];

export default function RoleEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: r } = useQuery({ queryKey: ['role', id], queryFn: () => api.get(`/admin/roles/${id}`) });
  const [grants, setGrants] = useState<Record<string, Scope>>({});
  const [dirty, setDirty] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const can = useCan();
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const setDept = useMutation({ mutationFn: (departmentId: string) => api.patch(`/admin/roles/${id}`, { departmentId: departmentId || null }), onSuccess: () => { toast.success('Department saved'); qc.invalidateQueries({ queryKey: ['role', id] }); qc.invalidateQueries({ queryKey: ['roles'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const diff = useMemo(() => {
    const before: Record<string, Scope> = Object.fromEntries((r?.grants ?? []).map((g: any) => [g.key, g.scope]));
    const added = Object.keys(grants).filter((k) => !before[k]);
    const removed = Object.keys(before).filter((k) => !grants[k]);
    const changed = Object.keys(grants).filter((k) => before[k] && before[k] !== grants[k]);
    return { added, removed, changed, before };
  }, [grants, r]);
  useEffect(() => { if (r) { setGrants(Object.fromEntries(r.grants.map((g: any) => [g.key, g.scope]))); setDirty(false); } }, [r]);
  const count = useMemo(() => Object.keys(grants).length, [grants]);
  const save = useMutation({
    mutationFn: () => api.put(`/admin/roles/${id}/permissions`, { grants: Object.entries(grants).map(([key, scope]) => ({ key, scope })) }),
    onSuccess: (res: any) => { toast.success(`Permissions saved. ${res?.affectedUsers ?? 0} holder(s) get them on their next request.`); setDirty(false); setReviewing(false); qc.invalidateQueries({ queryKey: ['role', id] }); qc.invalidateQueries({ queryKey: ['roles'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/roles/${id}`), onSuccess: () => { toast.success('Role deleted'); router.push('/admin/roles'); }, onError: (e) => toast.error(errorMessage(e)) });
  if (!r) return <Skeleton className="h-96" />;
  const toggle = (key: string, on: boolean) => { const g = { ...grants }; if (on) g[key] = 'global'; else delete g[key]; setGrants(g); setDirty(true); };
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Roles & permissions', href: '/admin/roles' }, { label: r.name }]}
        title={r.name}
        description={r.description}
        meta={<>{r.isSystem && <Badge>Default role</Badge>}<span className="font-mono text-xs">{r.key ?? 'custom'}</span><span>{count} permissions · {r.members.length} member(s)</span>{r.dataScope && <span>Scope: {r.dataScope}</span>}</>}
        actions={<>
          <Select value={r.departmentId ?? ''} onChange={(e) => setDept.mutate(e.target.value)} disabled={!can('admin.roles.manage')} className="h-9 w-56" aria-label="Department"><option value="">No department</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          {can('admin.roles.manage') && r.defaultGrants && <Button variant="secondary" onClick={() => { setGrants(Object.fromEntries(r.defaultGrants.map((g: any) => [g.key, g.scope]))); setDirty(true); }}><RotateCcw />Load default grants</Button>}
          {can('admin.roles.manage') && !r.isSystem && <Button variant="secondary" onClick={() => del.mutate()} loading={del.isPending}><Trash2 />Delete role</Button>}
          {can('admin.roles.manage') && <Button onClick={() => setReviewing(true)} disabled={!dirty}><Save />Review and save</Button>}
        </>}
      />
      <Notice tone="blue" className="mb-4">Every permission is enforced by the API. Scope decides which records a scoped permission reaches: own or assigned records, own team, own (and assigned) campaigns and clients, or everything.</Notice>
      {r.heldByMe && <Notice tone="amber" className="mb-4">You hold this role, so you can remove permissions from it but not add any; another role administrator must widen it.</Notice>}
      {(r.restrictions?.length > 0 || r.conflicts?.length > 0) && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          {r.restrictions?.length > 0 && <Card><CardHeader title="Cannot do" /><ul className="list-disc space-y-1 px-8 pb-4 text-sm text-slate-700">{r.restrictions.map((x: string) => <li key={x}>{x}</li>)}</ul></Card>}
          {r.conflicts?.length > 0 && <Card><CardHeader title="Built-in separation-of-duties overlaps" description="Workflow checks still stop one person acting twice on a record" /><ul className="space-y-1 px-4 pb-4 text-sm text-amber-800">{r.conflicts.map((x: string) => <li key={x} className="flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />{x}</li>)}</ul></Card>}
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-4">
          {MODULES.map((m) => (
            <Card key={m}>
              <CardHeader title={m} />
              <ul className="divide-y divide-slate-100">
                {ALL.filter((p) => p.module === m).map((p) => (
                  <li key={p.key} className="flex items-center gap-3 px-4 py-2">
                    <input type="checkbox" id={p.key} className="h-4 w-4 accent-brand-600" checked={!!grants[p.key]} disabled={!can('admin.roles.manage')} onChange={(e) => toggle(p.key, e.target.checked)} />
                    <label htmlFor={p.key} className="flex-1 cursor-pointer text-sm"><span className="text-slate-900">{p.label}</span> <span className="font-mono text-2xs text-slate-400">{p.key}</span>{p.sensitive && <Badge tone="red" className="ml-2">sensitive</Badge>}{p.approval && <Badge tone="brand" className="ml-1">approval</Badge>}{r.defaultGrants && !!grants[p.key] !== r.defaultGrants.some((g: any) => g.key === p.key) && <Badge tone="amber" className="ml-1">differs from default</Badge>}</label>
                    {p.scoped && grants[p.key] && (
                      <Select value={grants[p.key]} onChange={(e) => { setGrants({ ...grants, [p.key]: e.target.value as Scope }); setDirty(true); }} className="h-8 w-56 text-xs" aria-label="Scope">
                        {SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}
                      </Select>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
        <Card className="self-start">
          <CardHeader title="Members" />
          <ul className="divide-y divide-slate-100 text-sm">
            {r.members.length ? r.members.map((u: any) => <li key={u.id} className="px-4 py-2">{can('admin.users.manage') ? <a href={`/admin/users/${u.id}`} className="text-brand-700 hover:underline">{u.fullName}</a> : u.fullName}{!u.isActive && <Badge className="ml-1">inactive</Badge>}<p className="text-xs text-slate-500">{u.email}</p></li>) : <li className="px-4 py-3 text-slate-500">Nobody holds this role</li>}
          </ul>
        </Card>
      </div>
      <Dialog open={reviewing} onOpenChange={setReviewing}>
        <DialogContent title={`Review changes to ${r.name}`} description={`${r.members.filter((m: any) => m.isActive).length} active holder(s) get these changes on their next request.`} className="max-w-xl" footer={<><Button variant="secondary" onClick={() => setReviewing(false)}>Back</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save permissions</Button></>}>
          <div className="space-y-3 text-sm">
            {[['Added', diff.added, 'text-emerald-700'], ['Removed', diff.removed, 'text-red-700'], ['Scope changed', diff.changed, 'text-amber-700']].map(([label, keys, tone]) => (keys as string[]).length > 0 && (
              <div key={label as string}><p className={`font-medium ${tone}`}>{label as string} ({(keys as string[]).length})</p>
                <ul className="mt-1 space-y-0.5">{(keys as string[]).map((k) => <li key={k} className="text-xs">{ALL.find((p) => p.key === k)?.label ?? k} <span className="font-mono text-slate-400">{k}</span>{label === 'Scope changed' ? ` — ${SCOPE_LABELS[diff.before[k]]} → ${SCOPE_LABELS[grants[k]]}` : grants[k] && ALL.find((p) => p.key === k)?.scoped ? ` — ${SCOPE_LABELS[grants[k]]}` : ''}</li>)}</ul>
              </div>
            ))}
            {!diff.added.length && !diff.removed.length && !diff.changed.length && <p className="text-slate-500">No changes.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
