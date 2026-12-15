'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DI, JobProgress, ProjectScoped, RecordSheet, RunJobButton, useJobWatcher } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, Notice, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fmtNumber } from '@/lib/format';

export default function StandardizationPage() {
  return (
    <>
      <PageHeader title="Data standardization" description="How values were normalised: names, emails, E.164 phones, countries and regions, websites and domains, LinkedIn URLs, job titles, sizes and industries." />
      <ProjectScoped>{(projectId) => <Body projectId={projectId} />}</ProjectScoped>
    </>
  );
}

function Body({ projectId }: { projectId: string }) {
  const watcher = useJobWatcher();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['dice-standardization', projectId], queryFn: () => api.get(`${DI}/standardization?projectId=${projectId}`) });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <RunJobButton projectId={projectId} type="cleanse" perm="data_intelligence.cleanse.run" watcher={watcher} label="Re-run standardisation" />
        <p className="text-sm text-slate-500">Uses the project's rule version (title dictionary, industry aliases, required fields).</p>
      </div>
      <JobProgress job={watcher.job} />
      <Notice tone="blue" className="mb-4">The supplied values are never changed. Standardised values sit beside them, and anything a person or a provider changed afterwards is shown as an edit with its source.</Notice>
      {isLoading ? <Skeleton className="h-96" /> : !data?.length ? (
        <Card><EmptyState title="Nothing standardised yet" description="Run cleansing to standardise the imported values." /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.map((f: any) => (
            <Card key={f.field}>
              <CardHeader title={f.label} description={`${fmtNumber(f.present)} supplied · ${fmtNumber(f.changed)} normalised${f.derived ? ` · ${fmtNumber(f.derived)} derived from other fields` : ''}`} />
              <CardBody className="p-0">
                {f.samples.length ? (
                  <table className="w-full text-xs">
                    <tbody>
                      {f.samples.map((s: any, i: number) => (
                        <tr key={i} className="cursor-pointer border-t border-slate-100 first:border-0 hover:bg-slate-50" onClick={() => setOpen(s.recordId)}>
                          <td className="w-1/2 px-4 py-1.5 font-mono text-slate-500 [overflow-wrap:anywhere]">{s.before ?? <span className="italic">empty</span>}</td>
                          <td className="px-4 py-1.5 font-mono text-emerald-800 [overflow-wrap:anywhere]">{s.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="px-4 py-3 text-sm text-slate-500">All supplied values were already standard.</p>}
              </CardBody>
            </Card>
          ))}
        </div>
      )}
      <RecordSheet recordId={open} onClose={() => setOpen(null)} />
    </>
  );
}
