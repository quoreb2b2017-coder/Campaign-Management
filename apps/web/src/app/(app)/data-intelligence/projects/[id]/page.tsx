'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowRight, Download, FileUp, Rocket, Upload } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { DI, JOB_LABELS, JobProgress, JobStatusBadge, RunJobButton, useJobWatcher } from '@/components/dice';
import { FileDrop } from '@/components/file-drop';
import { KpiCard, KpiStrip } from '@/components/kpi';
import { QcReviewersTab } from '@/components/data-intelligence/qc-reviewers';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { ErrorState, Notice, Progress, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: p, isLoading, error, refetch } = useQuery({ queryKey: ['dice-project', id], queryFn: () => api.get(`${DI}/projects/${id}`) });
  const { data: exports } = useQuery({ queryKey: ['dice-exports', id], queryFn: () => api.get(`${DI}/exports?projectId=${id}`) });
  const watcher = useJobWatcher();
  const [upload, setUpload] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exp, setExp] = useState({ format: 'csv', scope: 'approved', includeRaw: false });
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const doUpload = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); fd.append('projectId', id); return api.upload(`${DI}/imports`, fd); },
    onSuccess: (r) => { toast.success('File checked and stored. Review the column mapping next.'); router.push(`${DI}/imports/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const doExport = useMutation({
    mutationFn: () => api.post(`${DI}/exports`, { projectId: id, ...exp }),
    onSuccess: (r) => { setExportOpen(false); watcher.watch(r.jobId); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const doPromote = useMutation({
    mutationFn: () => api.post(`${DI}/promote`, { projectId: id }),
    onSuccess: (r) => { setPromoteOpen(false); watcher.watch(r.id); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const doArchive = useMutation({
    mutationFn: () => api.post(`${DI}/projects/${id}/archive`),
    onSuccess: () => { toast.success('Project archived'); qc.invalidateQueries({ queryKey: ['dice-project', id] }); setArchiveOpen(false); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const download = async (exportId: string) => {
    try {
      const d = await api.get(`${DI}/exports/${exportId}`);
      if (!d.downloadUrl) throw new Error('This export cannot be downloaded (expired, or you lack export rights)');
      window.location.href = d.downloadUrl;
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  if (isLoading || !p) return <Skeleton className="h-96" />;
  const s = p.stats;
  const active = p.status === 'active';
  const job = watcher.job ?? p.jobs.find((j: any) => ['queued', 'running'].includes(j.status));
  const steps: Array<{ type: string; perm: string; hint: string; endpoint?: string; link?: string; label?: string }> = [
    { type: 'profile', perm: 'data_intelligence.cleanse.run', hint: 'Completeness, duplicates, invalid values and sensitive columns.' },
    { type: 'cleanse', perm: 'data_intelligence.cleanse.run', hint: 'Trim, case, emails, E.164 phones, countries, titles, scores.' },
    { type: 'validate', perm: 'data_intelligence.validation.run', hint: 'Email-domain and MX lookups (cached), then re-score.' },
    { type: 'deduplicate', perm: 'data_intelligence.deduplication.manage', hint: 'Exact and probable duplicates, matches to existing contacts.', endpoint: `${DI}/deduplication/run` },
    { type: 'enrich', perm: 'data_intelligence.enrichment.run', hint: 'Fill gaps from approved sources; nothing is overwritten silently.', link: `${DI}/enrichment?project=${id}` },
    { type: 'screen', perm: 'data_intelligence.screening.run', hint: 'Suppression lists and the DNC vault. Blocks cannot be overridden.', endpoint: `${DI}/screening/run` },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Cleansing projects', href: `${DI}/projects` }, { label: p.code }]}
        title={p.name}
        meta={<>
          <Badge tone={active ? 'green' : 'gray'}>{humanize(p.status)}</Badge>
          {p.workflow === 'campaign' ? <Badge tone="brand">Campaign {p.campaign?.code}</Badge> : <Badge>Standalone</Badge>}
          {p.client && <span>Client: {p.client.name}</span>}
          <span>Rules: {p.ruleVersion?.ruleSet} v{p.ruleVersion?.versionNo}</span>
          <span>Owner: {p.owner}</span>
        </>}
        actions={<>
          {active && can('data_intelligence.import') && <Button onClick={() => setUpload(true)}><Upload />Upload file</Button>}
          {can('data_intelligence.export') && can('leads.pii') && <Button variant="secondary" onClick={() => setExportOpen(true)} disabled={!s.records}><Download />Export</Button>}
          {p.workflow === 'campaign' && can('data_intelligence.qc.approve') && can('leads.import') && <Button variant="secondary" onClick={() => setPromoteOpen(true)} disabled={!s.exportReady && !s.exported}><Rocket />Promote to campaign</Button>}
          {active && p.canManage && <Button variant="ghost" onClick={() => setArchiveOpen(true)}><Archive />Archive</Button>}
        </>}
      />
      <JobProgress job={job} />
      <KpiStrip className="mb-4">
        <KpiCard label="Records" value={fmtNumber(s.records)} sub={`${fmtNumber(s.notCleansed)} not yet cleansed`} href={`${DI}/explorer?project=${id}`} />
        <KpiCard label="Average score" value={s.avgScore ?? '—'} href={`${DI}/reports?project=${id}`} />
        <KpiCard label="Open duplicate groups" value={fmtNumber(s.openDuplicateGroups)} tone={s.openDuplicateGroups ? 'warn' : 'default'} href={`${DI}/duplicates?project=${id}`} />
        <KpiCard label="Enrichment to review" value={fmtNumber(s.pendingEnrichment)} tone={s.pendingEnrichment ? 'warn' : 'default'} href={`${DI}/enrichment?project=${id}`} />
        <KpiCard label="Needs QC / blocked" value={`${fmtNumber(s.needsQc)} / ${fmtNumber(s.blocked)}`} href={`${DI}/qc?project=${id}`} />
        <KpiCard label="Ready · exported · promoted" value={`${fmtNumber(s.exportReady)} · ${fmtNumber(s.exported)} · ${fmtNumber(s.promoted)}`} tone="good" />
      </KpiStrip>
      {s.unscreened > 0 && s.records > 0 && <Notice tone="amber" className="mb-4">{fmtNumber(s.unscreened)} records have not been screened against suppression and DNC lists. They cannot be approved, exported or promoted until they are.</Notice>}
      <Card className="mb-4">
        <CardHeader title="Pipeline" description="Run the steps in order. Each step is a background job you can leave and come back to; re-running a step is safe." />
        <CardBody className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {steps.map((st, i) => (
            <div key={st.type} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{JOB_LABELS[st.type]}</p>
                <p className="mb-2 text-xs text-slate-500">{st.hint}</p>
                {st.link ? (
                  can(st.perm as never) && <Button asChild size="sm" variant="secondary"><Link href={st.link}>Choose sources<ArrowRight /></Link></Button>
                ) : active && s.records > 0 ? (
                  <RunJobButton projectId={id} type={st.type} endpoint={st.endpoint} perm={st.perm} watcher={watcher} label="Run" />
                ) : null}
              </div>
            </div>
          ))}
          <div className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">7</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">QC review</p>
              <p className="mb-2 text-xs text-slate-500">Approve, reject, correct or escalate. Exceptions first.</p>
              <Button asChild size="sm" variant="secondary"><Link href={`${DI}/qc?project=${id}`}>Open QC queue<ArrowRight /></Link></Button>
            </div>
          </div>
        </CardBody>
      </Card>
      <Tabs defaultValue="imports">
        <TabsList>
          <TabsTrigger value="imports" count={p.imports.length}>Imports</TabsTrigger>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="jobs" count={p.jobs.length}>Jobs</TabsTrigger>
          <TabsTrigger value="exports" count={exports?.length}>Exports</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="qc-reviewers">QC reviewers</TabsTrigger>
        </TabsList>
        <TabsContent value="qc-reviewers" className="pt-3"><QcReviewersTab projectId={id} /></TabsContent>
        <TabsContent value="imports" className="pt-3">
          <Card>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">File</th><th className="px-4 py-2 font-medium">Format</th><th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2 font-medium">Rows</th><th className="px-4 py-2 font-medium">Rows with problems</th><th className="px-4 py-2 font-medium">Uploaded</th></tr></thead>
              <tbody>
                {p.imports.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No files yet. Upload a CSV, XLSX or JSON file.</td></tr>}
                {p.imports.map((i: any) => (
                  <tr key={i.id} className="border-t border-slate-100">
                    <td className="px-4 py-2"><Link href={`${DI}/imports/${i.id}`} className="font-medium text-slate-900 hover:underline">{i.fileName}</Link><p className="text-xs text-slate-500">{fmtBytes(Number(i.fileSize))}</p></td>
                    <td className="px-4 py-2 uppercase">{i.format}</td>
                    <td className="px-4 py-2"><JobStatusBadge status={i.status === 'parsed' ? 'completed' : i.status === 'uploaded' ? 'queued' : i.status} /> {i.status === 'uploaded' && <Link href={`${DI}/imports/${i.id}`} className="ml-1 text-xs font-medium text-brand-700 hover:underline">map columns</Link>}</td>
                    <td className="px-4 py-2 tabular-nums">{fmtNumber(i.parsedRows ?? i.totalRows)}</td>
                    <td className="px-4 py-2 tabular-nums">{fmtNumber(i.errorRows)}</td>
                    <td className="px-4 py-2 text-slate-500">{fmtRelative(i.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </TabsContent>
        <TabsContent value="profile" className="pt-3"><ProfileView profile={p.profile} /></TabsContent>
        <TabsContent value="jobs" className="pt-3">
          <Card>
            <table className="w-full text-sm">
              <tbody>
                {p.jobs.map((j: any) => (
                  <tr key={j.id} className="border-t border-slate-100 first:border-0">
                    <td className="px-4 py-2 font-medium">{JOB_LABELS[j.type] ?? j.type}</td>
                    <td className="px-4 py-2"><JobStatusBadge status={j.status} /></td>
                    <td className="px-4 py-2 tabular-nums">{fmtNumber(j.processed)}{j.total ? ` / ${fmtNumber(j.total)}` : ''}</td>
                    <td className="px-4 py-2 text-xs text-slate-500 [overflow-wrap:anywhere]">{j.error ?? (j.result ? Object.entries(j.result).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${humanize(k)}: ${v}`).join(' · ') : '')}</td>
                    <td className="px-4 py-2 text-right text-slate-500">{fmtDateTime(j.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-4 py-2 text-right"><Link href={`${DI}/history?project=${id}`} className="text-sm font-medium text-brand-700 hover:underline">Full processing history</Link></div>
          </Card>
        </TabsContent>
        <TabsContent value="exports" className="pt-3">
          <Card>
            <table className="w-full text-sm">
              <tbody>
                {!exports?.length && <tr><td className="px-4 py-8 text-center text-slate-500">No exports yet.</td></tr>}
                {exports?.map((e: any) => (
                  <tr key={e.id} className="border-t border-slate-100 first:border-0">
                    <td className="px-4 py-2 uppercase">{e.format}</td>
                    <td className="px-4 py-2">{humanize(e.scope)}{e.includeRaw ? ' + raw' : ''}</td>
                    <td className="px-4 py-2"><JobStatusBadge status={e.expired ? 'cancelled' : e.status} />{e.expired && <span className="ml-1 text-xs text-slate-500">expired</span>}</td>
                    <td className="px-4 py-2 tabular-nums">{fmtNumber(e.rowCount)} rows</td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-500" title={e.sha256 ?? ''}>{e.sha256 ? `${e.sha256.slice(0, 10)}…` : ''}</td>
                    <td className="px-4 py-2 text-slate-500">{e.createdBy} · {fmtRelative(e.createdAt)} · {e.downloadCount} downloads</td>
                    <td className="px-4 py-2 text-right">{e.status === 'completed' && !e.expired && can('data_intelligence.export') && <Button size="sm" variant="secondary" onClick={() => download(e.id)}><Download />Download</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </TabsContent>
        <TabsContent value="rules" className="pt-3">
          <Card><CardBody>
            <pre className="max-h-96 overflow-auto rounded-md bg-slate-50 p-3 text-xs">{JSON.stringify(p.rules, null, 2)}</pre>
            <p className="mt-2 text-sm text-slate-500">Rule versions never change once saved. <Link href={`${DI}/rules`} className="font-medium text-brand-700 hover:underline">Manage rules</Link></p>
          </CardBody></Card>
        </TabsContent>
      </Tabs>

      <Dialog open={upload} onOpenChange={setUpload}>
        <DialogContent title="Upload a file" description="CSV (any delimiter, UTF-8/UTF-16/Windows-1252), XLSX or JSON. Executables, macros and legacy .xls are refused." footer={<><Button variant="secondary" onClick={() => setUpload(false)}>Cancel</Button><Button onClick={() => doUpload.mutate()} disabled={!file} loading={doUpload.isPending}><FileUp />Upload and preview</Button></>}>
          <FileDrop file={file} onFile={setFile} accept=".csv,.tsv,.txt,.xlsx,.json,.ndjson" hint="Nothing is imported until you confirm the column mapping." />
        </DialogContent>
      </Dialog>
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent title="Export records" description="Every exported row is screened again first; DNC, suppressed and duplicate records are never included." footer={<><Button variant="secondary" onClick={() => setExportOpen(false)}>Cancel</Button><Button onClick={() => doExport.mutate()} loading={doExport.isPending}><Download />Create export</Button></>}>
          <div className="space-y-4">
            <Field label="Format"><Select value={exp.format} onChange={(e) => setExp({ ...exp, format: e.target.value })}><option value="csv">CSV (UTF-8)</option><option value="xlsx">Excel (XLSX)</option></Select></Field>
            <Field label="Which records">
              <Select value={exp.scope} onChange={(e) => setExp({ ...exp, scope: e.target.value })}>
                <option value="approved">QC-approved</option>
                <option value="export_ready">Campaign-ready only</option>
                <option value="all_clean">All clean records (no errors, screened clear), reviewed or not</option>
              </Select>
            </Field>
            <Checkbox label="Include the original columns as supplied" checked={exp.includeRaw} onChange={(e) => setExp({ ...exp, includeRaw: e.target.checked })} />
            <Notice tone="blue">Cells that a spreadsheet could run as a formula are prefixed with an apostrophe; phone numbers are left as they are. The download link is personal and expires after a few minutes; the file is kept for the retention period.</Notice>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={promoteOpen} onOpenChange={setPromoteOpen} title={`Promote to ${p.campaign?.code ?? 'the campaign'}`} description="QC-approved, campaign-ready records become leads at the Sourced stage. Each is screened again; nothing is assigned to anyone." confirmLabel="Promote" onConfirm={() => doPromote.mutate()} loading={doPromote.isPending}>
        <Notice tone="blue">{fmtNumber(s.exportReady + s.exported)} records are eligible. Existing contacts are updated only where they have no value; nothing is overwritten.</Notice>
      </ConfirmDialog>
      <ConfirmDialog open={archiveOpen} onOpenChange={setArchiveOpen} title="Archive project" description="Archived projects are read-only. Records and history are kept." confirmLabel="Archive" danger onConfirm={() => doArchive.mutate()} loading={doArchive.isPending} />
    </>
  );
}

function ProfileView({ profile }: { profile: any }) {
  if (!profile) return <Card><CardBody><p className="text-sm text-slate-500">Not profiled yet. Run “Profile” in the pipeline.</p></CardBody></Card>;
  const pr = profile.profile;
  const counters: Array<[string, number]> = [['Empty records', pr.emptyRecords], ['Invalid emails', pr.invalidEmail], ['Free-mail', pr.freeEmail], ['Disposable', pr.disposableEmail], ['Role addresses', pr.roleEmail], ['Invalid phones', pr.invalidPhone], ['Unparseable phones', pr.unknownPhone], ['Unrecognised countries', pr.unrecognisedCountry], ['Invalid URLs', pr.invalidUrl], ['Suspicious names', pr.suspiciousName]];
  return (
    <div className="space-y-4">
      {pr.sensitiveColumns?.length > 0 && (
        <Notice tone="red"><span className="font-medium">Sensitive data found:</span> {pr.sensitiveColumns.map((c: any) => `“${c.header}” (${c.reason}, ${fmtNumber(c.rows)} rows)`).join('; ')}. It is kept only in the raw row; do not map it, and consider deleting the source file.</Notice>
      )}
      <KpiStrip>{counters.map(([k, v]) => <KpiCard key={k} label={k} value={fmtNumber(v)} tone={v ? 'warn' : 'default'} />)}</KpiStrip>
      {pr.inconsistentCountries?.length > 0 && <Notice tone="amber">Countries written several ways: {pr.inconsistentCountries.map((c: any) => `${c.iso2}: ${c.forms.join(', ')}`).join(' · ')}</Notice>}
      <Card>
        <CardHeader title="Fields" description={`Profiled ${fmtDateTime(profile.createdAt)} over ${fmtNumber(pr.rowCount)} records.`} />
        <table className="w-full text-sm">
          <thead><tr className="border-b border-slate-100 text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">Field</th><th className="px-4 py-2 font-medium">Completeness</th><th className="px-4 py-2 font-medium">Distinct</th><th className="px-4 py-2 font-medium">Duplicate values</th><th className="px-4 py-2 font-medium">Most common</th></tr></thead>
          <tbody>
            {pr.fields.map((f: any) => (
              <tr key={f.field} className="border-t border-slate-100">
                <td className="px-4 py-2 font-medium">{f.label}</td>
                <td className="w-48 px-4 py-2"><div className="flex items-center gap-2"><Progress value={f.completeness * 100} tone={f.completeness > 0.9 ? 'green' : f.completeness > 0.5 ? 'amber' : 'red'} /><span className="w-12 text-right tabular-nums">{Math.round(f.completeness * 100)}%</span></div></td>
                <td className="px-4 py-2 tabular-nums">{fmtNumber(f.distinct)}</td>
                <td className="px-4 py-2 tabular-nums">{fmtNumber(f.duplicateValues)}</td>
                <td className="px-4 py-2 text-xs text-slate-500">{(f.top ?? []).slice(0, 3).map((t: any) => `${t.value} (${t.count})`).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
