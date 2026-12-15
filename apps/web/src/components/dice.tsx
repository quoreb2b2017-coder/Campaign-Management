'use client';

/** Shared pieces for the Data Intelligence & Cleansing screens. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Loader2, Play } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';
import { Badge, Tone } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardBody, CardHeader } from './ui/card';
import { Dialog, SheetContent } from './ui/dialog';
import { Select } from './ui/form';
import { DefinitionList, EmptyState, ErrorState, Notice, Progress, Skeleton } from './ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

export const DI = '/data-intelligence';
const LAST_PROJECT = 'lm.dice.project';

export interface ProjectOption { id: string; code: string; name: string; records: number; workflow: string; campaignCode?: string | null }

/** The project a screen works on: taken from the URL, else the last one used in this browser. */
export function useProjectId(): [string, (id: string) => void] {
  const url = useUrlState();
  const fromUrl = url.get('project');
  const [fallback, setFallback] = useState('');
  useEffect(() => {
    if (fromUrl) {
      try { localStorage.setItem(LAST_PROJECT, fromUrl); } catch {}
    } else {
      try { setFallback(localStorage.getItem(LAST_PROJECT) ?? ''); } catch {}
    }
  }, [fromUrl]);
  return [fromUrl || fallback, (id: string) => url.set({ project: id, page: null })];
}

export function useProjects() {
  return useQuery<{ items: ProjectOption[]; total: number }>({ queryKey: ['dice-projects-options'], queryFn: () => api.get(`${DI}/projects?pageSize=100`), staleTime: 30_000 });
}

export function ProjectPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data, isLoading } = useProjects();
  if (isLoading) return <Skeleton className="h-9 w-72" />;
  return (
    <Select aria-label="Project" value={value} onChange={(e) => onChange(e.target.value)} className="w-80">
      <option value="">Choose a project…</option>
      {data?.items.map((p) => (
        <option key={p.id} value={p.id}>{p.code} · {p.name} ({fmtNumber(p.records)} records)</option>
      ))}
    </Select>
  );
}

/** Renders the picker and, once a project the user can see is chosen, the page body for it. */
export function ProjectScoped({ children, description }: { children: (projectId: string) => React.ReactNode; description?: string }) {
  const [projectId, setProjectId] = useProjectId();
  const { data, isLoading } = useProjects();
  const known = !!data?.items.some((p) => p.id === projectId);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <ProjectPicker value={known ? projectId : ''} onChange={setProjectId} />
        {known && <Link href={`${DI}/projects/${projectId}`} className="text-sm font-medium text-brand-700 hover:underline">Open project</Link>}
        {description && <p className="text-sm text-slate-500">{description}</p>}
      </div>
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : !data?.items.length ? (
        <Card><EmptyState icon={FolderPlus} title="No cleansing projects yet" description="Create a project, upload a file, and the results appear here." action={<Button asChild><Link href={`${DI}/projects?new=1`}>Create project</Link></Button>} /></Card>
      ) : !known ? (
        <Card><EmptyState title="Choose a project" description="Pick a cleansing project above to see its data." /></Card>
      ) : (
        children(projectId)
      )}
    </>
  );
}

const JOB_TONE: Record<string, Tone> = { queued: 'gray', running: 'blue', completed: 'green', failed: 'red', dead: 'red', cancelled: 'amber' };
export function JobStatusBadge({ status }: { status: string }) {
  return <Badge tone={JOB_TONE[status] ?? 'gray'} dot>{humanize(status)}</Badge>;
}

export const JOB_LABELS: Record<string, string> = {
  import: 'Import', profile: 'Profile', cleanse: 'Cleanse & standardise', score: 'Score', validate: 'Validate (DNS)', deduplicate: 'Deduplicate',
  enrich: 'Enrich', screen: 'Suppression & DNC screening', export: 'Export', promote: 'Promote to campaign',
};

