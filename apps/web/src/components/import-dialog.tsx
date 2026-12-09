'use client';

import { LEAD_SOURCES } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FileDrop } from '@/components/file-drop';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/form';
import { Notice, Progress } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { fmtNumber, humanize } from '@/lib/format';

/** Two-step import: preview with column mapping, then a background job with progress and per-row errors. */
export function ImportDialog({ campaignId, open, onOpenChange }: { campaignId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [source, setSource] = useState('quore_database');
  const [jobId, setJobId] = useState<string | null>(null);
  useEffect(() => { if (!open) { setFile(null); setPreview(null); setJobId(null); } }, [open]);

  const doPreview = useMutation({
    mutationFn: (f: File) => { const fd = new FormData(); fd.append('file', f); return api.upload('/imports/preview', fd); },
    onSuccess: (p) => { setPreview(p); setMapping(p.mapping); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const start = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); fd.append('source', source); fd.append('mapping', JSON.stringify(mapping)); return api.upload(`/campaigns/${campaignId}/imports`, fd); },
    onSuccess: (r) => { toast.success(`Import started: ${r.totalRows} rows queued`); setJobId(r.id); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const { data: job } = useQuery({
    queryKey: ['import', jobId],
    queryFn: () => api.get(`/imports/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (q) => (['completed', 'failed'].includes(q.state.data?.status) ? false : 1000),
  });
  useEffect(() => {
    if (job?.status === 'completed') { qc.invalidateQueries({ queryKey: ['leads'] }); qc.invalidateQueries({ queryKey: ['lead-stage-counts'] }); qc.invalidateQueries({ queryKey: ['campaign', campaignId] }); qc.invalidateQueries({ queryKey: ['imports'] }); }
  }, [job?.status, qc, campaignId]);
  const hasEmail = Object.values(mapping).includes('business_email');
  const done = job && ['completed', 'failed'].includes(job.status);
  const processed = job ? job.createdCount + job.duplicateCount + job.errorCount : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Import leads" description="CSV or XLSX. Contacts are matched by email, so nobody is duplicated across campaigns; suppressed and DNC contacts are rejected." className="max-w-2xl"
        footer={jobId ? <Button onClick={() => onOpenChange(false)} disabled={!done}>Close</Button> : <><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => start.mutate()} disabled={!preview || !hasEmail} loading={start.isPending}><Upload />Import {preview ? fmtNumber(preview.totalRows) : ''} rows</Button></>}>
        {!jobId ? (
          <div className="space-y-4">
            <FileDrop file={file} accept=".csv,.xlsx" onFile={(f) => { setFile(f); setPreview(null); if (f) doPreview.mutate(f); }} hint="Headers like First Name, Email, Job Title, Company, Website, Phone, Country map automatically" />
            <Field label="Lead source"><Select value={source} onChange={(e) => setSource(e.target.value)}>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select></Field>
            {preview && (
              <>
                {!hasEmail && <Notice tone="red">Map one column to Business Email to continue.</Notice>}
                <div className="max-h-64 overflow-y-auto rounded-md border border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50"><tr><th className="px-3 py-2 text-left font-medium">File column</th><th className="px-3 py-2 text-left font-medium">Sample</th><th className="px-3 py-2 text-left font-medium">Leadsmatics field</th></tr></thead>
                    <tbody>
                      {preview.headers.map((h: string) => (
                        <tr key={h} className="border-t border-slate-100">
                          <td className="px-3 py-1.5 font-medium">{h}</td>
                          <td className="max-w-[160px] truncate px-3 py-1.5 text-slate-500">{preview.sample[0]?.[h]}</td>
                          <td className="px-3 py-1.5">
                            <Select value={mapping[h] ?? ''} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })} className="h-7 text-xs">
                              <option value="">— Skip —</option>
                              {preview.fields.map((f: any) => <option key={f.key} value={f.key}>{f.label}</option>)}
                            </Select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <div className="h-5 w-5 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />}
              <p className="text-sm font-medium">{job ? humanize(job.status) : 'Queued'} · {fmtNumber(processed)} of {fmtNumber(job?.totalRows)} rows</p>
            </div>
            <Progress value={job?.totalRows ? (processed / job.totalRows) * 100 : 0} />
            {job && (
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-md bg-emerald-50 p-3"><p className="text-lg font-semibold text-emerald-700">{fmtNumber(job.createdCount)}</p><p className="text-xs">New leads</p></div>
                <div className="rounded-md bg-slate-50 p-3"><p className="text-lg font-semibold">{fmtNumber(job.duplicateCount)}</p><p className="text-xs">Already in campaign</p></div>
                <div className="rounded-md bg-red-50 p-3"><p className="text-lg font-semibold text-red-700">{fmtNumber(job.errorCount)}</p><p className="text-xs">Rejected</p></div>
              </div>
            )}
            {job?.errors?.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-md border border-red-100 bg-red-50/40 p-2 text-xs">
                {job.errors.slice(0, 200).map((e: any, i: number) => <p key={i}>Row {e.row}: {e.message}</p>)}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
