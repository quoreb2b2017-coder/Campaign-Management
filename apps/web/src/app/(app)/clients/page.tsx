'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { ClientFormFields, clientPayload, EMPTY_CLIENT } from '@/components/client-form';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate } from '@/lib/format';

export default function ClientsPage() {
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<any>(EMPTY_CLIENT);
  const { data, isLoading } = useQuery({ queryKey: ['clients', q, page], queryFn: () => api.get(`/clients${qs({ q, page })}`), placeholderData: (p) => p });
  const create = useMutation({
    mutationFn: () => api.post('/clients', clientPayload(f)),
    onSuccess: (r) => { toast.success(`Advertiser ${r.code} created`); setOpen(false); setF(EMPTY_CLIENT); qc.invalidateQueries({ queryKey: ['clients'] }); qc.invalidateQueries({ queryKey: ['client-options'] }); router.push(`/clients/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Advertisers / Direct Clients" description="Companies and agencies that contract Quore. Brands they promote are managed as end clients." actions={can('clients.manage') && <Button onClick={() => setOpen(true)}><Plus />New advertiser</Button>} />
      <DataTable
        storageKey="advertisers"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        onPageChange={setPage}
        onRowClick={(c: any) => router.push(`/clients/${c.id}`)}
        toolbar={<SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name or code" />}
        columns={[
          { header: 'Advertiser', id: 'name', cell: ({ row: { original: c } }) => <div><p className="font-medium text-slate-900">{c.name}</p><p className="font-mono text-2xs text-slate-500">{c.code}</p></div> },
          { header: 'Industry', accessorKey: 'industry' },
          { header: 'Country', accessorKey: 'country' },
          { header: 'Account manager', accessorKey: 'accountManager' },
          { header: 'End clients', id: 'endClients', cell: ({ row }) => row.original.endClientCount },
          { header: 'Campaigns', id: 'campaigns', cell: ({ row }) => `${row.original.campaignCount} (${row.original.liveCount} live)` },
          { header: 'Status', id: 'status', cell: ({ row }) => <StatusBadge value={row.original.status} /> },
          { header: 'Since', id: 'since', cell: ({ row }) => fmtDate(row.original.createdAt) },
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New advertiser / direct client" className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={f.name.length < 2}>Create advertiser</Button></>}>
          <ClientFormFields f={f} setF={setF} />
        </DialogContent>
      </Dialog>
    </>
  );
}
