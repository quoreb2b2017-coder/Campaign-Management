'use client';

import { PageHeader } from '@/components/page';
import { ReviewQueue } from '@/components/review/queue';

export default function QaQueuePage() {
  return (
    <>
      <PageHeader title="QA queue" description="Submitted leads, oldest first. You review the frozen submission; you cannot edit it or review your own leads." />
      <ReviewQueue path="/qa/queue" base="/qa" empty="Nothing waiting for QA" />
    </>
  );
}
