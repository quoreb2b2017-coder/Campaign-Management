'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldBan, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { FileDrop } from '@/components/file-drop';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber } from '@/lib/format';

export default function SuppressionsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['suppressions'], queryFn: () => api.get('/suppressions') });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const [one, setOne] = useState({ value: '', clientId: '', reason: '' });
  const [bulk, setBulk] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [bulkClient, setBulkClient] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['suppressions'] });
  const add = useMutation({ mutationFn: () => api.post('/suppressions', { ...one, clientId: one.clientId || null }), onSuccess: () => { toast.success('Added to the suppression vault'); setOne({ value: '', clientId: '', reason: '' }); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const upload = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); if (bulkClient) fd.append('clientId', bulkClient); return api.upload('/suppressions/import', fd); },
    onSuccess: (r) => { toast.success(`${fmtNumber(r.added)} entries added; ${fmtNumber(r.leadsClosed)} in-flight leads closed`); setBulk(false); setFile(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/suppressions/${id}`), onSuccess: () => { toast.success('Removed from the suppression list'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <>
      <PageHeader title="Suppression vault" description="Emails and domains that must never be called or delivered. Global entries apply to every client; client entries to that client only." actions={<Button onClick={() => setBulk(true)}><Upload />Upload list</Button>} />
      <Notice tone="blue" className="mb-4">Emails are stored only as SHA-256 hashes, never in plain text. Checks run at import and again at final validation and batch release.</Notice>
      <div className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
        <Field label="Email or domain" className="min-w-[260px] flex-1"><Input value={one.value} onChange={(e) => setOne({ ...one, value: e.target.value })} placeholder="jane@company.com or company.com" /></Field>
        <Field label="Applies to"><Select value={one.clientId} onChange={(e) => setOne({ ...one, clientId: e.target.value })} className="w-56"><option value="">All clients (global)</option>{clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Reason"><Input value={one.reason} onChange={(e) => setOne({ ...one, reason: e.target.value })} className="w-56" /></Field>
        <Button onClick={() => add.mutate()} loading={add.isPending} disabled={one.value.length < 3}><Plus />Add</Button>
      </div>
      <DataTable
        storageKey="suppressions"
        loading={isLoading}
        data={data?.items}
        emptyTitle="The vault is empty"
        columns={[
          { header: 'Type', id: 'kind', cell: ({ row }) => <Badge tone={row.original.kind === 'email' ? 'blue' : 'violet'}>{row.original.kind}</Badge> },
          { header: 'Value', id: 'value', cell: ({ row }) => <span className="font-mono text-xs">{row.original.value}</span> },
          { header: 'Scope', id: 'client', cell: ({ row }) => row.original.client ?? <span className="flex items-center gap-1"><ShieldBan className="h-3.5 w-3.5" />Global</span> },
          { header: 'Reason', accessorKey: 'reason' },
          { header: 'Added by', accessorKey: 'createdBy' },
          { header: 'Added', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
          ...(can('admin.settings.manage') ? [{ header: '', id: 'del', cell: ({ row }: any) => <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => remove.mutate(row.original.id)}><Trash2 /></Button> }] : []),
        ]}
      />
      <Dialog open={bulk} onOpenChange={setBulk}>
        <DialogContent title="Upload suppression list" description="CSV or XLSX. Every cell that looks like an email or domain is added." footer={<><Button variant="secondary" onClick={() => setBulk(false)}>Cancel</Button><Button onClick={() => upload.mutate()} disabled={!file} loading={upload.isPending}><Upload />Upload</Button></>}>
          <div className="space-y-4">
            <FileDrop file={file} onFile={setFile} accept=".csv,.xlsx" />
            <Field label="Applies to"><Select value={bulkClient} onChange={(e) => setBulkClient(e.target.value)}><option value="">All clients (global)</option>{clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Notice tone="amber">Leads already in progress for matching contacts are closed as “suppressed”.</Notice>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
