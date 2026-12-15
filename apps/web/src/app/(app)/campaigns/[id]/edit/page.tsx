'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CampaignForm, EMPTY_CAMPAIGN } from '@/components/campaign/campaign-form';
import { PageHeader } from '@/components/page';
import { Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';

export default function EditCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: c } = useQuery({ queryKey: ['campaign', id], queryFn: () => api.get(`/campaigns/${id}`) });
  if (!c) return <Skeleton className="h-96" />;
  const t = c.targeting ?? {};
  const initial = {
    ...EMPTY_CAMPAIGN,
    ...Object.fromEntries(Object.keys(EMPTY_CAMPAIGN).filter((k) => c[k] !== undefined).map((k) => [k, c[k] ?? ''])),
    targetCountries: t.countries ?? [], targetRegions: t.regions ?? [], targetIndustries: t.industries ?? [], targetJobFunctions: t.jobFunctions ?? [],
    targetSeniority: t.seniority ?? [], targetCompanySizes: t.companySizes ?? [], targetJobTitles: t.jobTitles ?? [],
    status: c.status,
  };
  return (
    <>
      <PageHeader title={`Edit ${c.code}`} description={c.name} crumbs={[{ label: 'Campaigns', href: '/campaigns' }, { label: c.code, href: `/campaigns/${id}` }, { label: 'Edit' }]} />
      <CampaignForm
        editing
        initial={initial}
        context={{ code: c.code, status: c.status, campaignType: c.campaignType, qualificationModel: c.qualificationModel }}
        submitLabel="Save changes"
        onSubmit={async (payload) => {
          const { clientId, status, ...rest } = payload as Record<string, unknown>;
          // Users without commercial rights never send commercial fields.
          if (c.cpl === undefined) for (const k of ['cpl', 'budget', 'currency', 'billingModel', 'paymentTerms', 'contractedQuantity']) delete rest[k];
          await fetchPatch(id, rest, c.version);
          toast.success('Campaign updated');
          qc.invalidateQueries({ queryKey: ['campaign', id] });
          router.push(`/campaigns/${id}`);
        }}
      />
    </>
  );
}

async function fetchPatch(id: string, body: unknown, version: number) {
  const res = await fetch(`/api/v1/campaigns/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-requested-with': 'leadsmatics', 'if-match': String(version) }, body: JSON.stringify(body) });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw Object.assign(new Error(d.message ?? 'Save failed'), { fields: d.fields });
  }
  return api;
}
