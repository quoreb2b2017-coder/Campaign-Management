'use client';

import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { useDirectory } from '@/lib/hooks';

/** Advertiser / direct client: the company or agency that contracts Quore (stored in `clients`). */
export const EMPTY_CLIENT = {
  name: '', website: '', industry: '', country: '', accountManagerId: '', status: 'active', notes: '',
  primaryContactName: '', primaryContactEmail: '', primaryContactPhone: '',
  billingContactName: '', billingEmail: '', billingContactPhone: '', commercialTerms: '',
};

/** Form values from an advertiser record returned by GET /clients/:id. */
export function clientValues(c: any) {
  const out: Record<string, string> = {};
  for (const k of Object.keys(EMPTY_CLIENT)) out[k] = c?.[k] ?? (EMPTY_CLIENT as Record<string, string>)[k];
  return out;
}

export function ClientFormFields({ f, setF }: { f: any; setF: (v: any) => void }) {
  const { data: ams } = useDirectory('account_manager,sales_manager,management');
  const bind = (k: string) => ({ value: f[k] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Advertiser name" required hint="The company or agency that contracts Quore and is invoiced" className="sm:col-span-2"><Input {...bind('name')} placeholder="e.g. ABC Marketing Agency" /></Field>
        <Field label="Website"><Input {...bind('website')} /></Field>
        <Field label="Industry"><Input {...bind('industry')} /></Field>
        <Field label="Country"><Input {...bind('country')} /></Field>
        <Field label="Account manager"><Select {...bind('accountManagerId')}><option value="">Not assigned</option>{ams?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select></Field>
        <Field label="Status"><Select {...bind('status')}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>
      </div>
      <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
        <Field label="Primary contact"><Input {...bind('primaryContactName')} /></Field>
        <Field label="Primary contact email"><Input type="email" {...bind('primaryContactEmail')} /></Field>
        <Field label="Primary contact phone"><Input {...bind('primaryContactPhone')} /></Field>
        <Field label="Billing contact"><Input {...bind('billingContactName')} /></Field>
        <Field label="Billing email"><Input type="email" {...bind('billingEmail')} /></Field>
        <Field label="Billing contact phone"><Input {...bind('billingContactPhone')} /></Field>
      </div>
      <div className="grid gap-4 border-t border-slate-100 pt-4">
        <Field label="Commercial terms" hint="Standing terms with this advertiser; insertion orders carry the contract details"><Textarea rows={2} {...bind('commercialTerms')} /></Field>
        <Field label="Notes"><Textarea rows={2} {...bind('notes')} /></Field>
      </div>
    </div>
  );
}

const blankToNull = ['accountManagerId', 'website', 'industry', 'country', 'notes', 'primaryContactName', 'primaryContactEmail', 'primaryContactPhone', 'billingContactName', 'billingContactPhone', 'commercialTerms'];
export const clientPayload = (f: any) => {
  const out: Record<string, unknown> = { ...f, billingEmail: f.billingEmail || '' };
  for (const k of blankToNull) out[k] = f[k] ? f[k] : null;
  return out;
};
