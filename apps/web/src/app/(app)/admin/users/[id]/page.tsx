'use client';

import { CAMPAIGN_MEMBER_FUNCTION_LABELS, SCOPE_LABELS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, KeyRound, LogOut, ShieldAlert, ShieldCheck, Unlock, UserCheck, UserX } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { RolePicker, TeamPicker, tempPassword } from '@/components/admin/pickers';
import { ConfirmDialog } from '@/components/confirm';
import { PageHeader } from '@/components/page';
import { CampaignStatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { DefinitionList, EmptyState, Notice, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { fmtDateTime, humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

export default function UserAccessPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'access');
  const { data } = useQuery({ queryKey: ['user-access', id], queryFn: () => api.get(`/admin/users/${id}/access`) });
  const { data: detail } = useQuery({ queryKey: ['user', id], queryFn: () => api.get(`/admin/users/${id}`) });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/admin/roles') });
  const { data: depts } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/admin/departments') });
  const [f, setF] = useState<any>(null);
  const [conflicts, setConflicts] = useState<Array<{ label: string }> | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'deactivate' | 'revoke'>(null);
  const [review, setReview] = useState<{ decision: string; note: string } | null>(null);

  useEffect(() => {
    if (detail) setF({ fullName: detail.fullName, employeeCode: detail.employeeCode, designation: detail.designation ?? '', departmentId: detail.departmentId ?? '', roleIds: detail.roleIds, teamIds: detail.teamIds });
  }, [detail]);
  const refresh = () => { for (const k of [['user-access', id], ['user', id], ['users'], ['access-review']]) qc.invalidateQueries({ queryKey: k }); };
  const err = (e: unknown) => toast.error(errorMessage(e));

  const rolesChanged = f && detail && [...f.roleIds].sort().join() !== [...detail.roleIds].sort().join();
  const save = useMutation({
    mutationFn: (ack: boolean) => api.patch(`/admin/users/${id}`, {
      fullName: f.fullName, employeeCode: f.employeeCode, designation: f.designation || null, departmentId: f.departmentId || null, teamIds: f.teamIds,
      ...(rolesChanged ? { roleIds: f.roleIds, acknowledgeConflicts: ack } : {}),
    }),
    onSuccess: () => { toast.success(rolesChanged ? 'Saved. Their sessions ended; new access applies at next sign-in.' : 'Saved'); setConflicts(null); refresh(); },
    onError: (e) => (e instanceof ApiError && e.code === 'SOD_CONFLICT' ? setConflicts((e.details as any)?.conflicts ?? []) : err(e)),
  });
  const setActive = useMutation({ mutationFn: (v: boolean) => api.patch(`/admin/users/${id}`, { isActive: v }), onSuccess: () => { toast.success('Account status changed'); setConfirm(null); refresh(); }, onError: err });
  const revoke = useMutation({ mutationFn: () => api.post(`/admin/users/${id}/revoke-sessions`), onSuccess: () => { toast.success('Signed out of every session'); setConfirm(null); refresh(); }, onError: err });
  const unlock = useMutation({ mutationFn: () => api.post(`/admin/users/${id}/unlock`), onSuccess: () => { toast.success('Unlocked'); refresh(); }, onError: err });
  const reset = useMutation({ mutationFn: () => { const pw = tempPassword(); return api.post(`/admin/users/${id}/reset-password`, { password: pw }).then(() => pw); }, onSuccess: (pw) => { setIssued(pw); refresh(); }, onError: err });
  const record = useMutation({ mutationFn: () => api.post('/admin/access-reviews', { userId: id, decision: review!.decision, note: review!.note || null }), onSuccess: () => { toast.success('Access review recorded'); setReview(null); refresh(); }, onError: err });

  if (!data || !f) return <Skeleton className="h-96" />;
  const u = data.user;
  const modules = [...new Set(data.permissions.map((p: any) => p.module))] as string[];
  const self = u.id === me.id;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Users', href: '/admin/users' }, { label: u.fullName }]}
        title={u.fullName}
        description={[u.designation, u.email].filter(Boolean).join(' · ')}
        meta={<>
          <span className="font-mono text-xs">{u.employeeCode}</span>
          {!u.isActive ? <Badge tone="red">Deactivated</Badge> : u.locked ? <Badge tone="amber">Locked</Badge> : <Badge tone="green">Active</Badge>}
          {u.mustChangePassword && <Badge tone="amber">Must change password</Badge>}
          <span>Last sign-in {fmtDateTime(u.lastLoginAt)}</span>
        </>}
        actions={<>
          {u.locked && <Button variant="secondary" onClick={() => unlock.mutate()}><Unlock />Unlock</Button>}
          <Button variant="secondary" onClick={() => reset.mutate()} loading={reset.isPending}><KeyRound />Reset password</Button>
          <Button variant="secondary" onClick={() => setConfirm('revoke')} disabled={self}><LogOut />Sign out everywhere</Button>
          {!self && (u.isActive ? <Button variant="danger" onClick={() => setConfirm('deactivate')}><UserX />Deactivate</Button> : <Button onClick={() => setActive.mutate(true)}><UserCheck />Reactivate</Button>)}
        </>}
      />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'access' ? null : v })} className="mb-4">
        <TabsList>
          <TabsTrigger value="access" count={data.permissions.length}>Effective access</TabsTrigger>
          <TabsTrigger value="profile">Profile & roles</TabsTrigger>
          <TabsTrigger value="assignments" count={data.campaigns.length + data.projects.length}>Assignments</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'access' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            {data.conflicts.length > 0 && <Notice tone="amber"><p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" />Separation-of-duties conflicts</p><ul className="mt-1 list-disc pl-5">{data.conflicts.map((c: any) => <li key={c.label}>{c.label}</li>)}</ul></Notice>}
            {!data.permissions.length && <Card><EmptyState title="No access" description="This person holds no role." /></Card>}
            {modules.map((m) => (
              <Card key={m}>
                <CardHeader title={m} />
                <table className="w-full text-[13px]">
                  <tbody>{data.permissions.filter((p: any) => p.module === m).map((p: any) => (
                    <tr key={p.key} className="border-t border-slate-100 first:border-0">
                      <td className="px-4 py-2"><span className="text-slate-900">{p.label}</span> <span className="font-mono text-2xs text-slate-400">{p.key}</span>
                        {p.sensitive && <Badge tone="red" className="ml-2">sensitive</Badge>}{p.approval && <Badge tone="brand" className="ml-1">approval</Badge>}</td>
                      <td className="w-48 px-4 py-2 text-xs">{SCOPE_LABELS[p.scope as keyof typeof SCOPE_LABELS]}</td>
                      <td className="w-64 px-4 py-2 text-xs text-slate-500">from {p.from.map((x: any) => x.role).join(', ')}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </Card>
            ))}
          </div>
          <div className="space-y-4">
            <Card>
              <CardHeader title="Roles" />
              <CardBody className="space-y-1.5 text-sm">{data.roles.length ? data.roles.map((r: any) => <p key={r.id}><Link href={`/admin/roles/${r.id}`} className="text-brand-700 hover:underline">{r.name}</Link>{r.department && <span className="text-xs text-slate-500"> · {r.department}</span>}</p>) : <p className="text-slate-500">None</p>}</CardBody>
            </Card>
            <Card>
              <CardHeader title="Teams" />
              <CardBody className="space-y-1.5 text-sm">{data.teams.length ? data.teams.map((t: any) => <p key={t.id}>{t.name}{t.isLeader ? <Badge tone="brand" className="ml-1">leader</Badge> : <span className="text-xs text-slate-500"> · lead {t.leader ?? '—'}</span>}{!t.isActive && <Badge className="ml-1">inactive</Badge>}</p>) : <p className="text-slate-500">No team</p>}</CardBody>
            </Card>
            <Card>
              <CardHeader title="Access review" actions={!self && <Button size="sm" variant="secondary" onClick={() => setReview({ decision: 'keep', note: '' })}><ShieldCheck />Record review</Button>} />
              <CardBody className="text-sm">{data.lastReview ? <p>{humanize(data.lastReview.decision)} by {data.lastReview.reviewer}, {fmtDateTime(data.lastReview.createdAt)}{data.lastReview.note && <span className="block text-xs text-slate-500">{data.lastReview.note}</span>}</p> : <p className="flex items-center gap-1.5 text-amber-700"><ShieldAlert className="h-4 w-4" />Never reviewed</p>}</CardBody>
            </Card>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <Card>
          <CardBody className="space-y-5">
            {self && <Notice tone="blue">You can edit your own profile, but another administrator must change your roles.</Notice>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
              <Field label="Employee code"><Input value={f.employeeCode} onChange={(e) => setF({ ...f, employeeCode: e.target.value })} /></Field>
              <Field label="Designation"><Input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
              <Field label="Department"><Select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">None</option>{depts?.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
            </div>
            <Field label="Roles" hint={self ? 'Locked: you cannot change your own roles' : 'Changing roles signs the person out'}>
              <fieldset disabled={self}><RolePicker roles={roles} value={f.roleIds} onChange={(v) => { setConflicts(null); setF({ ...f, roleIds: v }); }} /></fieldset>
            </Field>
            <Field label="Teams" hint="Team leaders are set on the team itself"><TeamPicker value={f.teamIds} onChange={(v) => setF({ ...f, teamIds: v })} /></Field>
            {conflicts && <Notice tone="amber"><p className="font-medium">These roles together break separation of duties:</p><ul className="mt-1 list-disc pl-5">{conflicts.map((c) => <li key={c.label}>{c.label}</li>)}</ul></Notice>}
            <div className="flex justify-end gap-2"><Button onClick={() => save.mutate(!!conflicts)} loading={save.isPending} disabled={!f.roleIds.length}>{conflicts ? 'Confirm and save' : 'Save'}</Button></div>
          </CardBody>
        </Card>
      )}

      {tab === 'assignments' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader title="Assigned campaigns" description="Added from each campaign's Team tab. Assignment brings the campaign into this person's campaign scope." />
            {!data.campaigns.length ? <EmptyState title="No campaign assignments" /> : (
              <ul className="divide-y divide-slate-100">{data.campaigns.map((c: any) => (
                <li key={c.id} className="flex items-center gap-3 px-4 py-2.5 text-sm"><Link href={`/campaigns/${c.campaignId}?tab=team`} className="flex-1 hover:underline"><span className="font-mono text-xs text-slate-500">{c.code}</span> {c.name}</Link><Badge>{CAMPAIGN_MEMBER_FUNCTION_LABELS[c.function as keyof typeof CAMPAIGN_MEMBER_FUNCTION_LABELS]}</Badge><CampaignStatusBadge status={c.status} /></li>
              ))}</ul>
            )}
            {data.managedCampaigns.length > 0 && (
              <>
                <p className="border-t border-slate-100 px-4 pt-3 text-xs font-medium uppercase tracking-wide text-slate-500">Managed campaigns</p>
                <ul className="divide-y divide-slate-100">{data.managedCampaigns.map((c: any) => <li key={c.campaignId} className="flex items-center gap-3 px-4 py-2 text-sm"><Link href={`/campaigns/${c.campaignId}`} className="flex-1 hover:underline"><span className="font-mono text-xs text-slate-500">{c.code}</span> {c.name}</Link><span className="text-xs text-slate-500">{c.as}</span></li>)}</ul>
              </>
            )}
          </Card>
          <Card>
            <CardHeader title="Data-QC projects" description="Assigned on the project's QC reviewers card." />
            {!data.projects.length ? <EmptyState title="No data-QC assignments" /> : <ul className="divide-y divide-slate-100">{data.projects.map((p: any) => <li key={p.id} className="px-4 py-2.5 text-sm"><Link href={`/data-intelligence/projects/${p.projectId}`} className="hover:underline"><span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}</Link></li>)}</ul>}
          </Card>
        </div>
      )}

      {tab === 'activity' && (
        <Card>
          <CardHeader title="Activity and account history" description="Actions by this person and changes made to their account (from the audit log)" />
          {!data.activity.length ? <EmptyState title="No activity yet" /> : (
            <table className="w-full text-[13px]"><tbody>{data.activity.map((a: any) => (
              <tr key={a.id} className="border-t border-slate-100"><td className="w-44 px-4 py-2 text-xs text-slate-500">{fmtDateTime(a.occurredAt)}</td><td className="px-4 py-2 font-mono text-xs">{a.action}</td><td className="px-4 py-2">{a.summary}</td><td className="px-4 py-2 text-xs text-slate-500">{a.byUser ? 'by this user' : `by ${a.actor ?? 'system'}`}</td></tr>
            ))}</tbody></table>
          )}
        </Card>
      )}

      <ConfirmDialog open={confirm === 'deactivate'} onOpenChange={(v) => !v && setConfirm(null)} title={`Deactivate ${u.fullName}?`} description="Every session ends now and they cannot sign in. Their history stays; you can reactivate them later." confirmLabel="Deactivate" danger loading={setActive.isPending} onConfirm={() => setActive.mutate(false)} />
      <ConfirmDialog open={confirm === 'revoke'} onOpenChange={(v) => !v && setConfirm(null)} title="Sign out everywhere?" description="Every session of this user ends now; they can sign in again." confirmLabel="Sign out" loading={revoke.isPending} onConfirm={() => revoke.mutate()} />
      <Dialog open={!!issued} onOpenChange={(v) => !v && setIssued(null)}>
        <DialogContent title="Temporary password" description="Share it securely. It is not shown again; they must change it at first sign-in." footer={<Button onClick={() => setIssued(null)}>Done</Button>}>
          <p className="select-all rounded-md bg-slate-100 px-3 py-2 font-mono text-sm">{issued}</p>
        </DialogContent>
      </Dialog>
      <Dialog open={!!review} onOpenChange={(v) => !v && setReview(null)}>
        <DialogContent title="Record access review" description={`Confirms who checked ${u.fullName}'s roles and when.`} footer={<><Button variant="secondary" onClick={() => setReview(null)}>Cancel</Button><Button onClick={() => record.mutate()} loading={record.isPending}>Record</Button></>}>
          {review && (
            <div className="space-y-4">
              <Field label="Outcome"><Select value={review.decision} onChange={(e) => setReview({ ...review, decision: e.target.value })}><option value="keep">Access is right — keep</option><option value="changed">Access was changed</option><option value="revoke">Access should be removed</option></Select></Field>
              <Field label="Note"><Textarea rows={2} value={review.note} onChange={(e) => setReview({ ...review, note: e.target.value })} /></Field>
              <DefinitionList items={[['Roles now', data.roles.map((r: any) => r.name).join(', ') || 'None'], ['Sensitive rights', data.permissions.filter((p: any) => p.sensitive).length]]} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
