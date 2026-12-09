'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { DataTable, SearchInput } from '@/components/data-table';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, SheetContent } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/form';
import { DefinitionList, Notice } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { fmtDateTime, fmtNumber } from '@/lib/format';
import { useDirectory } from '@/lib/hooks';

const ENTITY_TYPES = ['user', 'role', 'team', 'tenant', 'client', 'insertion_order', 'campaign', 'lead', 'allocation', 'delivery_schema', 'delivery_batch', 'document', 'suppression', 'import_job'];

export default function AuditPage() {
  const [f, setF] = useState({ q: '', action: '', entityType: '', actorId: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<any>(null);
  const { data: people } = useDirectory();
  const { data, isLoading } = useQuery({ queryKey: ['audit', f, page], queryFn: () => api.get(`/admin/audit${qs({ ...f, page, pageSize: 50 })}`), placeholderData: (p) => p });
  const verify = useMutation({ mutationFn: () => api.get('/admin/audit/verify'), meta: { silent: true } }); // result and errors are shown inline
  const upd = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setPage(1); };
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Append-only and hash-chained: each row stores the hash of the one before it, so an edited or deleted row breaks the chain."
        actions={<Button variant="secondary" onClick={() => verify.mutate()} loading={verify.isPending}><ShieldCheck />Verify chain</Button>}
      />
      {verify.data && (verify.data.valid
        ? <Notice tone="green" className="mb-4"><ShieldCheck className="mr-1 inline h-4 w-4" />Chain intact. {fmtNumber(verify.data.checked)} rows checked; last hash <span className="font-mono text-xs">{verify.data.lastHash?.slice(0, 16)}…</span></Notice>
        : <Notice tone="red" className="mb-4"><ShieldAlert className="mr-1 inline h-4 w-4" />Chain broken at row {verify.data.brokenAtId}. Treat the log after that point as tampered and restore from backup for comparison.</Notice>)}
      {verify.error && <Notice tone="red" className="mb-4">{errorMessage(verify.error)}</Notice>}
      <DataTable
        storageKey="audit"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={50}
        onPageChange={setPage}
        onRowClick={setOpen}
        toolbar={
          <>
            <SearchInput value={f.q} onChange={(v) => upd({ q: v })} placeholder="Search summaries" />
            <Input value={f.action} onChange={(e) => upd({ action: e.target.value })} placeholder="Action prefix, e.g. lead." className="h-8 w-48 text-[13px]" aria-label="Action" />
            <Select value={f.entityType} onChange={(e) => upd({ entityType: e.target.value })} className="h-8 w-40 text-[13px]" aria-label="Entity"><option value="">All entities</option>{ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>
            <Select value={f.actorId} onChange={(e) => upd({ actorId: e.target.value })} className="h-8 w-44 text-[13px]" aria-label="Actor"><option value="">Anyone</option>{people?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>
            <Input type="date" value={f.from} onChange={(e) => upd({ from: e.target.value })} className="h-8 w-36 text-[13px]" aria-label="From" />
            <Input type="date" value={f.to} onChange={(e) => upd({ to: e.target.value })} className="h-8 w-36 text-[13px]" aria-label="To" />
          </>
        }
        columns={[
          { header: 'When', id: 'when', cell: ({ row }) => <span className="whitespace-nowrap text-xs">{fmtDateTime(row.original.occurredAt)}</span> },
          { header: 'Actor', id: 'actor', cell: ({ row }) => row.original.actor ?? <span className="text-slate-400">System</span> },
          { header: 'Action', id: 'action', cell: ({ row }) => <Badge tone="brand" className="font-mono">{row.original.action}</Badge> },
          { header: 'Entity', id: 'entity', cell: ({ row }) => <span className="text-xs">{row.original.entityType}</span> },
          { header: 'Summary', accessorKey: 'summary', cell: ({ getValue }) => <span className="line-clamp-1">{(getValue() as string) ?? '—'}</span> },
          { header: 'IP', accessorKey: 'ip', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) ?? '—'}</span> },
        ]}
      />
      <Dialog open={!!open} onOpenChange={(v) => !v && setOpen(null)}>
        <SheetContent title={open?.action ?? 'Event'} description={fmtDateTime(open?.occurredAt)}>
          {open && (
            <div className="space-y-4">
              <DefinitionList items={[['Actor', open.actor ?? 'System'], ['Entity', `${open.entityType} · ${open.entityId ?? '—'}`], ['IP', open.ip ?? '—'], ['Summary', open.summary ?? '—']]} />
              {open.before && <div><p className="mb-1 text-xs font-medium text-slate-500">Before</p><pre className="max-h-64 overflow-auto rounded-md bg-slate-50 p-3 text-xs">{JSON.stringify(open.before, null, 2)}</pre></div>}
              {open.after && <div><p className="mb-1 text-xs font-medium text-slate-500">After</p><pre className="max-h-64 overflow-auto rounded-md bg-slate-50 p-3 text-xs">{JSON.stringify(open.after, null, 2)}</pre></div>}
            </div>
          )}
        </SheetContent>
      </Dialog>
    </>
  );
}
