'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable } from '@/components/data-table';
import { DI, fieldLabel } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

export default function MappingPage() {
  const router = useRouter();
  const { data: templates, isLoading } = useQuery({ queryKey: ['dice-templates'], queryFn: () => api.get(`${DI}/mapping-templates`) });
  const { data: imports } = useQuery({ queryKey: ['dice-imports'], queryFn: () => api.get(`${DI}/imports`) });
  const waiting = (imports ?? []).filter((i: any) => i.status === 'uploaded');
  return (
    <>
      <PageHeader title="Field mapping" description="Map uploaded columns to Leadsmatics fields. Save a mapping as a template to reuse it for the same supplier or client format." />
      <Card className="mb-4">
        <CardHeader title="Uploads waiting for a mapping" />
        {waiting.length ? (
          <table className="w-full text-sm">
            <tbody>
              {waiting.map((i: any) => (
                <tr key={i.id} className="border-t border-slate-100 first:border-0">
                  <td className="px-4 py-2"><Link href={`${DI}/imports/${i.id}`} className="font-medium text-brand-700 hover:underline">{i.fileName}</Link></td>
                  <td className="px-4 py-2 text-slate-600">{i.projectCode} · {i.projectName}</td>
                  <td className="px-4 py-2 text-slate-500">{i.by} · {fmtDateTime(i.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <CardBody><p className="text-sm text-slate-500">Nothing waiting. New uploads appear here until their columns are mapped.</p></CardBody>}
      </Card>
      <Card>
        <CardHeader title="Saved templates" description="Applied from the mapping screen; only columns present in the new file are used." />
        {isLoading ? <Skeleton className="m-4 h-32" /> : !templates?.length ? <EmptyState title="No templates yet" description="Tick “Save as a mapping template” when you import a file." /> : (
          <DataTable
            storageKey="dice-templates"
            data={templates}
            columns={[
              { header: 'Template', accessorKey: 'name' },
              { header: 'Columns', id: 'cols', cell: ({ row }) => <div className="flex max-w-2xl flex-wrap gap-1">{Object.entries(row.original.mapping as Record<string, string>).map(([h, f]) => <Badge key={h}>{h} → {fieldLabel(f)}</Badge>)}{Object.entries((row.original.customFields ?? {}) as Record<string, string>).map(([h, f]) => <Badge key={h} tone="violet">{h} → custom “{f}”</Badge>)}</div> },
              { header: 'Created', id: 'at', cell: ({ row }) => fmtDateTime(row.original.createdAt) },
            ]}
            onRowClick={() => router.push(`${DI}/imports`)}
          />
        )}
      </Card>
    </>
  );
}
