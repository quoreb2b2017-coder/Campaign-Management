'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ImportDialog } from '@/components/import-dialog';
import { LeadsTable } from '@/components/leads-table';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';

export function LeadsTab({ c, openImport }: { c: any; openImport?: boolean }) {
  const can = useCan();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (openImport) setOpen(true); }, [openImport]);
  const verify = useMutation({
    mutationFn: () => api.post(`/campaigns/${c.id}/leads/verify`),
    onSuccess: (r) => { toast.success(`Verified ${r.checked}: ${r.passed} passed, ${r.failed} failed`); qc.invalidateQueries({ queryKey: ['leads'] }); qc.invalidateQueries({ queryKey: ['lead-stage-counts'] }); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <LeadsTable
        campaignId={c.id}
        toolbarExtra={can('leads.import') && (
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => verify.mutate()} loading={verify.isPending}><ShieldCheck />Verify sourced leads</Button>
            <Button size="sm" onClick={() => setOpen(true)}><Upload />Import leads</Button>
          </div>
        )}
      />
      <ImportDialog campaignId={c.id} open={open} onOpenChange={setOpen} />
    </>
  );
}
