'use client';

import { PermissionDef, PERMISSIONS, Scope, SCOPE_LABELS, SCOPES } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Trash2 } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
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
  useEffect(() => { if (r) { setGrants(Object.fromEntries(r.grants.map((g: any) => [g.key, g.scope]))); setDirty(false); } }, [r]);
  const count = useMemo(() => Object.keys(grants).length, [grants]);
  const save = useMutation({
    mutationFn: () => api.put(`/admin/roles/${id}/permissions`, { grants: Object.entries(grants).map(([key, scope]) => ({ key, scope })) }),
    onSuccess: () => { toast.success('Permissions saved. Holders get them on their next request.'); setDirty(false); qc.invalidateQueries({ queryKey: ['role', id] }); qc.invalidateQueries({ queryKey: ['roles'] }); },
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
        meta={<>{r.isSystem && <Badge>Default role</Badge>}<span>{count} permissions · {r.members.length} member(s)</span></>}
        actions={<>{!r.isSystem && <Button variant="secondary" onClick={() => del.mutate()} loading={del.isPending}><Trash2 />Delete role</Button>}<Button onClick={() => save.mutate()} disabled={!dirty} loading={save.isPending}><Save />Save permissions</Button></>}
      />
      <Notice tone="blue" className="mb-4">Every permission is enforced by the API. Scope decides which records a scoped permission reaches: own or assigned records, own team, own campaigns and clients, or everything.</Notice>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-4">
          {MODULES.map((m) => (
            <Card key={m}>
              <CardHeader title={m} />
              <ul className="divide-y divide-slate-100">
                {ALL.filter((p) => p.module === m).map((p) => (
                  <li key={p.key} className="flex items-center gap-3 px-4 py-2">
                    <input type="checkbox" id={p.key} className="h-4 w-4 accent-brand-600" checked={!!grants[p.key]} onChange={(e) => toggle(p.key, e.target.checked)} />
                    <label htmlFor={p.key} className="flex-1 cursor-pointer text-sm"><span className="text-slate-900">{p.label}</span> <span className="font-mono text-2xs text-slate-400">{p.key}</span></label>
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
            {r.members.length ? r.members.map((u: any) => <li key={u.id} className="px-4 py-2">{u.fullName}<p className="text-xs text-slate-500">{u.email}</p></li>) : <li className="px-4 py-3 text-slate-500">Nobody holds this role</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}
