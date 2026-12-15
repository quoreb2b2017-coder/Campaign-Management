'use client';

import { FIELD_REQUIREMENTS, SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { TagInput } from '@/components/tag-input';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

const CATEGORIES = ['contact', 'company', 'professional', 'geographic', 'engagement', 'compliance'] as const;
const REQ_TONE: Record<string, string> = { required: 'bg-brand-600 text-white', optional: 'bg-slate-200 text-slate-700', not_required: 'bg-white text-slate-400 ring-1 ring-slate-200', conditional: 'bg-amber-100 text-amber-800' };

const VALIDATION_LABELS: Record<string, string> = {
  businessEmail: 'Business email validation', domain: 'Domain validation', telephone: 'Telephone validation', directDialRequired: 'Direct dial required',
  companyVerification: 'Company verification', jobTitleVerification: 'Job title verification', linkedinVerification: 'LinkedIn verification',
  duplicateChecking: 'Duplicate checking', geographyValidation: 'Geography validation', consentValidation: 'Consent validation',
  manualQaRequired: 'Manual QA required', callRecordingRequired: 'Call recording required',
};
const OPS_LABELS: Record<string, string> = {
  oneContactPerOrganization: 'One contact per organisation', talEnforcement: 'Target account list enforcement',
  exclusionDomainEnforcement: 'Exclusion domain enforcement',
};
const COMPONENT_REQS = ['mandatory', 'optional', 'conditional'] as const;

export function SpecTab({ c }: { c: any }) {
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('campaigns.edit') && ['draft', 'pending_approval', 'approved', 'scheduled', 'live', 'paused'].includes(c.status);
  const { data } = useQuery({ queryKey: ['spec', c.id], queryFn: () => api.get(`/campaigns/${c.id}/spec`) });
  const [spec, setSpec] = useState<any>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (data?.current) setSpec({ leadFields: data.current.leadFields, qualification: data.current.qualification, validation: data.current.validation, operational: data.current.operational });
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.post(`/campaigns/${c.id}/spec`, { ...spec, changeNote: note || null }),
    onSuccess: (r) => { toast.success(`Specification v${r.versionNo} saved`); setNote(''); qc.invalidateQueries({ queryKey: ['spec', c.id] }); qc.invalidateQueries({ queryKey: ['campaign', c.id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!data || !spec) return <Skeleton className="h-96" />;
  const setReq = (k: string, v: string) => setSpec({ ...spec, leadFields: { ...spec.leadFields, [k]: v } });
  const q = spec.qualification;
  const setQ = (patch: object) => setSpec({ ...spec, qualification: { ...q, ...patch } });

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        {data.versions.length > 1 && data.current && <Notice tone="blue">This is version {data.current.versionNo}. Saving creates version {data.current.versionNo + 1}; assigned staff must acknowledge it before working again.</Notice>}
        <Card>
          <CardHeader title="A. Lead requirements" description="Which fields every delivered lead must carry." />
          <CardBody className="space-y-5">
            {CATEGORIES.map((cat) => {
              const fields = SYSTEM_FIELDS.filter((f) => f.category === cat);
              if (!fields.length) return null;
              return (
                <div key={cat}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{humanize(cat)}</p>
                  <div className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
                    {fields.map((f) => {
                      const v = spec.leadFields[f.key] ?? 'not_required';
                      return (
                        <div key={f.key} className="flex items-center justify-between gap-3 rounded-md px-2 py-1 hover:bg-slate-50">
                          <span className="text-sm text-slate-700">{f.label}</span>
                          <div className="flex gap-0.5" role="radiogroup" aria-label={f.label}>
                            {FIELD_REQUIREMENTS.map((r) => (
                              <button key={r} type="button" disabled={!editable} onClick={() => setReq(f.key, r)} className={cn('rounded px-1.5 py-0.5 text-2xs font-medium', v === r ? REQ_TONE[r] : 'text-slate-400 hover:bg-slate-100')} aria-pressed={v === r} title={humanize(r)}>
                                {r === 'not_required' ? 'N/A' : r === 'conditional' ? 'Cond.' : humanize(r)}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="B. Qualification requirements" description={q.model ? `Qualification model: ${q.model.label}. Components below apply to this campaign only; the catalogue model is not changed.` : 'No qualification model is set for this campaign.'} />
          <CardBody className="grid gap-4 md:grid-cols-2">
            {Array.isArray(q.components) && q.components.length > 0 && (
              <div className="space-y-2 md:col-span-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{q.model?.label ?? 'Qualification'} components</p>
                {q.components.map((comp: any, i: number) => {
                  const upd = (patch: object) => setQ({ components: q.components.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
                  return (
                    <div key={comp.key} className="grid items-center gap-2 rounded-md border border-slate-200 px-3 py-2 sm:grid-cols-[1fr_150px]">
                      <div><p className="text-sm font-medium text-slate-800">{comp.label}</p>{comp.guidance && <p className="text-xs text-slate-500">{comp.guidance}</p>}</div>
                      <Select value={comp.requirement} onChange={(e) => upd({ requirement: e.target.value })} disabled={!editable} aria-label={`${comp.label} requirement`}>{COMPONENT_REQS.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</Select>
                      {comp.requirement === 'conditional' && <Input className="sm:col-span-2" value={comp.condition ?? ''} onChange={(e) => upd({ condition: e.target.value })} placeholder="Condition, e.g. Only for deals above $50k" disabled={!editable} aria-label={`${comp.label} condition`} />}
                    </div>
                  );
                })}
              </div>
            )}
            <Field label="Minimum seniority"><Input value={q.minimumSeniority ?? ''} onChange={(e) => setQ({ minimumSeniority: e.target.value })} disabled={!editable} /></Field>
            <Field label="Minimum company size"><Input value={q.minimumCompanySize ?? ''} onChange={(e) => setQ({ minimumCompanySize: e.target.value })} disabled={!editable} /></Field>
            <Field label="Required industries"><TagInput value={q.requiredIndustries ?? []} onChange={(v) => setQ({ requiredIndustries: v })} /></Field>
            <Field label="Required job functions"><TagInput value={q.requiredJobFunctions ?? []} onChange={(v) => setQ({ requiredJobFunctions: v })} /></Field>
            <Field label="Required job titles" className="md:col-span-2"><TagInput value={q.requiredJobTitles ?? []} onChange={(v) => setQ({ requiredJobTitles: v })} /></Field>
            <Field label="Required buying intent"><Input value={q.requiredBuyingIntent ?? ''} onChange={(e) => setQ({ requiredBuyingIntent: e.target.value })} disabled={!editable} /></Field>
            <Field label="Required business need"><Input value={q.requiredBusinessNeed ?? ''} onChange={(e) => setQ({ requiredBusinessNeed: e.target.value })} disabled={!editable} /></Field>
            <Field label="Qualification score threshold" hint="Sum of question weights a lead must reach (0 = no threshold)"><Input type="number" min={0} max={100} value={q.scoreThreshold ?? ''} onChange={(e) => setQ({ scoreThreshold: e.target.value === '' ? null : Number(e.target.value) })} disabled={!editable} /></Field>
            <Field label="Disqualification conditions" className="md:col-span-2"><Textarea rows={2} value={q.disqualificationConditions ?? ''} onChange={(e) => setQ({ disqualificationConditions: e.target.value })} disabled={!editable} /></Field>
          </CardBody>
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title="C. Validation requirements" />
            <CardBody className="space-y-3">
              {Object.entries(VALIDATION_LABELS).map(([k, label]) => (
                <Switch key={k} label={label} checked={!!spec.validation[k]} disabled={!editable} onChange={(v) => setSpec({ ...spec, validation: { ...spec.validation, [k]: v } })} />
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="D. Operational requirements" />
            <CardBody className="space-y-3">
              <p className="text-xs text-slate-500">Suppression lists are switched per campaign under Edit → Suppression &amp; compliance; the global DNC always applies.</p>
              {Object.entries(OPS_LABELS).map(([k, label]) => (
                <Switch key={k} label={label} checked={!!spec.operational[k]} disabled={!editable} onChange={(v) => setSpec({ ...spec, operational: { ...spec.operational, [k]: v } })} />
              ))}
              <Field label="Max contacts per account"><Input type="number" min={1} value={spec.operational.maxContactsPerAccount ?? ''} onChange={(e) => setSpec({ ...spec, operational: { ...spec.operational, maxContactsPerAccount: e.target.value === '' ? null : Number(e.target.value) } })} disabled={!editable} /></Field>
              <Field label="Reporting frequency"><Select value={spec.operational.reportingFrequency ?? ''} onChange={(e) => setSpec({ ...spec, operational: { ...spec.operational, reportingFrequency: e.target.value || null } })} disabled={!editable}><option value="">Not set</option>{['Daily', 'Weekly', 'Bi-weekly', 'Monthly'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
            </CardBody>
          </Card>
        </div>
        {editable && (
          <Card>
            <CardBody className="flex flex-wrap items-end gap-3">
              <Field label="What changed? (shown to the team)" className="min-w-[260px] flex-1"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Added Canada; direct dial now required" /></Field>
              <Button onClick={() => save.mutate()} loading={save.isPending}><Save />Save as version {(data.current?.versionNo ?? 0) + 1}</Button>
            </CardBody>
          </Card>
        )}
      </div>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Version history" actions={<History className="h-4 w-4 text-slate-400" />} />
          <ol className="divide-y divide-slate-100 text-sm">
            {data.versions.map((v: any) => (
              <li key={v.id} className="px-4 py-2.5">
                <p className="font-medium">v{v.versionNo} <span className="font-normal text-slate-500">· {fmtDateTime(v.createdAt)}</span></p>
                <p className="text-xs text-slate-500">{v.createdBy}{v.changeNote ? ` · ${v.changeNote}` : ''}</p>
              </li>
            ))}
          </ol>
        </Card>
        <Card>
          <CardHeader title="Acknowledged by" description="People who read the current version" />
          <CardBody className="space-y-1.5 text-sm">
            {data.acknowledgments.length ? data.acknowledgments.map((a: any) => <p key={a.userId}>{a.name} <span className="text-xs text-slate-500">· {fmtDateTime(a.at)}</span></p>) : <p className="text-slate-500">Nobody yet</p>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
