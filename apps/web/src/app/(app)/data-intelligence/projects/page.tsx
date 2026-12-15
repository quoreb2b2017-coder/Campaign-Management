'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, SearchInput } from '@/components/data-table';
import { DI } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtNumber, fmtRelative } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function ProjectsPage() {
  const can = useCan();
  const url = useUrlState();
  const router = useRouter();
  const qc = useQueryClient();
  const page = Number(url.get('page', '1'));
  const q = url.get('q');
  const status = url.get('status', 'active');
  const { data, isLoading } = useQuery({ queryKey: ['dice-projects', page, q, status], queryFn: () => api.get(`${DI}/projects${qs({ page, q, status, pageSize: 25 })}`) });
  const [open, setOpen] = useState(false);
  useEffect(() => { if (url.get('new') === '1' && can('data_intelligence.projects.create')) setOpen(true); }, [url, can]);
  const { data: campaigns } = useQuery({ queryKey: ['campaign-options-dice'], queryFn: () => api.get('/campaigns?pageSize=200'), enabled: open });
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options'), enabled: open });
  const { data: rules } = useQuery({ queryKey: ['dice-rules'], queryFn: () => api.get(`${DI}/rules`), enabled: open });
  const [form, setForm] = useState({ name: '', description: '', workflow: 'standalone', campaignId: '', clientId: '', ruleVersionId: '' });
  const create = useMutation({
    mutationFn: () => api.post(`${DI}/projects`, { ...form, campaignId: form.campaignId || null, clientId: form.clientId || null, ruleVersionId: form.ruleVersionId || null }),
    onSuccess: (p) => { toast.success(`${p.code} created`); qc.invalidateQueries({ queryKey: ['dice-projects'] }); qc.invalidateQueries({ queryKey: ['dice-projects-options'] }); router.push(`${DI}/projects/${p.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Cleansing projects" description="Each project holds the files, records, rules and decisions for one cleansing job." actions={can('data_intelligence.projects.create') && <Button onClick={() => setOpen(true)}><Plus />New project</Button>} />
      <DataTable
        storageKey="dice-projects"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        onPageChange={(p) => url.set({ page: p })}
        onRowClick={(r: any) => router.push(`${DI}/projects/${r.id}`)}
        emptyTitle="No projects"
        emptyDescription="Create a project to import and cleanse a file."
        toolbar={
          <div className="flex flex-wrap gap-2">
            <SearchInput value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Search name or code" />
            <Select value={status} onChange={(e) => url.set({ status: e.target.value, page: null })} className="w-36"><option value="active">Active</option><option value="archived">Archived</option></Select>
          </div>
        }
        columns={[
          { header: 'Project', id: 'name', cell: ({ row }) => <div><Link href={`${DI}/projects/${row.original.id}`} className="font-medium text-slate-900 hover:underline">{row.original.name}</Link><p className="font-mono text-xs text-slate-500">{row.original.code}</p></div> },
          { header: 'Workflow', id: 'wf', cell: ({ row }) => row.original.workflow === 'campaign' ? <Badge tone="brand">Campaign {row.original.campaignCode}</Badge> : <Badge>Standalone</Badge> },
          { header: 'Client', accessorKey: 'client' },
          { header: 'Records', id: 'records', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.records)}</span> },
          { header: 'Avg score', id: 'score', cell: ({ row }) => row.original.avgScore ?? '—' },
          { header: 'Pending QC', id: 'qc', cell: ({ row }) => row.original.pendingQc ? <Badge tone="amber">{fmtNumber(row.original.pendingQc)}</Badge> : '—' },
          { header: 'Ready', id: 'ready', cell: ({ row }) => fmtNumber(row.original.ready) },
          { header: 'Owner', accessorKey: 'owner' },
          { header: 'Updated', id: 'upd', cell: ({ row }) => fmtRelative(row.original.updatedAt) },
        ]}
      />
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v && url.get('new')) url.set({ new: null }); }}>
        <DialogContent title="New cleansing project" description="Files you import into the project are cleansed with its rule version." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={form.name.trim().length < 3 || (form.workflow === 'campaign' && !form.campaignId)}><FolderKanban />Create</Button></>}>
          <div className="space-y-4">
            <Field label="Name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Acme TAL — Q1 refresh" autoFocus /></Field>
            <Field label="Workflow">
              <Select value={form.workflow} onChange={(e) => setForm({ ...form, workflow: e.target.value })}>
                <option value="standalone">Standalone cleansing (export a clean file)</option>
                <option value="campaign">Campaign data (approved records can be promoted to a campaign)</option>
              </Select>
            </Field>
            {form.workflow === 'campaign' && (
              <Field label="Campaign" required hint="The campaign's client, suppressions and DNC scope apply to this project.">
                <Select value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
                  <option value="">Choose…</option>
                  {campaigns?.items?.filter((c: any) => !['reconciled', 'archived', 'cancelled'].includes(c.status)).map((c: any) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                </Select>
              </Field>
            )}
            {form.workflow === 'standalone' && (
              <Field label="Client (optional)" hint="Client-level suppressions apply when a client is set.">
                <Select value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })}><option value="">None</option>{clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
              </Field>
            )}
            <Field label="Rule version" hint="Defaults to the latest default rules.">
              <Select value={form.ruleVersionId} onChange={(e) => setForm({ ...form, ruleVersionId: e.target.value })}>
                <option value="">Latest default</option>
                {rules?.versions?.map((v: any) => <option key={v.id} value={v.id}>{rules.sets.find((s: any) => s.id === v.ruleSetId)?.name} v{v.versionNo}{v.note ? ` — ${v.note}` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Description"><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Notice tone="blue">Raw values are kept exactly as uploaded. Every change is recorded with who or what made it.</Notice>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
