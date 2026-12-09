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
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate } from '@/lib/format';

export default function FormatsPage() {
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['delivery-schemas'], queryFn: () => api.get('/delivery-schemas') });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', clientId: '', fromSchemaId: '', isTemplate: false });
  const create = useMutation({
    mutationFn: () => api.post('/delivery-schemas', { ...f, clientId: f.clientId || null, fromSchemaId: f.fromSchemaId || null }),
    onSuccess: (r) => { toast.success('Format created'); qc.invalidateQueries({ queryKey: ['delivery-schemas'] }); router.push(`/delivery/formats/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Delivery formats" description="The exact columns, names, order and formatting each client expects. Templates are copied, never edited in place." actions={can('delivery_schema.manage') && <Button onClick={() => setOpen(true)}><Plus />New format</Button>} />
      <DataTable
        storageKey="formats"
        loading={isLoading}
        data={data}
        onRowClick={(s: any) => router.push(`/delivery/formats/${s.id}`)}
        columns={[
          { header: 'Format', id: 'name', cell: ({ row: { original: s } }) => <span className="font-medium text-slate-900">{s.name} {s.isTemplate && <Badge tone="brand">Template</Badge>}</span> },
          { header: 'Client', id: 'client', cell: ({ row }) => row.original.client ?? 'Any' },
          { header: 'Active version', id: 'active', cell: ({ row }) => (row.original.activeVersionNo ? `v${row.original.activeVersionNo}` : <Badge tone="amber">Draft only</Badge>) },
          { header: 'Latest', id: 'latest', cell: ({ row }) => `v${row.original.latestVersion ?? 0}` },
          { header: 'Campaigns using it', id: 'campaigns', cell: ({ row }) => row.original.campaignCount },
          { header: 'Created', id: 'created', cell: ({ row }) => fmtDate(row.original.createdAt) },
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New delivery format" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={f.name.length < 2}>Create</Button></>}>
          <div className="space-y-4">
            <Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Acme — CS weekly file" /></Field>
            <Field label="Start from"><Select value={f.fromSchemaId} onChange={(e) => setF({ ...f, fromSchemaId: e.target.value })}><option value="">Blank format</option>{data?.map((s: any) => <option key={s.id} value={s.id}>{s.name}{s.isTemplate ? ' (template)' : ''}</option>)}</Select></Field>
            <Field label="Client"><Select value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}><option value="">Not client-specific</option>{clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Checkbox label="Save as a reusable template" checked={f.isTemplate} onChange={(e) => setF({ ...f, isTemplate: e.target.checked })} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
