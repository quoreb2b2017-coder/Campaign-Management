'use client';

import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { useDirectory } from '@/lib/hooks';

export const EMPTY_CLIENT = { name: '', website: '', industry: '', country: '', accountManagerId: '', billingEmail: '', notes: '', status: 'active' };

export function ClientFormFields({ f, setF }: { f: any; setF: (v: any) => void }) {
  const { data: ams } = useDirectory('account_manager,sales_manager,management');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Client name" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Website"><Input value={f.website ?? ''} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
      <Field label="Industry"><Input value={f.industry ?? ''} onChange={(e) => setF({ ...f, industry: e.target.value })} /></Field>
      <Field label="Country"><Input value={f.country ?? ''} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
      <Field label="Account manager"><Select value={f.accountManagerId ?? ''} onChange={(e) => setF({ ...f, accountManagerId: e.target.value })}><option value="">Not assigned</option>{ams?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select></Field>
      <Field label="Billing email"><Input type="email" value={f.billingEmail ?? ''} onChange={(e) => setF({ ...f, billingEmail: e.target.value })} /></Field>
      <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>
      <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes ?? ''} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    </div>
  );
}

export const clientPayload = (f: any) => ({ ...f, accountManagerId: f.accountManagerId || null, website: f.website || null, industry: f.industry || null, country: f.country || null, notes: f.notes || null, billingEmail: f.billingEmail || '' });

