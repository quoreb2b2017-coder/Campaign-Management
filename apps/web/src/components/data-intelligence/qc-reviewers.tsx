'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { useDirectory } from '@/lib/hooks';

/** Data-QC reviewers of a project. People who uploaded or processed its data cannot be assigned. */
export function QcReviewersTab({ projectId }: { projectId: string }) {
  const can = useCan();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['project-members', projectId], queryFn: () => api.get(`/data-intelligence/projects/${projectId}/members`) });
  const { data: people } = useDirectory('data_qc_analyst,qc_manager');
  const [userId, setUserId] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['project-members', projectId] });
  const add = useMutation({ mutationFn: () => api.post(`/data-intelligence/projects/${projectId}/members`, { userId }), onSuccess: () => { toast.success('QC reviewer assigned'); setUserId(''); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (mid: string) => api.post(`/data-intelligence/projects/${projectId}/members/${mid}/remove`), onSuccess: () => { toast.success('Assignment ended'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const active = (data ?? []).filter((m: any) => !m.removedAt);
  return (
    <Card>
      <CardHeader title="QC reviewers" description="Assigned reviewers see this project in their QC queue. Separation of duties: whoever uploaded or processed the data cannot approve it." />
      {can('data_intelligence.qc.assign') && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="h-9 w-72" aria-label="Reviewer"><option value="">Choose a data-QC reviewer</option>{people?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>
          <Button size="sm" disabled={!userId} loading={add.isPending} onClick={() => add.mutate()}><UserPlus />Assign</Button>
        </div>
      )}
      <table className="w-full text-sm"><tbody>
        {!active.length && <tr><td className="px-4 py-8 text-center text-slate-500">No QC reviewers assigned.</td></tr>}
        {active.map((m: any) => (
          <tr key={m.id} className="border-t border-slate-100 first:border-0">
            <td className="px-4 py-2 font-medium">{m.fullName}{m.processedData && <Badge tone="amber" className="ml-2">processed data here</Badge>}</td>
            <td className="px-4 py-2 text-xs text-slate-500">by {m.addedBy}, {fmtDateTime(m.addedAt)}</td>
            <td className="px-4 py-2 text-right">{can('data_intelligence.qc.assign') && <Button size="sm" variant="ghost" onClick={() => remove.mutate(m.id)}><UserMinus />Remove</Button>}</td>
          </tr>
        ))}
      </tbody></table>
    </Card>
  );
}
