'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EndClientFormFields, endClientPayload, endClientValues } from '@/components/end-clients';
import { PageHeader } from '@/components/page';
import { PerformanceReport } from '@/components/performance-report';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DefinitionList, EmptyState, Notice, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function EndClientPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'overview');
  const { data: e } = useQuery({ queryKey: ['end-client', id], queryFn: () => api.get(`/end-clients/${id}`) });
  const { data: report } = useQuery({ queryKey: ['end-client-report', id], queryFn: () => api.get(`/end-clients/${id}/report`), enabled: tab === 'report' });
  const [edit, setEdit] = useState<any>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/end-clients/${id}`, endClientPayload(edit)),
    onSuccess: () => { toast.success('End client updated'); setEdit(null); qc.invalidateQueries({ queryKey: ['end-client', id] }); qc.invalidateQueries({ queryKey: ['end-clients'] }); },
    onError: (err) => toast.error(errorMessage(err)),
  });
  if (!e) return <Skeleton className="h-96" />;
  const active = e.advertisers.filter((a: any) => a.status === 'active');
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'End clients', href: '/end-clients' }, { label: e.code }]}
        title={e.name}
        description="End client (brand)"
        meta={<><span className="font-mono text-xs text-slate-500">{e.code}</span><StatusBadge value={e.status} />{e.rootDomain && <span>{e.rootDomain}</span>}</>}
        actions={can('clients.manage') && <Button variant="secondary" onClick={() => setEdit(endClientValues(e))}><Pencil />Edit</Button>}
      />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'overview' ? null : v })} className="mb-4">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="report">Report</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'overview' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            {active.length > 1 && <Notice tone="blue">This brand is promoted through {active.length} advertisers. Each advertiser keeps its own client-level suppression list; nothing is shared between them through the brand.</Notice>}
            <Card>
              <CardHeader title="Advertisers" description="Every advertiser relationship for this brand, including ended ones" />
              {!e.advertisers.length ? <EmptyState title="Not associated with an advertiser" description="Associate the brand from the advertiser's page or while creating a campaign." /> : (
                <table className="w-full text-[13px]">
                  <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Advertiser', 'Campaigns', 'Relationship', 'Since', 'Added by', 'Shared-brand confirmation'].map((h) => <th key={h} className="px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                  <tbody>{e.advertisers.map((a: any) => (
                    <tr key={a.id} className="border-t border-slate-100">
                      <td className="px-4 py-2.5"><Link className="font-medium text-brand-700 hover:underline" href={`/clients/${a.id}`}>{a.name}</Link> <span className="font-mono text-2xs text-slate-500">{a.code}</span>{a.note && <p className="text-xs text-slate-500">{a.note}</p>}</td>
                      <td className="px-4 py-2.5 tabular-nums"><Link className="hover:underline" href={`/campaigns?clientId=${a.id}&endClientId=${id}`}>{a.campaigns}</Link></td>
                      <td className="px-4 py-2.5"><StatusBadge value={a.status} /></td>
                      <td className="px-4 py-2.5">{fmtDate(a.since)}</td>
                      <td className="px-4 py-2.5">{a.createdBy ?? '—'}</td>
                      <td className="px-4 py-2.5">{a.sharedBrandConfirmedBy ?? '—'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </Card>
          </div>
          <Card>
            <CardHeader title="Brand details" />
            <CardBody><DefinitionList cols={2} items={[['Website', e.website], ['Root domain', e.rootDomain], ['Industry', e.industry], ['HQ country', e.headquartersCountry], ['LinkedIn', e.linkedinUrl], ['Created', fmtDate(e.createdAt)], ['Description', e.description]]} /></CardBody>
          </Card>
        </div>
      )}
      {tab === 'report' && (
        <PerformanceReport report={report} showAdvertiserColumn groups={report ? [
          { title: 'Campaigns by advertiser', rows: report.byAdvertiser, first: 'Advertiser' },
          { title: 'Qualification breakdown', rows: report.qualificationBreakdown, first: 'Qualification model' },
        ] : []} />
      )}
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        <DialogContent title="Edit end client" className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={() => save.mutate()} loading={save.isPending}>Save</Button></>}>{edit && <EndClientFormFields f={edit} setF={setEdit} />}</DialogContent>
      </Dialog>
    </>
  );
}