/** Polls a job until it finishes, then refreshes the given query keys. */
export function useJobWatcher(onDone?: (job: any) => void) {
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const cb = useRef(onDone);
  cb.current = onDone;
  const { data } = useQuery({
    queryKey: ['dice-job', jobId],
    queryFn: () => api.get(`${DI}/jobs/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (q) => (['completed', 'failed', 'dead', 'cancelled'].includes((q.state.data as any)?.status) ? false : 1000),
  });
  useEffect(() => {
    if (!data || !jobId) return;
    if (['completed', 'failed', 'dead', 'cancelled'].includes(data.status)) {
      if (data.status === 'completed') toast.success(`${JOB_LABELS[data.type] ?? data.type} finished`);
      else toast.error(`${JOB_LABELS[data.type] ?? data.type} ${data.status}${data.error ? `: ${data.error}` : ''}`);
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('dice') });
      cb.current?.(data);
      setJobId(null);
    }
  }, [data, jobId, qc]);
  return { watch: setJobId, job: jobId ? data : null, running: !!jobId };
}

export function JobProgress({ job }: { job: any }) {
  if (!job) return null;
  const pct = job.total ? (job.processed / job.total) * 100 : 0;
  return (
    <Notice tone="blue" className="mb-4">
      <div className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /><span className="font-medium">{JOB_LABELS[job.type] ?? job.type}</span><span>· {humanize(job.status)}</span><span className="ml-auto tabular-nums">{fmtNumber(job.processed)}{job.total ? ` / ${fmtNumber(job.total)}` : ''}</span></div>
      {job.total ? <Progress value={pct} className="mt-2" /> : null}
    </Notice>
  );
}

/** Starts a project job (cleanse, validate, deduplicate, screen…) and tracks it. */
export function RunJobButton({ projectId, type, label, endpoint, body, variant = 'secondary', perm, onStarted, watcher }: {
  projectId: string; type: string; label?: string; endpoint?: string; body?: Record<string, unknown>; variant?: 'primary' | 'secondary'; perm?: string;
  onStarted?: (job: any) => void; watcher: ReturnType<typeof useJobWatcher>;
}) {
  const can = useCan();
  const [busy, setBusy] = useState(false);
  if (perm && !can(perm as never)) return null;
  return (
    <Button
      variant={variant}
      loading={busy}
      disabled={watcher.running}
      onClick={async () => {
        setBusy(true);
        try {
          const j = await api.post(endpoint ?? `${DI}/jobs`, endpoint ? { projectId, ...body } : { projectId, type, ...(body ? { options: body } : {}) });
          watcher.watch(j.id ?? j.jobId);
          onStarted?.(j);
        } catch (e) {
          toast.error(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Play />{label ?? JOB_LABELS[type]}
    </Button>
  );
}

const EMAIL_TONE: Record<string, Tone> = {
  VALID_SYNTAX: 'blue', VALID_DOMAIN: 'green', MX_AVAILABLE: 'green', PROVIDER_VERIFIED: 'green', INVALID: 'red', DISPOSABLE: 'red', ROLE_BASED: 'amber',
  FREE_PROVIDER: 'amber', DUPLICATE: 'violet', RISKY: 'amber', UNKNOWN_DELIVERABILITY: 'gray', MISSING: 'gray',
};
export function EmailStatusBadge({ value }: { value: string | null }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return <Badge tone={EMAIL_TONE[value] ?? 'gray'}>{humanize(value.toLowerCase())}</Badge>;
}
const PHONE_TONE: Record<string, Tone> = { VALID: 'green', POSSIBLE: 'blue', INVALID: 'red', UNKNOWN: 'gray', MISSING: 'gray' };
export function PhoneStatusBadge({ value }: { value: string | null }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return <Badge tone={PHONE_TONE[value] ?? 'gray'}>{humanize(value.toLowerCase())}</Badge>;
}
const SCREEN_TONE: Record<string, Tone> = { clear: 'green', suppressed: 'amber', dnc: 'red', blocked: 'red', error: 'red', unscreened: 'gray' };
export function ScreeningBadge({ value }: { value: string | null }) {
  const v = value ?? 'unscreened';
  return <Badge tone={SCREEN_TONE[v] ?? 'gray'} dot>{v === 'dnc' ? 'DNC' : v === 'error' ? 'Screening failed' : humanize(v)}</Badge>;
}
const GRADE_TONE: Record<string, Tone> = { Excellent: 'green', Good: 'blue', 'Needs Improvement': 'amber', Poor: 'red' };
export function GradeBadge({ grade, score }: { grade: string | null; score?: number | null }) {
  if (!grade) return <span className="text-slate-400">Not scored</span>;
  return <Badge tone={GRADE_TONE[grade] ?? 'gray'}>{score !== undefined && score !== null ? `${score} · ` : ''}{grade}</Badge>;
}
const STATE_TONE: Record<string, Tone> = {
  IMPORTED: 'gray', PROFILED: 'gray', ENRICHMENT_PENDING: 'blue', NEEDS_QC: 'amber', APPROVED: 'green', EXPORT_READY: 'green', EXPORTED: 'brand', PROMOTED: 'brand',
  REJECTED: 'red', BLOCKED: 'red', MERGED: 'violet', FAILED: 'red',
};
export function RecordStateBadge({ value }: { value: string }) {
  return <Badge tone={STATE_TONE[value] ?? 'gray'}>{humanize(value.toLowerCase())}</Badge>;
}
const SEVERITY_TONE: Record<string, Tone> = { error: 'red', warning: 'amber', info: 'blue' };
export function SeverityBadge({ value }: { value: string }) {
  return <Badge tone={SEVERITY_TONE[value] ?? 'gray'}>{humanize(value)}</Badge>;
}

export const FIELD_LABELS: Record<string, string> = {
  first_name: 'First name', last_name: 'Last name', full_name: 'Full name', business_email: 'Business email', direct_phone: 'Direct phone', mobile_phone: 'Mobile', alternate_phone: 'Alternate phone',
  job_title: 'Job title', seniority: 'Seniority', department: 'Department', job_function: 'Job function', company_name: 'Company', company_website: 'Website', company_domain: 'Company domain',
  industry: 'Industry', sub_industry: 'Sub-industry', employee_size: 'Employees', revenue_range: 'Revenue', country: 'Country', state: 'State / region', city: 'City', postal_code: 'Postal code',
  linkedin_url: 'LinkedIn', company_linkedin_url: 'Company LinkedIn', company_phone: 'Company phone', timezone: 'Time zone',
};
export const fieldLabel = (k: string) => FIELD_LABELS[k] ?? humanize(k);
export const personName = (v: Record<string, any> | null | undefined) => [v?.first_name, v?.last_name].filter(Boolean).join(' ') || v?.full_name || '—';

/** Full record view: values before and after, checks, provenance, screening, enrichment and QC history. */
export function RecordSheet({ recordId, onClose }: { recordId: string | null; onClose: () => void }) {
  const { data: r, isLoading, error, refetch } = useQuery({ queryKey: ['dice-record', recordId], queryFn: () => api.get(`${DI}/records/${recordId}`), enabled: !!recordId });
  const fields = r ? [...new Set([...Object.keys(r.source ?? {}), ...Object.keys(r.current ?? {})])].sort((a, b) => Object.keys(FIELD_LABELS).indexOf(a) - Object.keys(FIELD_LABELS).indexOf(b)) : [];
  return (
    <Dialog open={!!recordId} onOpenChange={(v) => !v && onClose()}>
      <SheetContent wide title={r ? personName(r.current) : 'Record'} description={r ? `${r.projectCode} · row ${r.rowNo} of ${r.import?.fileName ?? 'import'}` : undefined}>
        {isLoading ? (
          <Skeleton className="h-96" />
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
        ) : r ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <RecordStateBadge value={r.state} />
              <GradeBadge grade={r.grade} score={r.qualityScore} />
              <ScreeningBadge value={r.screeningStatus} />
              <EmailStatusBadge value={r.emailStatus} />
              <PhoneStatusBadge value={r.phoneStatus} />
              {r.dupStatus !== 'none' && <Badge tone="violet">Duplicate: {humanize(r.dupStatus)}</Badge>}
            </div>
            {!r.readiness.ready && r.state !== 'PROMOTED' && (
              <Notice tone="amber"><span className="font-medium">Not campaign-ready:</span> {r.readiness.reasons.join('; ')}</Notice>
            )}
            <Tabs defaultValue="values">
              <TabsList>
                <TabsTrigger value="values">Values</TabsTrigger>
                <TabsTrigger value="issues" count={r.issues.length}>Issues</TabsTrigger>
                <TabsTrigger value="score">Score</TabsTrigger>
                <TabsTrigger value="provenance" count={r.provenance.length}>Changes</TabsTrigger>
                <TabsTrigger value="screening" count={r.screenings.length}>Screening</TabsTrigger>
                <TabsTrigger value="enrichment" count={r.enrichment.length}>Enrichment</TabsTrigger>
                <TabsTrigger value="qc" count={r.qcReviews.length}>QC</TabsTrigger>
                <TabsTrigger value="raw">Raw row</TabsTrigger>
              </TabsList>
              <TabsContent value="values" className="pt-3">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-500"><th className="py-1.5 pr-3 font-medium">Field</th><th className="py-1.5 pr-3 font-medium">Supplied</th><th className="py-1.5 font-medium">Current</th></tr></thead>
                  <tbody>
                    {fields.map((f) => {
                      const before = r.source?.[f];
                      const after = r.current?.[f];
                      const changed = (before ?? '') !== (after ?? '');
                      return (
                        <tr key={f} className="border-t border-slate-100 align-top">
                          <td className="py-1.5 pr-3 text-slate-600">{fieldLabel(f)}{r.overrides?.[f] && <Badge tone="brand" className="ml-1.5">edited</Badge>}</td>
                          <td className="py-1.5 pr-3 font-mono text-xs text-slate-500 [overflow-wrap:anywhere]">{before ?? '—'}</td>
                          <td className={`py-1.5 font-mono text-xs [overflow-wrap:anywhere] ${changed ? 'text-emerald-800' : 'text-slate-900'}`}>{after ?? '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {Object.keys(r.extra ?? {}).length > 0 && (
                  <div className="mt-4"><p className="mb-1 text-xs font-medium text-slate-500">Custom fields</p><DefinitionList items={Object.entries(r.extra).map(([k, v]) => [k, String(v)])} /></div>
                )}
              </TabsContent>
              <TabsContent value="issues" className="pt-3">
                {r.issues.length ? (
                  <ul className="space-y-2">
                    {r.issues.map((i: any) => (
                      <li key={i.id} className="flex items-start gap-2 text-sm"><SeverityBadge value={i.severity} /><div><span className="font-medium">{fieldLabel(i.field)}</span> · {i.message}{i.suggestion && <span className="text-slate-500"> (suggested: {i.suggestion})</span>}</div></li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-slate-500">No open issues.</p>}
                <p className="mt-4 text-xs text-slate-500">Checks run: {r.checks?.length ?? 0}. Verification confidence {r.verificationConfidence ?? '—'}.</p>
              </TabsContent>
              <TabsContent value="score" className="pt-3">
                {Array.isArray(r.scoreBreakdown) ? (
                  <table className="w-full text-sm">
                    <tbody>
                      {r.scoreBreakdown.map((l: any) => (
                        <tr key={l.category} className="border-t border-slate-100 align-top"><td className="py-1.5 pr-3 capitalize text-slate-600">{l.category}</td><td className="py-1.5 pr-3 tabular-nums">{l.earned} / {l.weight}</td><td className="py-1.5 text-xs text-slate-500">{(l.reasons ?? []).join('; ')}</td></tr>
                      ))}
                      <tr className="border-t border-slate-200 font-medium"><td className="py-1.5 pr-3">Total</td><td className="py-1.5 pr-3 tabular-nums">{r.qualityScore} / 100</td><td className="py-1.5 text-xs text-slate-500">{r.grade}</td></tr>
                    </tbody>
                  </table>
                ) : <p className="text-sm text-slate-500">Not scored yet. Run cleansing.</p>}
              </TabsContent>
              <TabsContent value="provenance" className="pt-3">
                {r.provenance.length ? (
                  <ul className="space-y-2 text-sm">
                    {r.provenance.map((p: any) => (
                      <li key={p.id} className="rounded-md border border-slate-100 p-2">
                        <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{fieldLabel(p.field)}</span><Badge>{humanize(p.origin)}</Badge>{p.provider && <Badge tone="blue">{p.provider}</Badge>}<span className="ml-auto text-xs text-slate-500">{fmtDateTime(p.createdAt)} · {p.actor ?? 'system'}</span></div>
                        <p className="mt-1 font-mono text-xs"><span className="text-slate-500 line-through">{p.previousValue ?? '∅'}</span> → <span className="text-emerald-800">{p.newValue ?? '∅'}</span></p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-slate-500">No changes beyond automatic standardisation.</p>}
              </TabsContent>
              <TabsContent value="screening" className="pt-3">
                {r.screenings.length ? (
                  <ul className="space-y-2 text-sm">
                    {r.screenings.map((s: any) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-2"><ScreeningBadge value={s.result} /><span>{humanize(s.stage)}</span><span className="text-xs text-slate-500">{fmtDateTime(s.createdAt)}</span>
                        {(s.matches ?? []).map((m: any, i: number) => <Badge key={i} tone={m.vault === 'dnc' || m.vault === 'contact_flag' ? 'red' : 'amber'}>{m.error ? `error: ${m.error}` : `${m.vault} · ${m.kind} · ${m.scope}${m.source ? ` · ${humanize(m.source)}` : ''}`}</Badge>)}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-slate-500">Not screened yet.</p>}
              </TabsContent>
              <TabsContent value="enrichment" className="pt-3">
                {r.enrichment.length ? (
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-slate-500"><th className="py-1.5 pr-2 font-medium">Field</th><th className="py-1.5 pr-2 font-medium">Candidate</th><th className="py-1.5 pr-2 font-medium">Source</th><th className="py-1.5 pr-2 font-medium">Confidence</th><th className="py-1.5 font-medium">Status</th></tr></thead>
                    <tbody>
                      {r.enrichment.map((e: any) => (
                        <tr key={e.id} className="border-t border-slate-100"><td className="py-1.5 pr-2">{fieldLabel(e.field)}</td><td className="py-1.5 pr-2 font-mono text-xs">{e.candidateValue}</td><td className="py-1.5 pr-2 text-xs">{e.providerKey}{e.aiGenerated ? ' (AI)' : ''}</td><td className="py-1.5 pr-2 tabular-nums">{Math.round(e.confidence * 100)}%</td><td className="py-1.5"><Badge tone={e.status === 'approved' ? 'green' : e.status === 'rejected' ? 'red' : 'amber'}>{humanize(e.status)}</Badge></td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="text-sm text-slate-500">No enrichment candidates.</p>}
                <ManualResearch recordId={r.id} onSaved={() => refetch()} />
              </TabsContent>
              <TabsContent value="qc" className="pt-3">
                {r.qcReviews.length ? (
                  <ul className="space-y-2 text-sm">{r.qcReviews.map((q: any) => <li key={q.id}><Badge tone={q.decision === 'approve' ? 'green' : q.decision === 'reject' ? 'red' : 'amber'}>{humanize(q.decision)}</Badge> <span className="text-slate-600">{q.reviewer} · {fmtDateTime(q.createdAt)}</span>{q.comment && <p className="mt-0.5 text-slate-700">{q.comment}</p>}</li>)}</ul>
                ) : <p className="text-sm text-slate-500">Not reviewed yet.</p>}
                {r.corrections.length > 0 && (
                  <div className="mt-4"><p className="mb-1 text-xs font-medium text-slate-500">Proposed corrections</p>
                    <ul className="space-y-1 text-sm">{r.corrections.map((c: any) => <li key={c.id}>{fieldLabel(c.field)}: <span className="font-mono text-xs">{c.oldValue ?? '∅'} → {c.newValue}</span> <Badge>{humanize(c.status)}</Badge> <span className="text-xs text-slate-500">{c.proposedBy}</span></li>)}</ul>
                  </div>
                )}
              </TabsContent>
              <TabsContent value="raw" className="pt-3">
                <p className="mb-2 text-xs text-slate-500">Exactly as supplied in {r.import?.fileName} (SHA-256 {String(r.import?.sha256 ?? '').slice(0, 12)}…). Raw values are never changed.</p>
                <DefinitionList items={Object.entries(r.raw ?? {}).map(([k, v]) => [k, <span key={k} className="whitespace-pre font-mono text-xs">{JSON.stringify(v)}</span>])} />
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
      </SheetContent>
    </Dialog>
  );
}

const ENRICHABLE = ['industry', 'sub_industry', 'employee_size', 'revenue_range', 'company_website', 'company_linkedin_url', 'company_phone', 'seniority', 'department', 'job_function', 'city', 'state', 'country', 'timezone'];

/** A person's own research, recorded as a pending candidate with its source. */
function ManualResearch({ recordId, onSaved }: { recordId: string; onSaved: () => void }) {
  const can = useCan();
  const [f, setF] = useState({ field: 'industry', value: '', sourceRef: '' });
  const [busy, setBusy] = useState(false);
  if (!can('data_intelligence.enrichment.run')) return null;
  return (
    <form
      className="mt-4 rounded-md border border-slate-200 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api.post(`${DI}/enrichment/manual`, { recordId, ...f, sourceRef: f.sourceRef || undefined });
          toast.success('Added for review');
          setF({ ...f, value: '', sourceRef: '' });
          onSaved();
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="mb-2 text-xs font-medium text-slate-500">Add a researched value</p>
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Field" value={f.field} onChange={(e) => setF({ ...f, field: e.target.value })} className="w-40">{ENRICHABLE.map((k) => <option key={k} value={k}>{fieldLabel(k)}</option>)}</Select>
        <input aria-label="Value" className="h-9 flex-1 rounded-md border border-slate-300 px-2 text-sm" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} placeholder="Value" />
        <input aria-label="Source" className="h-9 flex-1 rounded-md border border-slate-300 px-2 text-sm" value={f.sourceRef} onChange={(e) => setF({ ...f, sourceRef: e.target.value })} placeholder="Where it came from (URL, call, document)" />
        <Button size="sm" type="submit" loading={busy} disabled={!f.value.trim()}>Add</Button>
      </div>
    </form>
  );
}

/** Card with a title for a block of the page. */
export function Block({ title, description, actions, children }: { title: string; description?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} actions={actions} />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

export function pct(n: number | null | undefined, total: number | null | undefined) {
  if (!total || n === null || n === undefined) return '—';
  return `${Math.round((n / total) * 1000) / 10}%`;
}
