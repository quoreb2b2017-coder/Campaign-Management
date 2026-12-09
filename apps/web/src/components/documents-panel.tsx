'use client';

import { DOCUMENT_CATEGORIES, SENSITIVE_DOCUMENT_CATEGORIES } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, History, Lock, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { FileDrop } from '@/components/file-drop';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, SheetContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { api, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtDate, fmtDateTime, humanize } from '@/lib/format';

/** Campaign document repository: upload, version, approve, download (every download is logged). */
export function DocumentsPanel({ campaignId, showCampaign }: { campaignId?: string; showCampaign?: boolean }) {
  const can = useCan();
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['documents', campaignId ?? 'all', category], queryFn: () => api.get(`/documents${qs({ campaignId, category })}`) });
  const [upload, setUpload] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState({ title: '', category: 'campaign_brief', expiresOn: '' });
  const [detail, setDetail] = useState<string | null>(null);
  const { data: doc } = useQuery({ queryKey: ['document', detail], queryFn: () => api.get(`/documents/${detail}`), enabled: !!detail });
  const [verFile, setVerFile] = useState<File | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['documents'] }); qc.invalidateQueries({ queryKey: ['document', detail] }); };

  const send = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      fd.append('campaignId', campaignId!);
      fd.append('category', meta.category);
      fd.append('title', meta.title || file!.name);
      if (meta.expiresOn) fd.append('expiresOn', meta.expiresOn);
      return api.upload('/documents', fd);
    },
    onSuccess: () => { toast.success('Document uploaded'); setUpload(false); setFile(null); setMeta({ title: '', category: 'campaign_brief', expiresOn: '' }); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const newVersion = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', verFile!); return api.upload(`/documents/${detail}/versions`, fd); },
    onSuccess: (r) => { toast.success(`Version ${r.versionNo} uploaded; earlier versions kept`); setVerFile(null); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const approve = useMutation({ mutationFn: (v: number) => api.post(`/documents/${detail}/versions/${v}/approve`), onSuccess: (_r, v) => { toast.success(`Version ${v} approved`); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });

  const categories = DOCUMENT_CATEGORIES.filter((c) => can('documents.sensitive') || !SENSITIVE_DOCUMENT_CATEGORIES.includes(c));

  return (
    <>
      <DataTable
        storageKey="documents"
        loading={isLoading}
        data={data}
        onRowClick={(d: any) => setDetail(d.id)}
        emptyTitle="No documents yet"
        emptyDescription={campaignId ? 'Upload the brief, SOW, TAL, suppression list, scripts and guidelines here.' : undefined}
        toolbar={
          <>
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="h-8 w-56 text-[13px]" aria-label="Category">
              <option value="">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
            </Select>
            <div className="flex-1" />
            {campaignId && can('documents.manage') && <Button size="sm" onClick={() => setUpload(true)}><Plus />Upload document</Button>}
          </>
        }
        columns={[
          { header: 'Document', id: 'title', cell: ({ row: { original: d } }) => <div><p className="flex items-center gap-1.5 font-medium text-slate-900">{d.isSensitive && <Lock className="h-3.5 w-3.5 text-amber-600" />}{d.title}</p><p className="text-xs text-slate-500">{d.fileName}</p></div> },
          { header: 'Category', id: 'category', cell: ({ row }) => humanize(row.original.category) },
          ...(showCampaign ? [{ header: 'Campaign', id: 'campaign', cell: ({ row }: any) => <span className="font-mono text-xs">{row.original.campaignCode}</span> }] : []),
          { header: 'Version', id: 'version', cell: ({ row }) => `v${row.original.currentVersion}` },
          { header: 'Approval', id: 'approval', cell: ({ row }) => <StatusBadge value={row.original.approvalStatus} /> },
          { header: 'Size', id: 'size', cell: ({ row }) => fmtBytes(row.original.sizeBytes) },
          { header: 'Uploaded', id: 'uploaded', cell: ({ row }) => <span className="text-xs">{fmtDateTime(row.original.uploadedAt)} · {row.original.uploadedBy}</span> },
          { header: 'Expires', id: 'expires', cell: ({ row }) => fmtDate(row.original.expiresOn) },
        ]}
      />
      <Dialog open={upload} onOpenChange={setUpload}>
        <DialogContent title="Upload document" description="XLSX, CSV, PDF, DOCX, PPTX, TXT and images up to 50 MB." footer={<><Button variant="secondary" onClick={() => setUpload(false)}>Cancel</Button><Button onClick={() => send.mutate()} disabled={!file} loading={send.isPending}><Upload />Upload</Button></>}>
          <div className="space-y-4">
            <FileDrop file={file} onFile={(f) => { setFile(f); if (f && !meta.title) setMeta((m) => ({ ...m, title: f.name.replace(/\.[^.]+$/, '') })); }} />
            <Field label="Title"><Input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Category" hint={SENSITIVE_DOCUMENT_CATEGORIES.includes(meta.category as never) ? 'Restricted: only people with contract access can open it' : undefined}>
                <Select value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>{categories.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select>
              </Field>
              <Field label="Expiry date"><Input type="date" value={meta.expiresOn} onChange={(e) => setMeta({ ...meta, expiresOn: e.target.value })} /></Field>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <SheetContent title={doc?.title ?? 'Document'} description={doc ? `${humanize(doc.category)} · ${doc.versions.length} version(s)` : undefined}>
          {doc && (
            <div className="space-y-5">
              <ol className="space-y-2">
                {doc.versions.map((v: any) => (
                  <li key={v.versionNo} className="flex items-center gap-3 rounded-md border border-slate-100 px-3 py-2">
                    <History className="h-4 w-4 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">v{v.versionNo} · {v.fileName}</p>
                      <p className="text-xs text-slate-500">{fmtDateTime(v.uploadedAt)} · {v.uploadedBy} · {fmtBytes(v.sizeBytes)}</p>
                      <p className="truncate font-mono text-2xs text-slate-400" title={v.sha256}>SHA-256 {v.sha256.slice(0, 16)}…</p>
                    </div>
                    <StatusBadge value={v.approvalStatus} />
                    {can('documents.manage') && v.approvalStatus !== 'approved' && <Button size="sm" variant="secondary" onClick={() => approve.mutate(v.versionNo)}>Approve</Button>}
                    <Button size="icon" variant="ghost" asChild><a href={`/api/v1/documents/${doc.id}/versions/${v.versionNo}/download`} aria-label="Download"><Download /></a></Button>
                  </li>
                ))}
              </ol>
              {can('documents.manage') && (
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <p className="text-sm font-medium">Replace with a new version</p>
                  <FileDrop file={verFile} onFile={setVerFile} hint="Earlier versions are never overwritten" />
                  <Button disabled={!verFile} loading={newVersion.isPending} onClick={() => newVersion.mutate()}><Upload />Upload version {doc.currentVersion + 1}</Button>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Dialog>
    </>
  );
}
