'use client';

import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/form';
import { api } from '@/lib/api';

/** Role checkboxes grouped by department, with each role's data scope so the choice is made on what it grants. */
export function RolePicker({ roles, value, onChange }: { roles?: any[]; value: string[]; onChange: (v: string[]) => void }) {
  const groups = new Map<string, any[]>();
  for (const r of roles ?? []) groups.set(r.department ?? 'Custom roles', [...(groups.get(r.department ?? 'Custom roles') ?? []), r]);
  return (
    <div className="max-h-72 space-y-3 overflow-y-auto rounded-md border border-slate-200 p-3">
      {[...groups.entries()].map(([dept, list]) => (
        <div key={dept}>
          <p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-slate-500">{dept}</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {list.map((r) => (
              <label key={r.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={value.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />
                <span>
                  {r.name}
                  {r.key === 'super_admin' && <Badge tone="red" className="ml-1">restricted</Badge>}
                  {r.dataScope && <span className="block text-2xs text-slate-500">{r.dataScope}</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TeamPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { data: teams } = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/admin/teams') });
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {teams?.length ? teams.filter((t: any) => t.isActive || value.includes(t.id)).map((t: any) => <Checkbox key={t.id} label={`${t.name}${t.leader ? ` (lead: ${t.leader})` : ''}`} checked={value.includes(t.id)} onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />) : <span className="text-xs text-slate-500">No teams yet</span>}
    </div>
  );
}

/** Temporary password for a new or reset account (shown once; the user must change it at first sign-in). */
export function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const arr = new Uint32Array(14);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('') + '#7';
}
