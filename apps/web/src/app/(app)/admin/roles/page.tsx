'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { api, errorMessage } from '@/lib/api';

export default function RolesPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/admin/roles') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', description: '', cloneFromRoleId: '' });
  const create = useMutation({
    mutationFn: () => api.post('/admin/roles', { ...f, cloneFromRoleId: f.cloneFromRoleId || undefined }),
    onSuccess: (r) => { toast.success('Role created'); qc.invalidateQueries({ queryKey: ['roles'] }); router.push(`/admin/roles/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Roles & permissions" description="15 default roles from the Quore brief. Clone one to make a variant; default roles cannot be deleted." actions={<Button onClick={() => setOpen(true)}><Plus />New role</Button>} />
      <DataTable
        storageKey="roles"
        loading={isLoading}
        data={data}
        onRowClick={(r: any) => router.push(`/admin/roles/${r.id}`)}
        columns={[
          { header: 'Role', id: 'name', cell: ({ row: { original: r } }) => <div><p className="font-medium text-slate-900">{r.name} {r.isSystem && <Badge>Default</Badge>}</p><p className="text-xs text-slate-500">{r.description}</p></div> },
          { header: 'Permissions', id: 'perms', cell: ({ row }) => row.original.permissionCount },
          { header: 'Active users', id: 'users', cell: ({ row }) => row.original.userCount },
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New role" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={f.name.length < 2}>Create</Button></>}>
          <div className="space-y-4">
            <Field label="Role name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Start from"><Select value={f.cloneFromRoleId} onChange={(e) => setF({ ...f, cloneFromRoleId: e.target.value })}><option value="">No permissions</option>{data?.map((r: any) => <option key={r.id} value={r.id}>Copy of {r.name}</option>)}</Select></Field>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
