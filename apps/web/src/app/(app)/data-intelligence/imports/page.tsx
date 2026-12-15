'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { FileUp, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { DI, JobStatusBadge, ProjectPicker, useProjectId } from '@/components/dice';
import { FileDrop } from '@/components/file-drop';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtDateTime, fmtNumber } from '@/lib/format';

const STATUS: Record<string, string> = { uploaded: 'queued', parsing: 'running', parsed: 'completed', failed: 'failed', cancelled: 'cancelled' };

export default function ImportsPage() {
  const can = useCan();
  const router = useRouter();
  const [projectId, setProjectId] = useProjectId();
  const { data, isLoading } = useQuery({ queryKey: ['dice-imports'], queryFn: () => api.get(`${DI}/imports`), refetchInterval: 10_000 });
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const up = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); fd.append('projectId', projectId); return api.upload(`${DI}/imports`, fd); },
    onSuccess: (r) => { toast.success('File accepted. Check the column mapping.'); router.push(`${DI}/imports/${r.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Data imports" description="Every file uploaded into a cleansing project, with its checksum, format and parsing result." actions={can('data_intelligence.import') && <Button onClick={() => setOpen(true)}><Upload />Upload file</Button>} />
      <DataTable
        storageKey="dice-imports"
        loading={isLoading}
        data={data}
        onRowClick={(r: any) => router.push(`${DI}/imports/${r.id}`)}
        emptyTitle="No files uploaded"
        emptyDescription="Upload a CSV, XLSX or JSON file into a cleansing project."
        columns={[
          { header: 'File', id: 'file', cell: ({ row }) => <div><p className="font-medium text-slate-900">{row.original.fileName}</p><p className="text-xs text-slate-500">{fmtBytes(Number(row.original.fileSize))}</p></div> },
          { header: 'Project', id: 'project', cell: ({ row }) => <Link href={`${DI}/projects/${row.original.projectId}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{row.original.projectCode} · {row.original.projectName}</Link> },
          { header: 'Format', id: 'format', cell: ({ row }) => <Badge>{String(row.original.format).toUpperCase()}</Badge> },
          { header: 'Status', id: 'status', cell: ({ row }) => <div className="flex items-center gap-2"><JobStatusBadge status={STATUS[row.original.status] ?? row.original.status} />{row.original.status === 'uploaded' && <span className="text-xs text-brand-700">needs mapping</span>}</div> },
          { header: 'Rows', id: 'rows', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.parsedRows ?? row.original.totalRows)}</span> },
          { header: 'Rows with problems', id: 'err', cell: ({ row }) => <span className="tabular-nums">{fmtNumber(row.original.errorRows)}</span> },
          { header: 'Uploaded by', accessorKey: 'by' },
          { header: 'Uploaded', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Upload a file" description="The file is checked (type, macros, compression ratio, size) before anything is stored." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => up.mutate()} disabled={!file || !projectId} loading={up.isPending}><FileUp />Upload and preview</Button></>}>
          <div className="space-y-4">
            <Field label="Project" required><ProjectPicker value={projectId} onChange={setProjectId} /></Field>
            <FileDrop file={file} onFile={setFile} accept=".csv,.tsv,.txt,.xlsx,.json,.ndjson" hint="CSV, TSV, XLSX, JSON or NDJSON" />
            <Notice tone="blue">Identical files (same SHA-256) are refused within a project, so the same data cannot be imported twice by accident.</Notice>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
