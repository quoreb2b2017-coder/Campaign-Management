'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { EMPTY_END_CLIENT, EndClientFormFields, endClientPayload } from '@/components/end-clients';
import { PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { useUrlState } from '@/lib/hooks';

export default function EndClientsPage() {
  const router = useRouter();
  const can = useCan();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const q = get('q');
  const status = get('status');
  const advertiserId = get('advertiserId');
  const industry = get('industry');
  const country = get('country');
  const page = Number(get('page', '1'));
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<any>(EMPTY_END_CLIENT);
  const [advertiser, setAdvertiser] = useState('');
  const [dup, setDup] = useState<{ id: string; message: string } | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['end-clients', q, status, advertiserId, industry, country, page], queryFn: () => api.get(`/end-clients${qs({ q, status, advertiserId, industry, country, page })}`), placeholderData: (p) => p });
  const { data: advertisers } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const create = useMutation({
    mutationFn: () => api.post('/end-clients', { ...endClientPayload(f), advertiserId: advertiser || null }),
    onSuccess: (r) => { toast.success(`End client ${r.code} created`); setOpen(false); setF(EMPTY_END_CLIENT); setAdvertiser(''); qc.invalidateQueries({ queryKey: ['end-clients'] }); router.push(`/end-clients/${r.id}`); },
    onError: (e) => (e instanceof ApiError && e.code === 'END_CLIENT_EXISTS' ? setDup({ id: (e.details as any).endClientId, message: e.message }) : toast.error(errorMessage(e))),
  });
  return (
    <>
      <PageHeader title="End clients (brands)" description="Companies whose products campaigns promote. One record per brand, shared by every advertiser that runs campaigns for it." actions={can('clients.manage') && <Button onClick={() => { setDup(null); setOpen(true); }}><Plus />New end client</Button>} />
      <DataTable
        storageKey="end-clients"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        onPageChange={(p) => set({ page: p })}
        onRowClick={(e: any) => router.push(`/end-clients/${e.id}`)}
        emptyTitle="No end clients match"
        toolbar={<>
          <SearchInput value={q} onChange={(v) => set({ q: v, page: null })} placeholder="Search name, code or domain" />
          <Select value={advertiserId} onChange={(e) => set({ advertiserId: e.target.value, page: null })} className="h-8 w-52 text-[13px]" aria-label="Advertiser">
            <option value="">All advertisers</option>
            {advertisers?.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
          <Input value={industry} onChange={(e) => set({ industry: e.target.value, page: null })} placeholder="Industry" className="h-8 w-36 text-[13px]" aria-label="Industry" />
          <Input value={country} onChange={(e) => set({ country: e.target.value, page: null })} placeholder="HQ country" className="h-8 w-36 text-[13px]" aria-label="Country" />
          <Select value={status} onChange={(e) => set({ status: e.target.value, page: null })} className="h-8 w-32 text-[13px]" aria-label="Status">
            <option value="">Any status</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </Select>
        </>}
        columns={[
          { header: 'End client', id: 'name', cell: ({ row: { original: e } }) => <div><p className="font-medium text-slate-900">{e.name}</p><p className="font-mono text-2xs text-slate-500">{e.code}</p></div>, enableHiding: false },
          { header: 'Domain', id: 'domain', cell: ({ row }) => row.original.rootDomain ?? '—' },
          { header: 'Industry', accessorKey: 'industry' },
          { header: 'HQ country', accessorKey: 'headquartersCountry' },
          { header: 'Advertisers', id: 'advertisers', cell: ({ row: { original: e } }) => <span title={e.advertisers ?? ''}>{e.advertiserCount}{e.advertisers ? <span className="ml-1 text-xs text-slate-500">· {e.advertisers}</span> : null}</span> },
          { header: 'Campaigns', accessorKey: 'campaignCount' },
          { header: 'Status', id: 'status', cell: ({ row }) => <StatusBadge value={row.original.status} /> },
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New end client" className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={(f.name ?? '').trim().length < 2}>Create end client</Button></>}>
          <div className="space-y-4">
            {dup && <Notice tone="amber"><p>{dup.message}</p><Button size="sm" className="mt-2" variant="secondary" onClick={() => router.push(`/end-clients/${dup.id}`)}>Open the existing brand</Button></Notice>}
            <EndClientFormFields f={f} setF={setF} hideStatus />
            <Select value={advertiser} onChange={(e) => setAdvertiser(e.target.value)} aria-label="Associate with advertiser">
              <option value="">Do not associate with an advertiser yet</option>
              {advertisers?.map((a: any) => <option key={a.id} value={a.id}>Associate with {a.name}</option>)}
            </Select>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
