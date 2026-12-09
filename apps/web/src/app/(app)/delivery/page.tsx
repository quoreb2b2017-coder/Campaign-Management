'use client';

import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { BatchesTable, NewBatchDialog } from '@/components/campaign/delivery';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';

export default function DeliveryPage() {
  const can = useCan();
  const [campaignId, setCampaignId] = useState('');
  const [open, setOpen] = useState(false);
  const { data: camps } = useQuery({ queryKey: ['campaigns', 'deliverable'], queryFn: () => api.get('/campaigns?pageSize=200&status=live,paused,delivery_complete'), enabled: can('delivery.batch.create') });
  return (
    <>
      <PageHeader
        title="Client delivery"
        description="Batches built through the delivery gate. Nothing is exported unless it passed every required stage."
        actions={can('delivery.batch.create') && (
          <>
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="w-72" aria-label="Campaign">
              <option value="">Choose a campaign…</option>
              {camps?.items?.map((c: any) => <option key={c.id} value={c.id}>{c.code} · {c.name} ({c.counts.readyForDelivery} ready)</option>)}
            </Select>
            <Button disabled={!campaignId} onClick={() => setOpen(true)}><Send />New batch</Button>
          </>
        )}
      />
      <BatchesTable />
      {campaignId && <NewBatchDialog campaignId={campaignId} open={open} onOpenChange={setOpen} />}
    </>
  );
}
