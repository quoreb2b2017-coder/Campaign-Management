'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Play, ScanSearch, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm';
import { DI, JobProgress, JobStatusBadge, useJobWatcher } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { DefinitionList, ErrorState, Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtDateTime, fmtNumber } from '@/lib/format';

type Choice = { kind: 'field'; key: string } | { kind: 'custom'; name: string } | { kind: 'ignore' };

export default function ImportPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const { data: imp, isLoading, error, refetch } = useQuery({ queryKey: ['dice-import', id], queryFn: () => api.get(`${DI}/imports/${id}`) });
  const watcher = useJobWatcher(() => refetch());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [saveTpl, setSaveTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);

  useEffect(() => {
    if (!imp) return;
    const c: Record<string, Choice> = {};
    for (const h of imp.headers as string[]) {
      if (imp.mapping[h]) c[h] = { kind: 'field', key: imp.mapping[h] };
      else if (imp.customFields[h]) c[h] = { kind: 'custom', name: imp.customFields[h] };
      else c[h] = { kind: 'ignore' };
    }
    setChoices(c);
  }, [imp]);

  const mapping = useMemo(() => Object.fromEntries(Object.entries(choices).filter(([, c]) => c.kind === 'field').map(([h, c]) => [h, (c as any).key])), [choices]);
  const custom = useMemo(() => Object.fromEntries(Object.entries(choices).filter(([, c]) => c.kind === 'custom' && (c as any).name).map(([h, c]) => [h, (c as any).name])), [choices]);
  const used = Object.values(mapping);
  const dupTargets = used.filter((v, i) => used.indexOf(v) !== i);
  const hasIdentity = ['business_email', 'direct_phone', 'mobile_phone', 'linkedin_url'].some((k) => used.includes(k)) || ((used.includes('last_name') || used.includes('full_name')) && used.includes('company_name'));
  const badCustom = Object.values(custom).filter((n) => !/^[a-z][a-z0-9_]{1,40}$/.test(String(n)));

  const sheet = useMutation({ mutationFn: (sheetName: string) => api.post(`${DI}/imports/${id}/sheet`, { sheetName }), onSuccess: () => refetch(), onError: (e) => toast.error(errorMessage(e)) });
  const process = useMutation({
    mutationFn: async () => {
      await api.post(`${DI}/imports/${id}/map`, { mapping, customFields: custom, ...(saveTpl && tplName.trim() ? { saveTemplate: { name: tplName.trim() } } : {}) });
      return api.post(`${DI}/imports/${id}/process`);
    },
    onSuccess: (j) => { watcher.watch(j.id); refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const profile = useMutation({ mutationFn: () => api.post(`${DI}/imports/${id}/profile`), onSuccess: (j) => watcher.watch(j.id), onError: (e) => toast.error(errorMessage(e)) });
  const cancel = useMutation({ mutationFn: () => api.post(`${DI}/imports/${id}/cancel`), onSuccess: () => { toast.success('Import cancelled'); setCancelOpen(false); refetch(); qc.invalidateQueries({ queryKey: ['dice-imports'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const applyTemplate = async (tid: string) => {
    if (!tid) return;
    const list = await api.get(`${DI}/mapping-templates`);
    const t = list.find((x: any) => x.id === tid);
    if (!t) return;
    const c = { ...choices };
    let n = 0;
    for (const h of imp.headers as string[]) {
      if (t.mapping[h]) { c[h] = { kind: 'field', key: t.mapping[h] }; n++; }
      else if (t.customFields?.[h]) { c[h] = { kind: 'custom', name: t.customFields[h] }; n++; }
    }
    setChoices(c);
    toast.success(`Template applied to ${n} columns`);
  };

  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  if (isLoading || !imp) return <Skeleton className="h-96" />;
  const editable = imp.status === 'uploaded' && can('data_intelligence.mapping.manage');
  const running = imp.jobs.find((j: any) => ['queued', 'running'].includes(j.status));
  const grouped = (imp.fields as any[]).reduce((acc: Record<string, any[]>, f) => ((acc[f.category] ??= []).push(f), acc), {});
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Data imports', href: `${DI}/imports` }, { label: imp.fileName }]}
        title={imp.fileName}
        meta={<>
          <Badge>{String(imp.format).toUpperCase()}</Badge>
          {imp.encoding && <span>{imp.encoding}</span>}
          {imp.delimiter && <span>delimiter “{imp.delimiter === '\t' ? 'tab' : imp.delimiter}”</span>}
          <span>{fmtBytes(Number(imp.fileSize))}</span>
          <span className="font-mono text-xs" title={imp.fileSha256}>SHA-256 {String(imp.fileSha256).slice(0, 12)}…</span>
          <JobStatusBadge status={imp.status === 'parsed' ? 'completed' : imp.status === 'uploaded' ? 'queued' : imp.status === 'parsing' ? 'running' : imp.status} />
        </>}
        actions={<>
          <Button asChild variant="secondary"><Link href={`${DI}/projects/${imp.projectId}`}>Open project<ArrowRight /></Link></Button>
          {['uploaded', 'failed'].includes(imp.status) && can('data_intelligence.import') && <Button variant="ghost" onClick={() => setCancelOpen(true)}><XCircle />Cancel import</Button>}
        </>}
      />
      <JobProgress job={watcher.job ?? running} />
      {imp.status === 'parsed' && (
        <Card className="mb-4">
          <CardHeader title="Imported" actions={can('data_intelligence.cleanse.run') && <Button variant="secondary" onClick={() => profile.mutate()} loading={profile.isPending} disabled={watcher.running}><ScanSearch />Profile this file</Button>} />
          <CardBody>
            <DefinitionList cols={4} items={[['Rows read', fmtNumber(imp.parsedRows)], ['Rows with problems', fmtNumber(imp.errorRows)], ['Parsed', fmtDateTime(imp.parsedAt)], ['Sheet', imp.sheetName ?? '—']]} />
            {imp.rowErrors?.length > 0 && (
              <div className="mt-4 max-h-56 overflow-auto rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                {imp.rowErrors.map((e: any, i: number) => <p key={i}>Row {e.row}: {e.message}</p>)}
              </div>
            )}
            <p className="mt-3 text-sm text-slate-600">Rows with problems are kept (raw values preserved) and flagged; next, run cleansing from the project page.</p>
          </CardBody>
        </Card>
      )}
      {imp.status === 'failed' && <Notice tone="red" className="mb-4">The import failed: {imp.error ?? imp.jobs[0]?.error ?? 'see processing history'}. Fix the cause and process again; rows already read are kept and are not duplicated.</Notice>}
      {imp.sheetNames.length > 1 && (
        <div className="mb-4 flex items-end gap-2">
          <Field label="Worksheet"><Select value={imp.sheetName ?? ''} disabled={!editable || sheet.isPending} onChange={(e) => sheet.mutate(e.target.value)} className="w-64">{imp.sheetNames.map((s: string) => <option key={s} value={s}>{s}</option>)}</Select></Field>
          <p className="pb-2 text-xs text-slate-500">Only one sheet is imported per upload. Formula cells use their last calculated value.</p>
        </div>
      )}
      <Card>
        <CardHeader
          title="Column mapping"
          description="Map each column to a Leadsmatics field, keep it as a custom field, or ignore it. Ignored columns stay in the raw row."
          actions={editable && imp.templates.length > 0 && (
            <Select aria-label="Apply template" defaultValue="" onChange={(e) => applyTemplate(e.target.value)} className="w-56"><option value="">Apply a saved template…</option>{imp.templates.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          )}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">Column in file</th><th className="px-4 py-2 font-medium">Sample values</th><th className="px-4 py-2 font-medium">Maps to</th></tr></thead>
            <tbody>
              {(imp.headers as string[]).map((h) => {
                const c = choices[h] ?? { kind: 'ignore' };
                const val = c.kind === 'field' ? `f:${c.key}` : c.kind === 'custom' ? 'custom' : '';
                const dup = c.kind === 'field' && dupTargets.includes(c.key);
                return (
                  <tr key={h} className="border-t border-slate-100 align-top">
                    <td className="px-4 py-2 font-medium text-slate-900">{h}</td>
                    <td className="max-w-xs px-4 py-2 font-mono text-xs text-slate-500">{(imp.preview as any[]).slice(0, 3).map((r, i) => <p key={i} className="truncate" title={String(r[h] ?? '')}>{String(r[h] ?? '') || '∅'}</p>)}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-2">
                        <Select aria-label={`Map ${h}`} disabled={!editable} value={val} onChange={(e) => {
                          const v = e.target.value;
                          setChoices({ ...choices, [h]: v.startsWith('f:') ? { kind: 'field', key: v.slice(2) } : v === 'custom' ? { kind: 'custom', name: h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40) || 'custom' } : { kind: 'ignore' } });
                        }} className={`w-64 ${dup ? 'border-red-400' : ''}`}>
                          <option value="">Ignore (keep in raw row only)</option>
                          {Object.entries(grouped).map(([cat, fs]) => <optgroup key={cat} label={cat}>{(fs as any[]).map((f) => <option key={f.key} value={`f:${f.key}`}>{f.label}{f.pii ? ' (personal data)' : ''}</option>)}</optgroup>)}
                          <option value="custom">Custom field…</option>
                        </Select>
                        {c.kind === 'custom' && <Input aria-label="Custom field name" disabled={!editable} value={c.name} onChange={(e) => setChoices({ ...choices, [h]: { kind: 'custom', name: e.target.value } })} className="w-48 font-mono text-xs" />}
                      </div>
                      {dup && <p className="mt-1 text-xs text-red-600">Another column already maps to this field; the first non-empty value wins.</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {editable && (
          <CardBody className="border-t border-slate-100">
            {!hasIdentity && <Notice tone="amber" className="mb-3">Map at least one identifying column: business email, a phone, LinkedIn, or a last name together with the company.</Notice>}
            {badCustom.length > 0 && <Notice tone="red" className="mb-3">Custom field names must be lower-case letters, digits and underscores, starting with a letter.</Notice>}
            {imp.mandatory?.missingRecommended?.length > 0 && <p className="mb-3 text-xs text-slate-500">Recommended but not mapped: {imp.mandatory.missingRecommended.join(', ')}.</p>}
            <div className="flex flex-wrap items-end gap-3">
              <Checkbox label="Save as a mapping template" checked={saveTpl} onChange={(e) => setSaveTpl(e.target.checked)} />
              {saveTpl && <Input value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Template name" className="w-64" />}
              <div className="ml-auto flex items-center gap-2">
                <span className="text-xs text-slate-500">{Object.keys(mapping).length} mapped · {Object.keys(custom).length} custom · {imp.headers.length - Object.keys(mapping).length - Object.keys(custom).length} ignored</span>
                <Button onClick={() => process.mutate()} loading={process.isPending} disabled={!hasIdentity || badCustom.length > 0 || (saveTpl && !tplName.trim()) || !can('data_intelligence.import')}><Play />Import {imp.format === 'xlsx' ? 'sheet' : 'file'}</Button>
              </div>
            </div>
          </CardBody>
        )}
        {!editable && imp.status === 'parsed' && <CardBody className="border-t border-slate-100"><p className="flex items-center gap-1.5 text-sm text-slate-600"><CheckCircle2 className="h-4 w-4 text-emerald-600" />Mapping is fixed once the file is imported.</p></CardBody>}
      </Card>
      <Card className="mt-4">
        <CardHeader title="Preview" description={`First ${imp.preview.length} rows exactly as in the file.`} />
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50"><tr>{(imp.headers as string[]).map((h) => <th key={h} className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-slate-600">{h}</th>)}</tr></thead>
            <tbody>{(imp.preview as any[]).map((r, i) => <tr key={i} className="border-t border-slate-100">{(imp.headers as string[]).map((h) => <td key={h} className="whitespace-pre px-3 py-1 font-mono text-slate-700">{String(r[h] ?? '')}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Card>
      <ConfirmDialog open={cancelOpen} onOpenChange={setCancelOpen} title="Cancel this import" description="Rows read so far are removed. The stored file is kept for the audit trail." confirmLabel="Cancel import" danger onConfirm={() => cancel.mutate()} loading={cancel.isPending} />
    </>
  );
}
