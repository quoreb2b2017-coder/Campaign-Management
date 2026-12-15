'use client';

import { BILLING_MODELS, campaignBasicsSchema, campaignCommercialSchema, DELIVERY_FREQUENCIES, PRIORITIES } from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Link2, Lock, Save } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { AddEndClientDialog } from '@/components/end-clients';
import { CampaignStatusBadge } from '@/components/status';
import { TagInput } from '@/components/tag-input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { DefinitionList, Notice } from '@/components/ui/misc';
import { api, ApiError, errorMessage, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtMoney, fmtNumber, humanize } from '@/lib/format';
import { useDirectory } from '@/lib/hooks';
import { cn } from '@/lib/utils';

export type CampaignFormValues = Record<string, any>;

const COUNTRIES = ['United States', 'Canada', 'United Kingdom', 'Ireland', 'Germany', 'France', 'Netherlands', 'Spain', 'Italy', 'Sweden', 'Australia', 'New Zealand', 'Singapore', 'India', 'United Arab Emirates', 'Japan', 'Brazil', 'Mexico', 'South Africa'];
const SENIORITY = ['C-Level', 'VP', 'Director', 'Manager', 'Senior Individual Contributor', 'Individual Contributor'];
const SIZES = ['1-49', '50-199', '200-499', '500-999', '1,000-4,999', '5,000-9,999', '10,000+'];
const FUNCTIONS = ['IT', 'Security', 'Finance', 'HR', 'Marketing', 'Sales', 'Operations', 'Engineering', 'Procurement', 'Legal', 'Healthcare'];
const TIMEZONES = ['America/Chicago', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney'];
const TARGETING = ['targetCountries', 'targetRegions', 'targetIndustries', 'targetJobFunctions', 'targetSeniority', 'targetCompanySizes', 'targetJobTitles'];

/** The nine wizard steps. `fields` are validated before leaving the step. */
const STEPS = [
  { key: 'identity', label: 'Campaign identity', fields: ['name', 'externalCampaignId', 'description', 'priority'] },
  { key: 'relationship', label: 'Commercial relationship', fields: ['clientId', 'endClientId', 'insertionOrderId', 'advertiserContactName', 'advertiserContactEmail', 'endClientContactName', 'endClientContactEmail'] },
  { key: 'classification', label: 'Classification', fields: ['campaignTypeId', 'qualificationModelId', 'category'] },
  { key: 'ownership', label: 'Ownership', fields: ['ownerId', 'accountManagerId', 'campaignManagerId', 'operationsManagerId'] },
  { key: 'schedule', label: 'Schedule', fields: ['startsOn', 'endsOn', 'firstDeliveryOn', 'deliveryFrequency', 'timezone'] },
  { key: 'audience', label: 'Audience & targeting', fields: TARGETING },
  { key: 'suppression', label: 'Suppression & compliance', fields: ['suppressionGlobal', 'suppressionClient', 'suppressionCampaign'] },
  { key: 'commercial', label: 'Commercial & delivery', fields: ['targetQuantity', 'contractedQuantity', 'cpl', 'budget', 'currency', 'billingModel', 'paymentTerms', 'dailyCap', 'weeklyCap', 'monthlyCap', 'rejectionWindowDays'] },
  { key: 'review', label: 'Review & create', fields: [] },
];
const COMMERCIAL_STEP = 7;
const REVIEW_STEP = 8;

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export const EMPTY_CAMPAIGN: CampaignFormValues = {
  name: '', externalCampaignId: '', description: '', priority: 'normal',
  clientId: '', endClientId: '', insertionOrderId: '', advertiserContactName: '', advertiserContactEmail: '', endClientContactName: '', endClientContactEmail: '',
  campaignTypeId: '', qualificationModelId: '', category: '',
  ownerId: '', accountManagerId: '', campaignManagerId: '', operationsManagerId: '',
  startsOn: today(), endsOn: plusDays(30), firstDeliveryOn: '', deliveryFrequency: 'weekly', timezone: 'America/Chicago',
  targetCountries: [], targetRegions: [], targetIndustries: [], targetJobFunctions: [], targetSeniority: [], targetCompanySizes: [], targetJobTitles: [],
  suppressionGlobal: true, suppressionClient: true, suppressionCampaign: true,
  targetQuantity: 500, contractedQuantity: '', cpl: 0, budget: '', currency: 'USD', billingModel: 'cpl', paymentTerms: 'Net 30',
  dailyCap: '', weeklyCap: '', monthlyCap: '', weekendDelivery: false, clientApprovalRequired: false, leadApprovalRequired: true,
  duplicatePolicy: '', replacementPolicy: '', rejectionWindowDays: 14,
};

/** Converts form strings to the API shape: blanks become null, numbers become numbers. */
export function toPayload(v: CampaignFormValues) {
  const out: Record<string, unknown> = {};
  const nums = ['targetQuantity', 'contractedQuantity', 'cpl', 'budget', 'dailyCap', 'weeklyCap', 'monthlyCap', 'rejectionWindowDays'];
  for (const [k, val] of Object.entries(v)) {
    if (k.startsWith('_')) continue;
    if (nums.includes(k)) out[k] = val === '' || val === null || val === undefined ? (k === 'cpl' ? 0 : null) : Number(val);
    else if (val === '') out[k] = ['name', 'clientId', 'startsOn', 'endsOn'].includes(k) ? '' : null;
    else out[k] = val;
  }
  return out;
}

type CatalogueType = { id: string; code: string; label: string; description: string | null; active: boolean; defaultQualificationModelId: string | null; fieldRequirements: Record<string, string>; workflow: string[] };
type CatalogueModel = { id: string; code: string; label: string; description: string | null; framework: string; active: boolean; components: Array<{ key: string; label: string; requirement: string; condition?: string | null }> };

/** Context for editing an existing campaign: its internal ID and its current (possibly deactivated) classification. */
export type CampaignFormContext = { code: string; status: string; campaignType?: { id: string | null; code: string; label: string; active: boolean } | null; qualificationModel?: { id: string; label: string; active: boolean } | null };

export function CampaignForm({ initial, onSubmit, submitLabel, draftKey, editing, context }: { initial: CampaignFormValues; onSubmit: (payload: Record<string, unknown>) => Promise<void>; submitLabel: string; draftKey?: string; editing?: boolean; context?: CampaignFormContext }) {
  const can = useCan();
  const canCommercial = can('commercial.edit');
  const canManageBrands = can('clients.manage');
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [addingBrand, setAddingBrand] = useState(false);
  const form = useForm<CampaignFormValues>({ defaultValues: initial });
  const { register, control, watch, setError, clearErrors, setValue, formState: { errors }, getValues, reset } = form;
  const values = watch();
  const status = context?.status ?? 'draft';

  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const { data: client } = useQuery({ queryKey: ['client', values.clientId], queryFn: () => api.get(`/clients/${values.clientId}`), enabled: !!values.clientId && can('clients.view') });
  const { data: relationships } = useQuery({ queryKey: ['client-end-clients', values.clientId], queryFn: () => api.get(`/clients/${values.clientId}/end-clients`), enabled: !!values.clientId && can('clients.view') });
  const { data: brandOptions } = useQuery({ queryKey: ['end-client-options', values.clientId, ''], queryFn: () => api.get(`/end-clients/options${qs({ advertiserId: values.clientId })}`), enabled: !!values.clientId });
  const { data: typeList } = useQuery<CatalogueType[]>({ queryKey: ['catalogue-types', 'active'], queryFn: () => api.get('/campaign-catalogue/types') });
  const { data: modelList } = useQuery<CatalogueModel[]>({ queryKey: ['catalogue-models', 'active'], queryFn: () => api.get('/campaign-catalogue/qualification-models') });
  const { data: people } = useDirectory();
  const { data: cms } = useDirectory('campaign_manager,management,super_admin');
  const { data: ams } = useDirectory('account_manager,sales_manager,management');
  const { data: oms } = useDirectory('operations_manager,management');

  // A campaign keeps a deactivated type or model it already uses; new choices come from active entries only.
  const types = useMemo(() => {
    const list = [...(typeList ?? [])];
    const cur = context?.campaignType;
    if (cur?.id && !list.some((t) => t.id === cur.id)) list.push({ id: cur.id, code: cur.code, label: `${cur.label} (inactive)`, description: null, active: false, defaultQualificationModelId: null, fieldRequirements: {}, workflow: [] });
    return list;
  }, [typeList, context?.campaignType]);
  const models = useMemo(() => {
    const list = [...(modelList ?? [])];
    const cur = context?.qualificationModel;
    if (cur?.id && !list.some((m) => m.id === cur.id)) list.push({ id: cur.id, code: '', label: `${cur.label} (inactive)`, description: null, framework: 'custom', active: false, components: [] });
    return list;
  }, [modelList, context?.qualificationModel]);
  const type = types.find((t) => t.id === values.campaignTypeId);
  const model = models.find((m) => m.id === values.qualificationModelId);
  const brands = (brandOptions ?? []).filter((b: any) => b.associated || b.id === values.endClientId);
  const brand = brandOptions?.find((b: any) => b.id === values.endClientId);
  const advertiser = clients?.find((c: any) => c.id === values.clientId);

  // Restore an unsaved draft of a new campaign, then autosave every change locally.
  useEffect(() => {
    if (!draftKey) return;
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Drafts saved by the earlier four-step form carried a type code; the catalogue choice is made again.
        delete parsed.type;
        reset({ ...initial, ...parsed, ...(initial.clientId ? { clientId: initial.clientId } : {}) });
        toast.info('Restored your unsaved draft');
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (!draftKey) return;
    const t = setTimeout(() => { try { localStorage.setItem(draftKey, JSON.stringify(values)); } catch {} }, 800);
    return () => clearTimeout(t);
  }, [values, draftKey]);

  // Pre-select the default campaign type on a new campaign once the catalogue has loaded.
  useEffect(() => {
    if (editing || values.campaignTypeId || !typeList?.length) return;
    const first = typeList[0];
    setValue('campaignTypeId', first.id);
    setValue('qualificationModelId', first.defaultQualificationModelId ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeList]);

  const calc = useMemo(() => {
    const target = Number(values.targetQuantity) || 0;
    const cpl = Number(values.cpl) || 0;
    return { value: target * cpl, budgetGap: values.budget ? Number(values.budget) - target * cpl : null };
  }, [values.targetQuantity, values.cpl, values.budget]);

  /** Fields the chosen type requires that are still empty, with the step where each is set. */
  const typeIssues = useMemo(() => {
    const req = type?.fieldRequirements ?? {};
    const out: Array<{ field: string; message: string; step: number }> = [];
    if (req.endClient === 'required' && !values.endClientId) out.push({ field: 'endClientId', message: `${type!.label} campaigns need an end client`, step: 1 });
    if (req.insertionOrder === 'required' && !values.insertionOrderId) out.push({ field: 'insertionOrderId', message: `${type!.label} campaigns need an insertion order`, step: 1 });
    if (req.advertiserReference === 'required' && !values.externalCampaignId) out.push({ field: 'externalCampaignId', message: `${type!.label} campaigns need the advertiser campaign reference`, step: 0 });
    if (req.qualificationModel === 'required' && !values.qualificationModelId) out.push({ field: 'qualificationModelId', message: `${type!.label} campaigns need a qualification model`, step: 2 });
    return out;
  }, [type, values.endClientId, values.insertionOrderId, values.externalCampaignId, values.qualificationModelId]);

  function validateStep(i: number): boolean {
    clearErrors();
    const payload = toPayload(getValues());
    const fields = STEPS[i].fields;
    let ok = true;
    const schema = i === COMMERCIAL_STEP ? campaignCommercialSchema : i < COMMERCIAL_STEP ? campaignBasicsSchema : null;
    if (schema) {
      const r = schema.safeParse(payload);
      const relevant = r.success ? [] : r.error.issues.filter((iss) => fields.includes(String(iss.path[0])));
      relevant.forEach((iss) => setError(String(iss.path[0]), { message: iss.message }));
      ok = relevant.length === 0;
    }
    if (i === 1 && !payload.clientId) { setError('clientId', { message: 'Choose the advertiser' }); ok = false; }
    if (i === 2) {
      if (!payload.campaignTypeId) { setError('campaignTypeId', { message: 'Choose a campaign type' }); ok = false; }
      for (const t of typeIssues.filter((x) => x.step === 2)) { setError(t.field, { message: t.message }); ok = false; }
    }
    if (i === 4 && payload.endsOn && payload.startsOn && String(payload.endsOn) < String(payload.startsOn)) { setError('endsOn', { message: 'End date must be on or after the start date' }); ok = false; }
    return ok;
  }

  async function submit() {
    for (let i = 0; i < REVIEW_STEP; i++) if (!validateStep(i)) { setStep(i); return; }
    if (typeIssues.length) {
      setStep(typeIssues[0].step);
      setTimeout(() => typeIssues.forEach((t) => setError(t.field, { message: t.message })), 0);
      return;
    }
    setSubmitting(true);
    setServerError('');
    try {
      await onSubmit(toPayload(getValues()));
      if (draftKey) try { localStorage.removeItem(draftKey); } catch {}
    } catch (e) {
      if (e instanceof ApiError && e.fields) e.fields.forEach((f) => setError(f.path.split('.')[0], { message: f.message }));
      setServerError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const err = (k: string) => errors[k]?.message as string | undefined;
  /** Controlled select for fields whose options load asynchronously (keeps the chosen value once options arrive). */
  const bindSelect = (name: string, after?: (v: string) => void) => ({
    value: values[name] ?? '',
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setValue(name, e.target.value, { shouldDirty: true }); after?.(e.target.value); },
  });
  const UserSelect = ({ name, list, label, hint }: { name: string; list?: Array<{ id: string; fullName: string }>; label: string; hint?: string }) => (
    <Field label={label} hint={hint}>
      <Select {...register(name)}>
        <option value="">Not assigned</option>
        {(list?.length ? list : people)?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
      </Select>
    </Field>
  );
  const userName = (id: string) => people?.find((p) => p.id === id)?.fullName ?? (id ? '—' : 'Not assigned');
  const onOff = (v: boolean) => (v ? 'On' : 'Off');

  return (
    <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
      <nav className="lg:sticky lg:top-20 lg:self-start" aria-label="Steps">
        <ol className="space-y-1">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <button type="button" onClick={() => (i < step || validateStep(step)) && setStep(i)} className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm', i === step ? 'bg-white font-medium text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:bg-white/60')}>
                <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold', i < step ? 'bg-emerald-500 text-white' : i === step ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600')}>{i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
                {s.label}
              </button>
            </li>
          ))}
        </ol>
        {draftKey && <p className="mt-4 px-3 text-xs text-slate-500">Your progress is saved on this device as you type. Specifications, assets, questions and the delivery format are set up in the campaign workspace after it is created.</p>}
      </nav>

      <div>
        {serverError && <Notice tone="red" className="mb-4">{serverError}</Notice>}
        <Card>
          <CardBody className="space-y-5">
            {step === 0 && (
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Campaign name" required error={err('name')} className="md:col-span-2"><Input {...register('name')} placeholder="e.g. Dell AI Infrastructure – MQL Q1" /></Field>
                <Field label="Internal Campaign ID" hint="Assigned by Leadsmatics; unique and never editable">
                  <div className="flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-600"><Lock className="h-3.5 w-3.5" /><span className="font-mono">{context?.code ?? 'Assigned on creation (LM-YYYY-NNNNN)'}</span></div>
                </Field>
                <Field label="Advertiser Campaign Reference" hint="The advertiser's or agency's own campaign ID or PO number" error={err('externalCampaignId')}><Input {...register('externalCampaignId')} placeholder="e.g. ABC-DELL-0042" /></Field>
                <Field label="Priority"><Select {...register('priority')}>{PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</Select></Field>
                <Field label="Description / brief summary" className="md:col-span-2"><Textarea {...register('description')} rows={3} /></Field>
              </div>
            )}

            {step === 1 && (
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
                <div className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Advertiser / Direct Client" required hint="Who contracts Quore and is invoiced" error={err('clientId')}>
                      <Select {...bindSelect('clientId', () => { setValue('endClientId', ''); setValue('insertionOrderId', ''); })} disabled={editing}>
                        <option value="">Choose an advertiser</option>
                        {clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
                      </Select>
                    </Field>
                    <Field label="Insertion order" hint="Contracted volume and CPL from the advertiser's IO" error={err('insertionOrderId')}>
                      <Select {...bindSelect('insertionOrderId')} disabled={!client}>
                        <option value="">None</option>
                        {client?.insertionOrders?.map((io: any) => <option key={io.id} value={io.id}>{io.ioNumber} · {fmtNumber(io.contractedQuantity)} leads</option>)}
                      </Select>
                    </Field>
                    <Field label="End client (brand)" hint="The company whose products the campaign promotes" error={err('endClientId')} className="md:col-span-2">
                      <div className="flex gap-2">
                        <Select {...bindSelect('endClientId')} disabled={!values.clientId} className="flex-1">
                          <option value="">{values.clientId ? (brands.length ? 'No end client' : 'No end clients for this advertiser yet') : 'Choose the advertiser first'}</option>
                          {brands.map((b: any) => <option key={b.id} value={b.id}>{b.name}{b.rootDomain ? ` · ${b.rootDomain}` : ''}{b.associated ? '' : ' (relationship ended)'}</option>)}
                        </Select>
                        {canManageBrands && <Button variant="secondary" disabled={!values.clientId} onClick={() => setAddingBrand(true)}><Link2 />Add / associate</Button>}
                      </div>
                    </Field>
                    {brand && brand.advertisers.length > 1 && <Notice tone="blue" className="md:col-span-2">{brand.name} is also promoted through {brand.advertisers.filter((a: any) => a.advertiserId !== values.clientId).map((a: any) => a.advertiserName).join(', ')}. Suppression stays per advertiser: this campaign uses {advertiser?.name ?? 'this advertiser'}'s client-level list only.</Notice>}
                  </div>
                  <div className="grid gap-4 border-t border-slate-100 pt-4 md:grid-cols-2">
                    <Field label="Advertiser contact" error={err('advertiserContactName')}><Input {...register('advertiserContactName')} placeholder={client?.primaryContactName ?? ''} /></Field>
                    <Field label="Advertiser contact email" error={err('advertiserContactEmail')}><Input type="email" {...register('advertiserContactEmail')} placeholder={client?.primaryContactEmail ?? ''} /></Field>
                    <Field label="End client contact" error={err('endClientContactName')}><Input {...register('endClientContactName')} disabled={!values.endClientId} /></Field>
                    <Field label="End client contact email" error={err('endClientContactEmail')}><Input type="email" {...register('endClientContactEmail')} disabled={!values.endClientId} /></Field>
                  </div>
                </div>
                <aside className="space-y-4 rounded-lg bg-slate-50 p-4 text-sm">
                  {!values.clientId ? <p className="text-slate-500">Choose an advertiser to see its end clients and existing campaigns.</p> : (
                    <>
                      <div>
                        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">End-client relationships</p>
                        {!relationships ? <p className="text-slate-500">{can('clients.view') ? 'Loading…' : 'Not visible with your role.'}</p> : !relationships.length ? <p className="text-slate-500">None yet.</p> : (
                          <ul className="space-y-1.5">{relationships.map((r: any) => (
                            <li key={r.id} className="flex items-center justify-between gap-2">
                              <span className={cn(r.status !== 'active' && 'text-slate-400 line-through')}>{r.name}</span>
                              <span className="flex items-center gap-1 text-xs text-slate-500">{r.campaigns} camp.{r.otherAdvertisers > 0 && <Badge tone="amber">shared</Badge>}</span>
                            </li>
                          ))}</ul>
                        )}
                      </div>
                      <div>
                        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Existing campaigns</p>
                        {!client ? <p className="text-slate-500">{can('clients.view') ? 'Loading…' : 'Not visible with your role.'}</p> : !client.campaigns.length ? <p className="text-slate-500">None yet.</p> : (
                          <ul className="max-h-72 space-y-2 overflow-y-auto">{client.campaigns.slice(0, 25).map((x: any) => (
                            <li key={x.id}>
                              <Link href={`/campaigns/${x.id}`} target="_blank" className="block hover:underline"><span className="font-mono text-2xs text-slate-500">{x.code}</span> {x.name}</Link>
                              <span className="flex items-center gap-2 text-xs text-slate-500">{x.end_client_name ?? 'No end client'} · {x.type_label} <CampaignStatusBadge status={x.status} /></span>
                            </li>
                          ))}</ul>
                        )}
                      </div>
                    </>
                  )}
                </aside>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Campaign type" required hint={editing && status !== 'draft' ? 'Fixed once the campaign leaves draft' : 'What is delivered'} error={err('campaignTypeId')}>
                    <Select {...bindSelect('campaignTypeId', (v) => { const t = types.find((x) => x.id === v); setValue('qualificationModelId', t?.defaultQualificationModelId ?? ''); })} disabled={editing && status !== 'draft'}>
                      <option value="">Choose a campaign type</option>
                      {types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </Select>
                  </Field>
                  <Field label="Qualification model" hint="How a lead qualifies — chosen independently of the type" error={err('qualificationModelId')}>
                    <Select {...bindSelect('qualificationModelId')}>
                      <option value="">No qualification model</option>
                      {models.map((m) => <option key={m.id} value={m.id}>{m.label}{type?.defaultQualificationModelId === m.id ? ' (type default)' : ''}</option>)}
                    </Select>
                  </Field>
                  <Field label="Category / custom classification" hint="Free text for reporting, e.g. Cybersecurity, Q1 Pipeline Push" className="md:col-span-2"><Input {...register('category')} /></Field>
                </div>
                {type?.description && <p className="text-sm text-slate-600">{type.description}</p>}
                {typeIssues.filter((t) => t.step !== 2).length > 0 && <Notice tone="amber">{typeIssues.filter((t) => t.step !== 2).map((t) => <p key={t.field}>{t.message} — set it in “{STEPS[t.step].label}”.</p>)}</Notice>}
                {model && (
                  <div className="rounded-lg border border-slate-200 p-4">
                    <p className="text-sm font-medium text-slate-800">{model.label} components</p>
                    {model.description && <p className="mt-0.5 text-xs text-slate-500">{model.description}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">{model.components.map((c) => <Badge key={c.key} tone={c.requirement === 'mandatory' ? 'brand' : c.requirement === 'conditional' ? 'amber' : 'gray'}><span title={c.condition ?? undefined}>{c.label} · {c.requirement}</span></Badge>)}</div>
                    <p className="mt-3 text-xs text-slate-500">These are copied into the campaign specification, where they can be tuned for this campaign without changing the catalogue.</p>
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="grid gap-4 md:grid-cols-2">
                <UserSelect name="accountManagerId" label="Account manager" list={ams} hint="Owns the advertiser relationship" />
                <UserSelect name="campaignManagerId" label="Campaign manager" list={cms} hint="Runs the campaign day to day" />
                <UserSelect name="operationsManagerId" label="Operations manager" list={oms} />
                <UserSelect name="ownerId" label="Campaign owner" hint="Accountable for the campaign overall" />
              </div>
            )}

            {step === 4 && (
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Start date" required error={err('startsOn')}><Input type="date" {...register('startsOn')} /></Field>
                <Field label="End date" required error={err('endsOn')}><Input type="date" {...register('endsOn')} /></Field>
                <Field label="First lead delivery" error={err('firstDeliveryOn')}><Input type="date" {...register('firstDeliveryOn')} /></Field>
                <Field label="Delivery frequency"><Select {...register('deliveryFrequency')}>{DELIVERY_FREQUENCIES.map((f) => <option key={f} value={f}>{humanize(f)}</option>)}</Select></Field>
                <Field label="Campaign time zone"><Select {...register('timezone')}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
              </div>
            )}

            {step === 5 && (
              <div className="grid gap-5 md:grid-cols-2">
                {[
                  ['targetCountries', 'Target countries', 'Press Enter after each', COUNTRIES],
                  ['targetRegions', 'Target regions / states', 'e.g. Texas, EMEA', undefined],
                  ['targetIndustries', 'Target industries', 'e.g. Software, Banking', undefined],
                  ['targetJobFunctions', 'Target job functions', '', FUNCTIONS],
                  ['targetSeniority', 'Target seniority', '', SENIORITY],
                  ['targetCompanySizes', 'Target company size (employees)', '', SIZES],
                  ['targetJobTitles', 'Target job titles', 'e.g. CISO, IT Director', undefined],
                ].map(([name, label, ph, sugg]) => (
                  <Field key={name as string} label={label as string} className={name === 'targetJobTitles' ? 'md:col-span-2' : ''}>
                    <Controller control={control} name={name as string} render={({ field }) => <TagInput value={field.value ?? []} onChange={field.onChange} placeholder={(ph as string) || 'Type and press Enter'} suggestions={sugg as string[] | undefined} />} />
                  </Field>
                ))}
                <Notice tone="blue" className="md:col-span-2">Target countries drive geography validation at verification and final validation. Titles, functions and industries become the starting qualification criteria in the specification.</Notice>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-4">
                <p className="text-sm text-slate-600">Choose which suppression lists screen this campaign's contacts at import, enrichment and delivery. Changes after creation are recorded in the campaign history.</p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {[
                    ['suppressionGlobal', 'Global suppression', 'Opt-outs and exclusions that apply to every advertiser'],
                    ['suppressionClient', 'Client-level suppression', `${advertiser?.name ?? 'The advertiser'}'s own list. Applies to this advertiser only — never to another advertiser, even one promoting the same brand.`],
                    ['suppressionCampaign', 'Campaign suppression', 'Exclusions uploaded for this campaign'],
                  ].map(([k, label, hint]) => (
                    <li key={k} className="flex items-start justify-between gap-4 p-4">
                      <div><p className="text-sm font-medium text-slate-800">{label}</p><p className="text-xs text-slate-500">{hint}</p></div>
                      <Controller control={control} name={k} render={({ field }) => <Switch checked={!!field.value} onChange={field.onChange} label={field.value ? 'On' : 'Off'} />} />
                    </li>
                  ))}
                  <li className="flex items-start justify-between gap-4 bg-slate-50 p-4">
                    <div><p className="flex items-center gap-1.5 text-sm font-medium text-slate-800"><Lock className="h-3.5 w-3.5" />Global DNC</p><p className="text-xs text-slate-500">Do-not-contact numbers and addresses are always screened, for every campaign, advertiser and end client. This cannot be switched off.</p></div>
                    <Switch checked onChange={() => undefined} disabled label="On" />
                  </li>
                </ul>
                {(!values.suppressionGlobal || !values.suppressionClient || !values.suppressionCampaign) && <Notice tone="amber">Some suppression lists are off for this campaign. Contacts on those lists can be imported and delivered. Confirm this matches the advertiser's instructions.</Notice>}
              </div>
            )}

            {step === 7 && (
              <>
                {!canCommercial && <Notice tone="amber">You can set volumes and caps. CPL, budget and payment terms are set by someone with commercial rights.</Notice>}
                <div className="grid gap-4 md:grid-cols-3">
                  <Field label="Target lead quantity" required error={err('targetQuantity')}><Input type="number" min={1} {...register('targetQuantity')} /></Field>
                  <Field label="Contracted quantity" error={err('contractedQuantity')}><Input type="number" min={1} {...register('contractedQuantity')} disabled={!canCommercial} /></Field>
                  <Field label="Cost per lead (CPL)" required error={err('cpl')}><Input type="number" min={0} step="0.01" {...register('cpl')} disabled={!canCommercial} /></Field>
                  <Field label="Currency"><Select {...register('currency')} disabled={!canCommercial}>{['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'SGD'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
                  <Field label="Budget" error={err('budget')}><Input type="number" min={0} step="0.01" {...register('budget')} disabled={!canCommercial} /></Field>
                  <Field label="Billing model"><Select {...register('billingModel')} disabled={!canCommercial}>{BILLING_MODELS.map((b) => <option key={b} value={b}>{b === 'cpl' ? 'Cost per lead' : humanize(b)}</option>)}</Select></Field>
                  <Field label="Payment terms"><Input {...register('paymentTerms')} disabled={!canCommercial} /></Field>
                </div>
                <div className="grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-3">
                  <div><p className="text-xs text-slate-500">Campaign value (target × CPL)</p><p className="text-lg font-semibold tabular-nums">{fmtMoney(calc.value, values.currency)}</p></div>
                  <div><p className="text-xs text-slate-500">Remaining leads at start</p><p className="text-lg font-semibold tabular-nums">{fmtNumber(Number(values.targetQuantity) || 0)}</p></div>
                  {calc.budgetGap !== null && <div><p className="text-xs text-slate-500">Budget vs value</p><p className={cn('text-lg font-semibold tabular-nums', calc.budgetGap < 0 && 'text-red-600')}>{fmtMoney(calc.budgetGap, values.currency)}</p></div>}
                </div>
                <div className="grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-3">
                  <Field label="Daily lead cap" error={err('dailyCap')}><Input type="number" min={1} {...register('dailyCap')} placeholder="No cap" /></Field>
                  <Field label="Weekly lead cap" error={err('weeklyCap')}><Input type="number" min={1} {...register('weeklyCap')} placeholder="No cap" /></Field>
                  <Field label="Monthly lead cap" error={err('monthlyCap')}><Input type="number" min={1} {...register('monthlyCap')} placeholder="No cap" /></Field>
                  <Field label="Client rejection window (days)" error={err('rejectionWindowDays')}><Input type="number" min={0} {...register('rejectionWindowDays')} /></Field>
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <Checkbox label="Weekend delivery allowed" {...register('weekendDelivery')} />
                  <Checkbox label="Client approval required" {...register('clientApprovalRequired')} />
                  <Checkbox label="Lead approval required before delivery" {...register('leadApprovalRequired')} />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Duplicate policy"><Textarea rows={2} {...register('duplicatePolicy')} placeholder="e.g. No contact delivered to this advertiser in the last 90 days" /></Field>
                  <Field label="Replacement policy"><Textarea rows={2} {...register('replacementPolicy')} placeholder="e.g. Rejections within 14 days replaced 1:1" /></Field>
                </div>
              </>
            )}

            {step === REVIEW_STEP && (
              <div className="space-y-6">
                {[
                  ['Identity', 0, [['Campaign name', values.name], ['Internal Campaign ID', context?.code ?? 'Assigned on creation'], ['Advertiser reference', values.externalCampaignId || '—'], ['Priority', humanize(values.priority)]]],
                  ['Commercial relationship', 1, [['Advertiser', advertiser?.name], ['End client', brand?.name ?? 'None'], ['Insertion order', client?.insertionOrders?.find((io: any) => io.id === values.insertionOrderId)?.ioNumber ?? 'None'], ['Advertiser contact', [values.advertiserContactName, values.advertiserContactEmail].filter(Boolean).join(' · ') || '—'], ['End client contact', [values.endClientContactName, values.endClientContactEmail].filter(Boolean).join(' · ') || '—']]],
                  ['Classification', 2, [['Campaign type', type?.label], ['Qualification model', model?.label ?? 'None'], ['Category', values.category || '—']]],
                  ['Ownership', 3, [['Account manager', userName(values.accountManagerId)], ['Campaign manager', userName(values.campaignManagerId)], ['Operations manager', userName(values.operationsManagerId)], ['Owner', userName(values.ownerId)]]],
                  ['Schedule', 4, [['Dates', `${values.startsOn} → ${values.endsOn}`], ['First delivery', values.firstDeliveryOn || '—'], ['Frequency', humanize(values.deliveryFrequency)], ['Time zone', values.timezone]]],
                  ['Audience', 5, [['Countries', values.targetCountries?.join(', ') || 'Any'], ['Titles', values.targetJobTitles?.join(', ') || '—'], ['Seniority', values.targetSeniority?.join(', ') || '—']]],
                  ['Suppression & compliance', 6, [['Global suppression', onOff(values.suppressionGlobal)], ['Client-level suppression', onOff(values.suppressionClient)], ['Campaign suppression', onOff(values.suppressionCampaign)], ['Global DNC', 'Always on']]],
                  ['Commercial & delivery', 7, [['Target quantity', fmtNumber(Number(values.targetQuantity))], ['CPL', canCommercial ? fmtMoney(Number(values.cpl), values.currency) : 'Set by commercial team'], ['Campaign value', canCommercial ? fmtMoney(calc.value, values.currency) : '—'], ['Daily cap', values.dailyCap || 'None'], ['Rejection window', `${values.rejectionWindowDays} days`]]],
                ].map(([title, s, items]) => (
                  <section key={title as string}>
                    <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-800">{title as string}</h3><Button size="sm" variant="ghost" onClick={() => setStep(s as number)}>Edit</Button></div>
                    <DefinitionList cols={3} items={items as Array<[string, React.ReactNode]>} />
                  </section>
                ))}
                {typeIssues.length > 0 && <Notice tone="amber">{typeIssues.map((t) => <p key={t.field}>{t.message}.</p>)}</Notice>}
                <Notice tone="blue">{editing ? 'Saving updates the campaign and records the change in its history. The internal campaign ID never changes.' : 'The campaign is created as a draft and receives its internal ID (LM-YYYY-NNNNN). Next, complete the specification, questionnaire, assets and delivery format in the workspace, then submit for approval.'}</Notice>
              </div>
            )}
          </CardBody>
        </Card>
        <div className="mt-4 flex items-center justify-between">
          <Button variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}><ChevronLeft />Back</Button>
          <div className="flex gap-2">
            {editing && step < REVIEW_STEP && <Button variant="secondary" onClick={submit} loading={submitting}><Save />Save now</Button>}
            {step < REVIEW_STEP ? (
              <Button onClick={() => validateStep(step) && setStep((s) => s + 1)}>Next<ChevronRight /></Button>
            ) : (
              <Button onClick={submit} loading={submitting}><Check />{submitLabel}</Button>
            )}
          </div>
        </div>
      </div>
      {values.clientId && <AddEndClientDialog advertiserId={values.clientId} advertiserName={advertiser?.name} open={addingBrand} onOpenChange={setAddingBrand} onDone={(e) => setValue('endClientId', e.id)} />}
    </div>
  );
}
