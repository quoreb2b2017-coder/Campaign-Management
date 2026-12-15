'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { CampaignForm, EMPTY_CAMPAIGN } from '@/components/campaign/campaign-form';
import { PageHeader } from '@/components/page';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';

export default function NewCampaignPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const clientId = useSearchParams().get('clientId') ?? '';
  return (
    <>
      <PageHeader title="Create campaign" description="Nine steps from identity to review. The campaign starts as a draft; nothing goes to the team until it is approved and live." crumbs={[{ label: 'Campaigns', href: '/campaigns' }, { label: 'Create' }]} />
      <CampaignForm
        initial={{ ...EMPTY_CAMPAIGN, ownerId: me.id, clientId }}
        draftKey={`lm.draft.campaign.${me.id}`}
        submitLabel="Create draft campaign"
        onSubmit={async (payload) => {
          const r = await api.post('/campaigns', payload);
          toast.success(`${r.code} created`);
          qc.invalidateQueries({ queryKey: ['campaigns'] });
          router.push(`/campaigns/${r.id}?tab=specifications`);
        }}
      />
    </>
  );
}
