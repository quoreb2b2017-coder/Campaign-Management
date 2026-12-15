'use client';

import { CAMPAIGN_MEMBER_FUNCTION_LABELS, CAMPAIGN_MEMBER_FUNCTIONS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Checkbox, Select } from '@/components/ui/form';
import { EmptyState } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { useDirectory } from '@/lib/hooks';

type Fn = (typeof CAMPAIGN_MEMBER_FUNCTIONS)[number];
/** Default roles that normally do each kind of work (the API checks the person's actual permissions). */
const ROLE_HINT: Record<Fn, string | undefined> = {
  qa: 'qa_analyst,qa_manager', validation: 'data_validator', database: 'database_manager,database_executive', email: 'email_executive',
  calling: 'telemarketing_executive', sdr: 'sdr', general: undefined,
};

/** Who works on this campaign beyond its managers. Assignment brings the campaign into that person's campaign scope. */
export function TeamTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const { data: members } = useQuery({ queryKey: ['campaign-members', c.id], queryFn: () => api.get(`/campaigns/${c.id}/members`) });
  const [fn, setFn] = useState<Fn>('qa');
  const [userId, setUserId] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { data: people } = useDirectory(showAll ? undefined : ROLE_HINT[fn]);
  const canAssign = (f: string) => (f === 'qa' ? can('qa.assign') || can('campaigns.edit') : can('campaigns.edit') || can('allocation.manage') || can('admin.users.manage'));
  const refresh = () => qc.invalidateQueries({ queryKey: ['campaign-members', c.id] });
  const add = useMutation({ mutationFn: () => api.post(`/campaigns/${c.id}/members`, { userId, function: fn }), onSuccess: () => { toast.success('Assigned'); setUserId(''); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (mid: string) => api.del(`/campaigns/${c.id}/members/${mid}`), onSuccess: () => { toast.success('Assignment ended'); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const active = (members ?? []).filter((m: any) => !m.removedAt);
  const history = (members ?? []).filter((m: any) => m.removedAt);
  const managers = [['Owner', c.ownerName], ['Account manager', c.accountManagerName], ['Campaign manager', c.campaignManagerName], ['Operations manager', c.operationsManagerName]].filter(([, v]) => v);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
        <CardHeader title="Assigned people" description="QA reviewers, validators, database and email staff working on this campaign. Agents get access through allocation and lead assignment." />
        {(canAssign(fn) || can('campaigns.edit')) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
            <Select value={fn} onChange={(e) => { setFn(e.target.value as Fn); setUserId(''); }} className="h-9 w-48" aria-label="Work">
              {CAMPAIGN_MEMBER_FUNCTIONS.map((f) => <option key={f} value={f}>{CAMPAIGN_MEMBER_FUNCTION_LABELS[f]}</option>)}
            </Select>
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="h-9 w-64" aria-label="Person">
              <option value="">Choose a person</option>
              {people?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </Select>
            <Checkbox label="Show everyone" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            <Button size="sm" disabled={!userId || !canAssign(fn)} loading={add.isPending} onClick={() => add.mutate()}><UserPlus />Assign</Button>
          </div>
        )}
        {!active.length ? <EmptyState title="Nobody assigned yet" description="Assign QA reviewers and validators so the campaign appears in their queues." /> : (
          <table className="w-full text-[13px]">
            <tbody>{active.map((m: any) => (
              <tr key={m.id} className="border-t border-slate-100 first:border-0">
                <td className="px-4 py-2.5"><p className="font-medium text-slate-900">{m.fullName}{!m.isActive && <Badge tone="red" className="ml-1">deactivated</Badge>}</p>{m.designation && <p className="text-xs text-slate-500">{m.designation}</p>}</td>
                <td className="px-4 py-2.5"><Badge tone="brand">{CAMPAIGN_MEMBER_FUNCTION_LABELS[m.function as Fn]}</Badge></td>
                <td className="px-4 py-2.5 text-xs text-slate-500">by {m.addedBy}, {fmtDateTime(m.addedAt)}</td>
                <td className="px-4 py-2.5 text-right">{canAssign(m.function) && <Button size="sm" variant="ghost" onClick={() => remove.mutate(m.id)}><UserMinus />Remove</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Managers" />
          <ul className="space-y-1 px-4 pb-4 pt-2 text-sm">{managers.length ? managers.map(([k, v]) => <li key={k}><span className="text-slate-500">{k}:</span> {v}</li>) : <li className="text-slate-500">None set</li>}</ul>
        </Card>
        {history.length > 0 && (
          <Card>
            <CardHeader title="Ended assignments" />
            <ul className="space-y-1.5 px-4 pb-4 pt-2 text-xs text-slate-600">{history.map((m: any) => <li key={m.id}>{m.fullName} · {CAMPAIGN_MEMBER_FUNCTION_LABELS[m.function as Fn]} · ended {fmtDateTime(m.removedAt)} by {m.removedBy}</li>)}</ul>
          </Card>
        )}
      </div>
    </div>
  );
}
