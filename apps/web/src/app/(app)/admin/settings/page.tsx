'use client';

import { Settings, settingsSchema } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Switch } from '@/components/ui/form';
import { DefinitionList, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtNumber } from '@/lib/format';

export default function SettingsPage() {
  const qc = useQueryClient();
  const can = useCan();
  const manage = can('admin.settings.manage');
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Settings>('/admin/settings') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const { data: sys } = useQuery({ queryKey: ['system'], queryFn: () => api.get('/admin/system'), enabled: manage });
  const [s, setS] = useState<Settings | null>(null);
  const [dept, setDept] = useState('');
  useEffect(() => { if (data) setS(data); }, [data]);
  const save = useMutation({
    mutationFn: () => { const parsed = settingsSchema.safeParse(s); if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Check the values'); return api.put('/admin/settings', parsed.data); },
    onSuccess: () => { toast.success('Settings saved'); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const addDept = useMutation({ mutationFn: () => api.post('/admin/departments', { name: dept }), onSuccess: () => { setDept(''); qc.invalidateQueries({ queryKey: ['departments'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  if (!s) return <Skeleton className="h-96" />;
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value === '' ? '' : Number(e.target.value) } as Settings);
  return (
    <>
      <PageHeader title="Settings" description="Workspace-wide rules. Changes are audited with before and after values." actions={manage && <Button onClick={() => save.mutate()} loading={save.isPending}><Save />Save settings</Button>} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Security & export" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label="Session timeout (minutes)" hint="15 to 1,440"><Input type="number" value={s.sessionTimeoutMinutes} onChange={num('sessionTimeoutMinutes')} disabled={!manage} /></Field>
              <Field label="Export row limit" hint="Larger exports need the bulk-export permission and are logged"><Input type="number" value={s.exportRowLimit} onChange={num('exportRowLimit')} disabled={!manage} /></Field>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Operations" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label="Contact fatigue window (days)" hint="A contact delivered to a client is held back from that client for this long"><Input type="number" value={s.contactFatigueDays} onChange={num('contactFatigueDays')} disabled={!manage} /></Field>
              <Field label="QA review SLA (hours)" hint="Leads waiting longer are flagged in the QA queue"><Input type="number" value={s.qaSlaHours} onChange={num('qaSlaHours')} disabled={!manage} /></Field>
              <Field label="Calling window start" hint="Prospect local time"><Input type="time" value={s.callingWindowStart} onChange={(e) => setS({ ...s, callingWindowStart: e.target.value })} disabled={!manage} /></Field>
              <Field label="Calling window end"><Input type="time" value={s.callingWindowEnd} onChange={(e) => setS({ ...s, callingWindowEnd: e.target.value })} disabled={!manage} /></Field>
              <Field label="Data QC separation of duties" hint="When on, people who uploaded, processed or proposed data cannot approve it in data QC" className="sm:col-span-2"><Switch checked={s.dataQcSeparation !== false} onChange={(v) => setS({ ...s, dataQcSeparation: v })} disabled={!manage} label={s.dataQcSeparation !== false ? 'On (recommended)' : 'Off'} /></Field>
            </CardBody>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Departments" />
            <ul className="divide-y divide-slate-100 text-sm">{depts?.map((d: any) => <li key={d.id} className="px-4 py-2">{d.name}</li>)}</ul>
            {manage && <CardBody className="flex gap-2 border-t border-slate-100"><Input value={dept} onChange={(e) => setDept(e.target.value)} placeholder="New department" /><Button variant="secondary" onClick={() => addDept.mutate()} disabled={dept.trim().length < 2} loading={addDept.isPending}><Plus />Add</Button></CardBody>}
          </Card>
          {sys && (
            <Card>
              <CardHeader title="System" description="On-premise instance" />
              <CardBody>
                <DefinitionList cols={2} items={[['Version', sys.version], ['Node', sys.node], ['Users', fmtNumber(sys.users)], ['Campaigns', fmtNumber(sys.campaigns)], ['Leads', fmtNumber(sys.leads)], ['Contacts', fmtNumber(sys.contacts)], ['Documents', fmtNumber(sys.documents)], ['Audit rows', fmtNumber(sys.audit_rows)], ['Database size', fmtBytes(sys.dbBytes)]]} />
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
