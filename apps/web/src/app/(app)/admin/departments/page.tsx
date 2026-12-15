'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';

/** The operational departments, with the people, roles and teams in each. */
export default function DepartmentsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const [name, setName] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => api.post('/admin/departments', { name }),
    onSuccess: () => { toast.success('Department added'); setName(null); qc.invalidateQueries({ queryKey: ['departments'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Departments" description="Roles, teams and people each belong to a department. Counts are active users, roles and active teams." actions={can('admin.settings.manage') && <Button onClick={() => setName('')}><Plus />New department</Button>} />
      <DataTable
        storageKey="departments"
        loading={isLoading}
        data={data}
        columns={[
          { header: 'Department', id: 'name', cell: ({ row }) => <span className="font-medium text-slate-900">{row.original.name}</span> },
          { header: 'People', id: 'users', cell: ({ row }) => <a className="hover:underline" href={`/admin/users`}>{row.original.users}</a> },
          { header: 'Roles', id: 'roles', cell: ({ row }) => row.original.roles },
          { header: 'Teams', id: 'teams', cell: ({ row }) => row.original.teams },
        ]}
      />
      <Dialog open={name !== null} onOpenChange={(v) => !v && setName(null)}>
        <DialogContent title="New department" footer={<><Button variant="secondary" onClick={() => setName(null)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending} disabled={(name ?? '').trim().length < 2}>Add</Button></>}>
          <Field label="Name" required><Input value={name ?? ''} onChange={(e) => setName(e.target.value)} /></Field>
        </DialogContent>
      </Dialog>
    </>
  );
}
