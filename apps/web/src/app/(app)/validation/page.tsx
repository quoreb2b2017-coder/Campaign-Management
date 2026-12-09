'use client';

import { PageHeader } from '@/components/page';
import { ReviewQueue } from '@/components/review/queue';

export default function ValidationQueuePage() {
  return (
    <>
      <PageHeader title="Final validation" description="QA-approved leads. Automatic checks run before you can approve; only approved leads can ever be delivered." />
      <ReviewQueue path="/validation/queue" base="/validation" empty="Nothing waiting for validation" />
    </>
  );
}
