'use client';

import { LeadsTable } from '@/components/leads-table';
import { PageHeader } from '@/components/page';

export default function LeadsPage() {
  return (
    <>
      <PageHeader title="Lead operations" description="Every lead you can see, across every stage. Nothing leaves the lifecycle without a traceable status." />
      <LeadsTable />
    </>
  );
}
