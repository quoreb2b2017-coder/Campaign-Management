'use client';

import {
  BILLING_MODELS,
  CAMPAIGN_TYPE_LABELS,
  CAMPAIGN_TYPES,
  campaignBasicsSchema,
  campaignCommercialSchema,
  DELIVERY_FREQUENCIES,
  PRIORITIES,
} from '@leadsmatics/contracts';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { TagInput } from '@/components/tag-input';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { DefinitionList, Notice } from '@/components/ui/misc';
import { api, ApiError, errorMessage } from '@/lib/api';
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

const STEPS = [
  { key: 'basics', label: 'Basic information', fields: ['name', 'clientId', 'type', 'startsOn', 'endsOn', 'priority'] },
  { key: 'targeting', label: 'Audience & targeting', fields: [] },
  { key: 'commercial', label: 'Commercial & delivery', fields: ['targetQuantity', 'cpl'] },
  { key: 'review', label: 'Review', fields: [] },
];

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export const EMPTY_CAMPAIGN: CampaignFormValues = {
  name: '', clientId: '', insertionOrderId: '', externalCampaignId: '', type: 'content_syndication', category: '', priority: 'normal',
  ownerId: '', accountManagerId: '', campaignManagerId: '', operationsManagerId: '', startsOn: today(), endsOn: plusDays(30), firstDeliveryOn: '',
  deliveryFrequency: 'weekly', timezone: 'America/Chicago', description: '',
  targetCountries: [], targetRegions: [], targetIndustries: [], targetJobFunctions: [], targetSeniority: [], targetCompanySizes: [], targetJobTitles: [],
  targetQuantity: 500, contractedQuantity: '', cpl: 0, budget: '', currency: 'USD', billingModel: 'cpl', paymentTerms: 'Net 30',
  dailyCap: '', weeklyCap: '', monthlyCap: '', weekendDelivery: false, clientApprovalRequired: false, leadApprovalRequired: true,
  duplicatePolicy: '', replacementPolicy: '', rejectionWindowDays: 14,
};

/** Converts form strings to the API shape: blanks become null, numbers become numbers. */
export function toPayload(v: CampaignFormValues) {
  const out: Record<string, unknown> = {};
  const nums = ['targetQuantity', 'contractedQuantity', 'cpl', 'budget', 'dailyCap', 'weeklyCap', 'monthlyCap', 'rejectionWindowDays'];
  for (const [k, val] of Object.entries(v)) {
    if (nums.includes(k)) out[k] = val === '' || val === null || val === undefined ? (k === 'cpl' ? 0 : null) : Number(val);
    else if (val === '') out[k] = ['name', 'clientId', 'type', 'startsOn', 'endsOn'].includes(k) ? '' : null;
    else out[k] = val;
  }
  return out;
}

