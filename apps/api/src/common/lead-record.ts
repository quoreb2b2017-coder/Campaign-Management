import { accounts, callAttempts, campaigns, contacts, leads, leadVersions } from '@leadsmatics/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Executor } from './db';

type Lead = typeof leads.$inferSelect;
type Contact = typeof contacts.$inferSelect;
type Account = typeof accounts.$inferSelect;
type Campaign = typeof campaigns.$inferSelect;

/** Flattens a lead into the field-registry keys used by specs, validation and delivery mappings. */
export function flattenLead(l: Lead, c: Contact, a: Account | null, camp: Pick<Campaign, 'code' | 'name'>, call?: { createdAt: Date; notes: string | null; recordingRef: string | null } | null) {
  const custom = (l.customData ?? {}) as Record<string, unknown>;
  const extra = (c.extra ?? {}) as Record<string, unknown>;
  return {
    first_name: c.firstName,
    last_name: c.lastName,
    business_email: c.email,
    direct_phone: c.directPhone,
    mobile_phone: c.mobilePhone,
    linkedin_url: c.linkedinUrl,
    job_title: c.jobTitle,
    job_function: c.jobFunction,
    seniority: c.seniority,
    department: c.department,
    company_name: a?.name ?? (extra.company_name as string) ?? null,
    company_website: a?.domain ?? null,
    company_phone: a?.phone ?? null,
    industry: a?.industry ?? null,
    employee_size: a?.employeeSize ?? null,
    revenue_range: a?.revenueRange ?? null,
    company_linkedin_url: a?.linkedinUrl ?? null,
    company_address: c.companyAddress,
    city: c.city,
    state: c.state,
    postal_code: c.postalCode,
    country: c.country,
    lead_capture_date: (custom.lead_capture_date as string) ?? l.createdAt.toISOString(),
    asset_name: (custom.asset_name as string) ?? null,
    consent_text: (custom.consent_text as string) ?? null,
    verification_url: (custom.verification_url as string) ?? null,
    campaign_code: camp.code,
    campaign_name: camp.name,
    lead_code: l.code,
    qualification_score: l.qualificationScore,
    call_date: call?.createdAt?.toISOString() ?? null,
    call_notes: call?.notes ?? null,
    recording_ref: call?.recordingRef ?? null,
    ...Object.fromEntries(Object.entries(custom).filter(([k]) => k.startsWith('custom.'))),
  } as Record<string, unknown>;
}

/** Builds the record a delivery file is generated from: the frozen submission, plus lead metadata. */
export async function deliveryRecords(ex: Executor, leadIds: string[], camp: Pick<Campaign, 'code' | 'name'>) {
  if (!leadIds.length) return new Map<string, Record<string, unknown>>();
  const list = await ex
    .select({ l: leads, c: contacts, a: accounts })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(accounts, eq(accounts.id, leads.accountId))
    .where(inArray(leads.id, leadIds));
  const versions = await ex.select().from(leadVersions).where(inArray(leadVersions.leadId, leadIds)).orderBy(desc(leadVersions.versionNo));
  const calls = await ex.select().from(callAttempts).where(and(inArray(callAttempts.leadId, leadIds), eq(callAttempts.disposition, 'qualified'))).orderBy(desc(callAttempts.createdAt));
  const out = new Map<string, Record<string, unknown>>();
  for (const r of list) {
    const live = flattenLead(r.l, r.c, r.a, camp, calls.find((x) => x.leadId === r.l.id) ?? null);
    const v = versions.find((x) => x.leadId === r.l.id);
    // The frozen version wins for the fields it holds; system metadata comes from the live row.
    out.set(r.l.id, { ...live, ...((v?.data as Record<string, unknown>) ?? {}), lead_code: r.l.code, campaign_code: camp.code, campaign_name: camp.name });
  }
  return out;
}
