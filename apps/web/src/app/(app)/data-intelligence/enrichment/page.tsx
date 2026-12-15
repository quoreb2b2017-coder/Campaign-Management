'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileUp, HelpCircle, Plus, Settings2, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { DI, fieldLabel, JobProgress, ProjectScoped, RecordSheet, useJobWatcher } from '@/components/dice';
import { FileDrop } from '@/components/file-drop';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const KIND_LABEL: Record<string, string> = { internal_contacts: 'Leadsmatics contacts', internal_accounts: 'Leadsmatics accounts', customer_file: 'Customer-supplied file', manual: 'Manual research', http_adapter: 'External API (adapter)', ai_ollama: 'Local AI (Ollama)' };

export default function EnrichmentPage() {
  const can = useCan();
  return (
    <>
      <PageHeader title="Data enrichment" description="Fill missing company and role fields from sources you approve. Emails and phone numbers are never enriched, and existing values are never replaced without a decision." />
      <Providers />
      {can('data_intelligence.view') && <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>}
    </>
  );
}

function Providers() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['dice-providers'], queryFn: () => api.get(`${DI}/enrichment/providers`) });
  const [edit, setEdit] = useState<any | null>(null);
  const [fileFor, setFileFor] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileForm, setFileForm] = useState({ keyColumn: 'domain', keyType: 'domain', mapping: 'industry=industry\nemployees=employee_size', sourceDate: '' });
  const save = useMutation({
    mutationFn: (b: any) => api.put(`${DI}/enrichment/providers`, b),
    onSuccess: () => { toast.success('Provider saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['dice-providers'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const loadFile = useMutation({
    mutationFn: () => {
      const mapping = Object.fromEntries(fileForm.mapping.split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
      const fd = new FormData();
      fd.append('file', file!);
      fd.append('keyColumn', fileForm.keyColumn);
      fd.append('keyType', fileForm.keyType);
      fd.append('mapping', JSON.stringify(mapping));
      if (fileForm.sourceDate) fd.append('sourceDate', fileForm.sourceDate);
      return api.upload(`${DI}/enrichment/providers/${fileFor}/file`, fd);
    },
    onSuccess: (r) => { toast.success(`${fmtNumber(r.loaded)} rows loaded, ${fmtNumber(r.skipped)} skipped`); setFileFor(null); setFile(null); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const usage = (key: string) => data?.usage.find((u: any) => u.providerKey === key);
  return (
    <Card className="mb-6">
      <CardHeader title="Sources" description="Built-in sources read only your own Leadsmatics data. Sources that send personal data elsewhere must be enabled by an administrator with a recorded legal basis." actions={can('data_intelligence.providers.manage') && <Button size="sm" variant="secondary" onClick={() => setEdit({ key: '', name: '', kind: 'customer_file', enabled: true, priority: 50, sendsPersonalData: false, config: { confidence: 0.85 } })}><Plus />Add source</Button>} />
      {isLoading ? <Skeleton className="m-4 h-24" /> : (
        <table className="w-full text-sm">
          <tbody>
            {data.providers.map((p: any) => (
              <tr key={p.key} className="border-t border-slate-100 first:border-0 align-top">
                <td className="px-4 py-2"><p className="font-medium">{p.name}</p><p className="font-mono text-xs text-slate-500">{p.key}</p></td>
                <td className="px-4 py-2">{KIND_LABEL[p.kind] ?? p.kind}{p.builtIn && <Badge className="ml-1">built-in</Badge>}</td>
                <td className="px-4 py-2">{p.enabled ? (p.metadata.available ? <Badge tone="green">Enabled</Badge> : <Badge tone="amber" >Unavailable</Badge>) : <Badge>Disabled</Badge>}{p.enabled && !p.metadata.available && <p className="mt-1 max-w-xs text-xs text-slate-500">{p.metadata.unavailableReason}</p>}</td>
                <td className="px-4 py-2 text-xs text-slate-600">Fields: {(p.metadata.fields ?? []).map(fieldLabel).join(', ') || '—'}</td>
                <td className="px-4 py-2 text-xs text-slate-600">{p.sendsPersonalData ? <Badge tone="red">Sends personal data</Badge> : 'Data stays here'}{p.credentialSet && <Badge tone="blue" className="ml-1">credential set</Badge>}</td>
                <td className="px-4 py-2 text-xs tabular-nums text-slate-600">{fmtNumber(usage(p.key)?.lookups ?? 0)} lookups · {fmtNumber(usage(p.key)?.cacheHits ?? 0)} cached{p.dailyLimit ? ` · limit ${fmtNumber(p.dailyLimit)}/day` : ''}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {p.kind === 'customer_file' && can('data_intelligence.providers.manage') && <Button size="sm" variant="ghost" onClick={() => setFileFor(p.key)}><FileUp />Load file</Button>}
                  {can('data_intelligence.providers.manage') && <Button size="sm" variant="ghost" aria-label="Configure" onClick={() => setEdit({ ...p, credential: '' })}><Settings2 /></Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        {edit && (
          <DialogContent title={edit.id || edit.builtIn ? `Configure ${edit.name}` : 'Add enrichment source'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate({ key: edit.key, name: edit.name, kind: edit.kind, enabled: edit.enabled, priority: Number(edit.priority), dailyLimit: edit.dailyLimit ? Number(edit.dailyLimit) : null, perProjectLimit: edit.perProjectLimit ? Number(edit.perProjectLimit) : null, sendsPersonalData: edit.sendsPersonalData, dataProcessingNote: edit.dataProcessingNote || null, config: edit.config ?? {}, ...(edit.credential ? { credential: edit.credential } : {}) })}>Save</Button></>}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Key" hint="lower-case, e.g. acme_firmographics"><Input value={edit.key} disabled={!!edit.id || edit.builtIn} onChange={(e) => setEdit({ ...edit, key: e.target.value })} /></Field>
              <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Kind"><Select value={edit.kind} disabled={!!edit.id || edit.builtIn} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>{Object.entries(KIND_LABEL).filter(([k]) => k !== 'manual').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="Priority" hint="Lower runs first"><Input type="number" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: e.target.value })} /></Field>
              <Field label="Daily lookup limit"><Input type="number" value={edit.dailyLimit ?? ''} onChange={(e) => setEdit({ ...edit, dailyLimit: e.target.value })} /></Field>
              <Field label="Per-project limit"><Input type="number" value={edit.perProjectLimit ?? ''} onChange={(e) => setEdit({ ...edit, perProjectLimit: e.target.value })} /></Field>
              {edit.kind === 'customer_file' && <Field label="Confidence for this file" hint="0.5–1"><Input type="number" step="0.05" value={edit.config?.confidence ?? 0.85} onChange={(e) => setEdit({ ...edit, config: { ...edit.config, confidence: Number(e.target.value) } })} /></Field>}
              {edit.kind === 'http_adapter' && <Field label="Credential" hint={edit.credentialSet ? 'Set. Leave empty to keep it.' : 'Stored encrypted; never shown again.'}><Input type="password" autoComplete="off" value={edit.credential} onChange={(e) => setEdit({ ...edit, credential: e.target.value })} /></Field>}
              <div className="sm:col-span-2 space-y-3">
                <Switch checked={!!edit.sendsPersonalData} onChange={(v) => setEdit({ ...edit, sendsPersonalData: v })} label="This source receives personal data (names, emails, phones)" />
                {edit.sendsPersonalData && <Field label="Legal basis / data-processing agreement" required><Textarea value={edit.dataProcessingNote ?? ''} onChange={(e) => setEdit({ ...edit, dataProcessingNote: e.target.value })} /></Field>}
                <Switch checked={!!edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Enabled" />
                {edit.kind === 'http_adapter' && <Notice tone="amber">External APIs need an adapter implemented and tested for that provider. Until one is installed the source can be registered but not enabled, so no fake results can appear.</Notice>}
                {edit.kind === 'ai_ollama' && <Notice tone="blue">Uses the local Ollama server (OLLAMA_URL). Only suggests seniority, department and job function from the job title; AI output always needs approval.</Notice>}
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={!!fileFor} onOpenChange={(v) => !v && setFileFor(null)}>
        <DialogContent title="Load an enrichment file" description="Rows are matched to records by domain or email. A row with the same key replaces the one loaded earlier." footer={<><Button variant="secondary" onClick={() => setFileFor(null)}>Cancel</Button><Button onClick={() => loadFile.mutate()} disabled={!file} loading={loadFile.isPending}><FileUp />Load</Button></>}>
          <div className="space-y-4">
            <FileDrop file={file} onFile={setFile} accept=".csv,.xlsx" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Match column"><Input value={fileForm.keyColumn} onChange={(e) => setFileForm({ ...fileForm, keyColumn: e.target.value })} /></Field>
              <Field label="It contains"><Select value={fileForm.keyType} onChange={(e) => setFileForm({ ...fileForm, keyType: e.target.value })}><option value="domain">Company domain</option><option value="email">Business email</option></Select></Field>
            </div>
            <Field label="Columns to fields" hint="One per line: column=field (industry, sub_industry, employee_size, revenue_range, company_description, company_linkedin_url, company_phone, seniority, department, job_function…)"><Textarea rows={5} className="font-mono text-xs" value={fileForm.mapping} onChange={(e) => setFileForm({ ...fileForm, mapping: e.target.value })} /></Field>
            <Field label="Data as of"><Input type="date" value={fileForm.sourceDate} onChange={(e) => setFileForm({ ...fileForm, sourceDate: e.target.value })} /></Field>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Body({ projectId }: { projectId: string }) {
  const can = useCan();
  const url = useUrlState();
  const status = url.get('status', 'pending,unresolved');
  const field = url.get('field');
  const proposal = url.get('proposal');
  const page = Number(url.get('page', '1'));
  const watcher = useJobWatcher();
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<any[]>([]);
  const [runOpen, setRunOpen] = useState(false);
  const [run, setRun] = useState<{ providers: string[]; fields: string[]; onlyMissing: boolean }>({ providers: ['internal_accounts', 'internal_contacts'], fields: ['industry', 'employee_size', 'revenue_range', 'seniority', 'department'], onlyMissing: true });
  const { data: prov } = useQuery({ queryKey: ['dice-providers'], queryFn: () => api.get(`${DI}/enrichment/providers`) });
  const { data, isLoading, refetch } = useQuery({ queryKey: ['dice-enrichment', projectId, status, field, proposal, page], queryFn: () => api.get(`${DI}/enrichment/results${qs({ projectId, status, field, proposal, page, pageSize: 100 })}`) });
  const start = useMutation({ mutationFn: () => api.post(`${DI}/enrichment/run`, { projectId, ...run }), onSuccess: (j) => { setRunOpen(false); watcher.watch(j.id); }, onError: (e) => toast.error(errorMessage(e)) });
  const decide = useMutation({
    mutationFn: (d: 'approve' | 'reject' | 'unresolved') => api.post(`${DI}/enrichment/${d}`, { projectId, resultIds: selected.map((s) => s.id) }),
    onSuccess: () => { toast.success('Decisions saved'); setSelected([]); refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const summary = (st: string) => (data?.summary ?? []).filter((s: any) => s.status === st).reduce((n: number, s: any) => n + s.n, 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {can('data_intelligence.enrichment.run') && <Button onClick={() => setRunOpen(true)} disabled={watcher.running}><Sparkles />Enrich this project</Button>}
        <span className="text-sm text-slate-500">{fmtNumber(summary('pending'))} pending · {fmtNumber(summary('approved'))} approved · {fmtNumber(summary('rejected'))} rejected · {fmtNumber(summary('unresolved'))} unresolved · {fmtNumber(data?.usage?.lookups)} lookups ({fmtNumber(data?.usage?.cache)} from cache)</span>
      </div>
      <JobProgress job={watcher.job} />
      <DataTable
        storageKey="dice-enrichment"
        loading={isLoading}
        data={data?.items}
        total={data?.total}
        page={page}
        pageSize={100}
        onPageChange={(p) => url.set({ page: p })}
        selectable={can('data_intelligence.enrichment.approve')}
        onSelectionChange={setSelected}
        getRowId={(r: any) => r.id}
        onRowClick={(r: any) => setOpen(r.recordId)}
        emptyTitle="No candidates"
        emptyDescription="Run enrichment with one or more sources. Candidates appear here for review."
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={status} onChange={(e) => url.set({ status: e.target.value, page: null })} className="w-44"><option value="pending,unresolved">To review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="all">All</option></Select>
            <Select value={field} onChange={(e) => url.set({ field: e.target.value, page: null })} className="w-44"><option value="">All fields</option>{(prov?.fields ?? []).map((f: string) => <option key={f} value={f}>{fieldLabel(f)}</option>)}</Select>
            <Select value={proposal} onChange={(e) => url.set({ proposal: e.target.value, page: null })} className="w-44"><option value="">Any proposal</option><option value="fill_empty">Fills an empty field</option><option value="conflict">Conflicts with a value</option><option value="confirm">Confirms the value</option></Select>
            {selected.length > 0 && (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => decide.mutate('approve')} loading={decide.isPending}><Check />Approve {selected.length}</Button>
                <Button size="sm" variant="secondary" onClick={() => decide.mutate('reject')}><X />Reject</Button>
                <Button size="sm" variant="ghost" onClick={() => decide.mutate('unresolved')}><HelpCircle />Unresolved</Button>
              </div>
            )}
          </div>
        }
        columns={[
          { header: 'Row', accessorKey: 'rowNo' },
          { header: 'Record', id: 'who', cell: ({ row }) => <div><p>{[row.original.first_name, row.original.last_name].filter(Boolean).join(' ') || '—'}</p><p className="text-xs text-slate-500">{row.original.company}</p></div> },
          { header: 'Field', id: 'field', cell: ({ row }) => fieldLabel(row.original.field) },
          { header: 'Current', id: 'prev', cell: ({ row }) => <span className="font-mono text-xs text-slate-500">{row.original.previousValue ?? '∅'}</span> },
          { header: 'Candidate', id: 'cand', cell: ({ row }) => <span className="font-mono text-xs text-emerald-800">{row.original.candidateValue}</span> },
          { header: 'Proposal', id: 'prop', cell: ({ row }) => <Badge tone={row.original.proposal === 'conflict' ? 'amber' : row.original.proposal === 'fill_empty' ? 'blue' : 'gray'}>{humanize(row.original.proposal)}</Badge> },
          { header: 'Source', id: 'src', cell: ({ row }) => <div className="text-xs"><p>{row.original.provider}{row.original.aiGenerated ? <Badge tone="violet" className="ml-1">AI · {row.original.aiModel}</Badge> : null}</p><p className="text-slate-500">{row.original.sourceRef ?? ''}{row.original.sourceDate ? ` · as of ${fmtDate(row.original.sourceDate)}` : ''}</p></div> },
          { header: 'Confidence', id: 'conf', cell: ({ row }) => <span className="tabular-nums">{Math.round(row.original.confidence * 100)}%</span> },
          { header: 'Status', id: 'status', cell: ({ row }) => <Badge tone={row.original.status === 'approved' ? 'green' : row.original.status === 'rejected' ? 'red' : 'amber'}>{humanize(row.original.status)}</Badge> },
        ]}
      />
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent title="Enrich this project" description="Each source is asked only for the fields you tick. Results are candidates; approved values are written with their source." footer={<><Button variant="secondary" onClick={() => setRunOpen(false)}>Cancel</Button><Button onClick={() => start.mutate()} loading={start.isPending} disabled={!run.providers.length || !run.fields.length}><Sparkles />Start</Button></>}>
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">Sources</p>
              {(prov?.providers ?? []).map((p: any) => (
                <Checkbox key={p.key} disabled={!p.enabled || !p.metadata.available} checked={run.providers.includes(p.key)} onChange={(e) => setRun({ ...run, providers: e.target.checked ? [...run.providers, p.key] : run.providers.filter((x) => x !== p.key) })} label={<span>{p.name} <span className="text-xs text-slate-500">{!p.enabled ? '(disabled)' : !p.metadata.available ? `(${p.metadata.unavailableReason})` : p.sendsPersonalData ? '(sends personal data)' : ''}</span></span>} />
              ))}
            </div>
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">Fields</p>
              <div className="grid grid-cols-2 gap-1">{(prov?.fields ?? []).map((f: string) => <Checkbox key={f} checked={run.fields.includes(f)} onChange={(e) => setRun({ ...run, fields: e.target.checked ? [...run.fields, f] : run.fields.filter((x) => x !== f) })} label={fieldLabel(f)} />)}</div>
            </div>
            <Switch checked={run.onlyMissing} onChange={(v) => setRun({ ...run, onlyMissing: v })} label="Only records where the field is empty" />
            <Notice tone="blue">Built-in sources cost nothing and send nothing outside Leadsmatics. Usage limits are enforced per source.</Notice>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