export function CampaignForm({ initial, onSubmit, submitLabel, draftKey, editing }: { initial: CampaignFormValues; onSubmit: (payload: Record<string, unknown>) => Promise<void>; submitLabel: string; draftKey?: string; editing?: boolean }) {
  const can = useCan();
  const canCommercial = can('commercial.edit');
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const form = useForm<CampaignFormValues>({ defaultValues: initial });
  const { register, control, watch, setError, clearErrors, formState: { errors }, getValues, reset } = form;
  const values = watch();
  const { data: clients } = useQuery({ queryKey: ['client-options'], queryFn: () => api.get('/clients/options') });
  const { data: client } = useQuery({ queryKey: ['client', values.clientId], queryFn: () => api.get(`/clients/${values.clientId}`), enabled: !!values.clientId && can('clients.view') });
  const { data: people } = useDirectory();
  const { data: cms } = useDirectory('campaign_manager,management,super_admin');
  const { data: ams } = useDirectory('account_manager,sales_manager,management');
  const { data: oms } = useDirectory('operations_manager,management');

  // Restore an unsaved draft of a new campaign, then autosave every change locally.
  useEffect(() => {
    if (!draftKey) return;
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        reset({ ...initial, ...JSON.parse(saved) });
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

  const calc = useMemo(() => {
    const target = Number(values.targetQuantity) || 0;
    const cpl = Number(values.cpl) || 0;
    return { value: target * cpl, budgetGap: values.budget ? Number(values.budget) - target * cpl : null };
  }, [values.targetQuantity, values.cpl, values.budget]);

  function validateStep(i: number): boolean {
    clearErrors();
    const payload = toPayload(getValues());
    const schema = i === 0 ? campaignBasicsSchema : i === 2 ? campaignCommercialSchema : null;
    if (!schema) return true;
    const r = schema.safeParse(payload);
    const relevant = r.success ? [] : r.error.issues.filter((iss) => i !== 0 || STEPS[0].fields.includes(String(iss.path[0])) || ['ownerId', 'insertionOrderId'].includes(String(iss.path[0])));
    relevant.forEach((iss) => setError(String(iss.path[0]), { message: iss.message }));
    if (i === 0 && payload.endsOn && payload.startsOn && String(payload.endsOn) < String(payload.startsOn)) {
      setError('endsOn', { message: 'End date must be on or after the start date' });
      return false;
    }
    return relevant.length === 0;
  }

  async function submit() {
    for (const i of [0, 2]) if (!validateStep(i)) { setStep(i); return; }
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
  const UserSelect = ({ name, list, label }: { name: string; list?: Array<{ id: string; fullName: string }>; label: string }) => (
    <Field label={label}>
      <Select {...register(name)}>
        <option value="">Not assigned</option>
        {(list?.length ? list : people)?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
      </Select>
    </Field>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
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
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Campaign name" required error={err('name')} className="md:col-span-2"><Input {...register('name')} placeholder="e.g. Acme Cloud Security Q4 — Content Syndication" /></Field>
                  <Field label="Client / advertiser" required error={err('clientId')}>
                    <Select {...register('clientId')} disabled={editing}>
                      <option value="">Choose a client</option>
                      {clients?.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
                    </Select>
                  </Field>
                  <Field label="Insertion order" hint="Contracted volume and CPL from the client's IO">
                    <Select {...register('insertionOrderId')} disabled={!client}>
                      <option value="">None</option>
                      {client?.insertionOrders?.map((io: any) => <option key={io.id} value={io.id}>{io.ioNumber} · {fmtNumber(io.contractedQuantity)} leads</option>)}
                    </Select>
                  </Field>
                  <Field label="Campaign type" required error={err('type')}>
                    <Select {...register('type')} disabled={editing && initial.status !== 'draft'}>
                      {CAMPAIGN_TYPES.map((t) => <option key={t} value={t}>{CAMPAIGN_TYPE_LABELS[t]}</option>)}
                    </Select>
                  </Field>
                  <Field label="Category"><Input {...register('category')} placeholder="e.g. Cybersecurity" /></Field>
                  <Field label="External campaign ID" hint="The client's own reference"><Input {...register('externalCampaignId')} /></Field>
                  <Field label="Priority">
                    <Select {...register('priority')}>{PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</Select>
                  </Field>
                </div>
                <div className="grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-2">
                  <UserSelect name="ownerId" label="Campaign owner" />
                  <UserSelect name="accountManagerId" label="Account manager" list={ams} />
                  <UserSelect name="campaignManagerId" label="Campaign manager" list={cms} />
                  <UserSelect name="operationsManagerId" label="Operations manager" list={oms} />
                </div>
                <div className="grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-3">
                  <Field label="Start date" required error={err('startsOn')}><Input type="date" {...register('startsOn')} /></Field>
                  <Field label="End date" required error={err('endsOn')}><Input type="date" {...register('endsOn')} /></Field>
                  <Field label="First lead delivery"><Input type="date" {...register('firstDeliveryOn')} /></Field>
                  <Field label="Delivery frequency"><Select {...register('deliveryFrequency')}>{DELIVERY_FREQUENCIES.map((f) => <option key={f} value={f}>{humanize(f)}</option>)}</Select></Field>
                  <Field label="Campaign time zone"><Select {...register('timezone')}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
                </div>
                <Field label="Description / brief summary"><Textarea {...register('description')} rows={3} /></Field>
              </>
            )}

            {step === 1 && (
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

            {step === 2 && (
              <>
                {!canCommercial && <Notice tone="amber">You can set volumes and caps. CPL, budget and payment terms are set by someone with commercial rights.</Notice>}
                <div className="grid gap-4 md:grid-cols-3">
                  <Field label="Target lead quantity" required error={err('targetQuantity')}><Input type="number" min={1} {...register('targetQuantity')} /></Field>
                  <Field label="Contracted quantity"><Input type="number" min={1} {...register('contractedQuantity')} disabled={!canCommercial} /></Field>
                  <Field label="Cost per lead (CPL)" required error={err('cpl')}><Input type="number" min={0} step="0.01" {...register('cpl')} disabled={!canCommercial} /></Field>
                  <Field label="Currency"><Select {...register('currency')} disabled={!canCommercial}>{['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'SGD'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
                  <Field label="Budget"><Input type="number" min={0} step="0.01" {...register('budget')} disabled={!canCommercial} /></Field>
                  <Field label="Billing model"><Select {...register('billingModel')} disabled={!canCommercial}>{BILLING_MODELS.map((b) => <option key={b} value={b}>{b === 'cpl' ? 'Cost per lead' : humanize(b)}</option>)}</Select></Field>
                  <Field label="Payment terms"><Input {...register('paymentTerms')} disabled={!canCommercial} /></Field>
                </div>
                <div className="grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-3">
                  <div><p className="text-xs text-slate-500">Campaign value (target × CPL)</p><p className="text-lg font-semibold tabular-nums">{fmtMoney(calc.value, values.currency)}</p></div>
                  <div><p className="text-xs text-slate-500">Remaining leads at start</p><p className="text-lg font-semibold tabular-nums">{fmtNumber(Number(values.targetQuantity) || 0)}</p></div>
                  {calc.budgetGap !== null && <div><p className="text-xs text-slate-500">Budget vs value</p><p className={cn('text-lg font-semibold tabular-nums', calc.budgetGap < 0 && 'text-red-600')}>{fmtMoney(calc.budgetGap, values.currency)}</p></div>}
                </div>
                <div className="grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-3">
                  <Field label="Daily lead cap"><Input type="number" min={1} {...register('dailyCap')} placeholder="No cap" /></Field>
                  <Field label="Weekly lead cap"><Input type="number" min={1} {...register('weeklyCap')} placeholder="No cap" /></Field>
                  <Field label="Monthly lead cap"><Input type="number" min={1} {...register('monthlyCap')} placeholder="No cap" /></Field>
                  <Field label="Client rejection window (days)"><Input type="number" min={0} {...register('rejectionWindowDays')} /></Field>
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <Checkbox label="Weekend delivery allowed" {...register('weekendDelivery')} />
                  <Checkbox label="Client approval required" {...register('clientApprovalRequired')} />
                  <Checkbox label="Lead approval required before delivery" {...register('leadApprovalRequired')} />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Duplicate policy"><Textarea rows={2} {...register('duplicatePolicy')} placeholder="e.g. No contact delivered to this client in the last 90 days" /></Field>
                  <Field label="Replacement policy"><Textarea rows={2} {...register('replacementPolicy')} placeholder="e.g. Rejections within 14 days replaced 1:1" /></Field>
                </div>
              </>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <DefinitionList cols={3} items={[
                  ['Name', values.name], ['Client', clients?.find((c: any) => c.id === values.clientId)?.name], ['Type', CAMPAIGN_TYPE_LABELS[values.type as keyof typeof CAMPAIGN_TYPE_LABELS]],
                  ['Priority', humanize(values.priority)], ['Dates', `${values.startsOn} → ${values.endsOn}`], ['Delivery', humanize(values.deliveryFrequency)],
                  ['Countries', values.targetCountries?.join(', ') || 'Any'], ['Titles', values.targetJobTitles?.join(', ') || '—'], ['Seniority', values.targetSeniority?.join(', ') || '—'],
                  ['Target quantity', fmtNumber(Number(values.targetQuantity))], ['CPL', canCommercial ? fmtMoney(Number(values.cpl), values.currency) : 'Set by commercial team'], ['Campaign value', canCommercial ? fmtMoney(calc.value, values.currency) : '—'],
                  ['Daily cap', values.dailyCap || 'None'], ['Rejection window', `${values.rejectionWindowDays} days`], ['Time zone', values.timezone],
                ]} />
                <Notice tone="blue">{editing ? 'Saving updates the campaign and records the change in its history.' : 'The campaign is created as a draft with code LM-YYYY-NNNNN. Next, complete the specification, questionnaire, assets and delivery format in the workspace, then submit for approval.'}</Notice>
              </div>
            )}
          </CardBody>
        </Card>
        <div className="mt-4 flex items-center justify-between">
          <Button variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}><ChevronLeft />Back</Button>
          <div className="flex gap-2">
            {editing && step < 3 && <Button variant="secondary" onClick={submit} loading={submitting}><Save />Save now</Button>}
            {step < STEPS.length - 1 ? (
              <Button onClick={() => validateStep(step) && setStep((s) => s + 1)}>Next<ChevronRight /></Button>
            ) : (
              <Button onClick={submit} loading={submitting}><Check />{submitLabel}</Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
