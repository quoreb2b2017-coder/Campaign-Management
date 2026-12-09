'use client';

import { DocumentsPanel } from '@/components/documents-panel';
import { PageHeader } from '@/components/page';

export default function DocumentsPage() {
  return (
    <>
      <PageHeader title="Document management" description="Every campaign document you can access. Upload and replace documents from each campaign's Documents tab; every download is logged." />
      <DocumentsPanel showCampaign />
    </>
  );
}
