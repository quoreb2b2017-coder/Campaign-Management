/**
 * Suppression and DNC screening. One service used by DICE (records) and by the existing lead workflow
 * (allocation, calling, delivery). DNC outranks suppression; nothing (score, enrichment, QC, role) overrides either.
 * If a check cannot complete, callers treat the result as not eligible (fail closed).
 */
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ScreeningResult, ScreeningStage } from '@leadsmatics/contracts';
import { campaigns, contacts, dataProjects, dataScreenings, Database } from '@leadsmatics/db';
import { checkEmail, checkPhone, rootDomain, standardizeCountry } from '@leadsmatics/rules';
import { eq, sql } from 'drizzle-orm';
import { DB, Executor, rows } from '../../common/db';
import { legacyEmailHash, matchKey } from './shared';

export interface ScreenValues {
  emails: string[];
  /** E.164 numbers. */
  phones: string[];
  domains: string[];
}
export interface ScreenScope {
  clientId: string | null;
  campaignId: string | null;
}
export interface VaultMatch {
  vault: 'dnc' | 'suppression' | 'contact_flag';
  entryId: string | null;
  kind: string;
  scope: string;
  reason: string | null;
  source: string | null;
  jurisdiction?: string | null;
}
export interface ScreenOutcome {
  result: ScreeningResult;
  matches: VaultMatch[];
  error?: string;
}

const uniq = <T>(a: T[]) => [...new Set(a)];

@Injectable()
export class ScreeningService {
  private log = new Logger('Screening');
  constructor(@Inject(DB) private db: Database) {}

  /** Normalised identifiers of a contact (phones parsed with the contact's country). */
  contactValues(c: { email: string | null; directPhone: string | null; mobilePhone: string | null; country: string | null }, extraPhones: Array<string | null> = []): ScreenValues {
    const iso2 = standardizeCountry(c.country).iso2;
    const e = checkEmail(c.email);
    const phones = [c.directPhone, c.mobilePhone, ...extraPhones].map((p) => (p ? checkPhone(p, iso2) : null)).filter((p) => p?.e164).map((p) => p!.e164!);
    const domain = e.domain ? rootDomain(e.domain) : null;
    return { emails: e.normalized ? [e.normalized] : [], phones: uniq(phones), domains: uniq([e.domain, domain].filter((d): d is string => !!d)) };
  }

  /**
   * Suppression scope for a screening. Global, advertiser (client) and campaign suppression lists each apply only
   * when the campaign has that switch on; without a campaign all apply. Client-level means the advertiser, never the
   * end client. The DNC vault is not affected by these switches: every DNC entry in scope always applies.
   */
  private async suppressionCond(ex: Executor, alias: string, scope: ScreenScope) {
    const a = sql.raw(alias);
    let flags = { g: true, c: true, k: true };
    if (scope.campaignId) {
      const [f] = await rows<{ g: boolean; c: boolean; k: boolean }>(ex, sql`select suppression_global g, suppression_client c, suppression_campaign k from campaigns where id = ${scope.campaignId}`);
      if (f) flags = f;
    }
    const parts = [
      flags.g ? sql`(${a}.client_id is null and ${a}.campaign_id is null)` : null,
      flags.c && scope.clientId ? sql`(${a}.client_id = ${scope.clientId} and ${a}.campaign_id is null)` : null,
      flags.k && scope.campaignId ? sql`${a}.campaign_id = ${scope.campaignId}` : null,
    ].filter((x): x is NonNullable<typeof x> => !!x);
    return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
  }

  /** Looks values up in both vaults for one tenant and scope. Throws on database errors (callers fail closed). */
  async lookup(ex: Executor, tenantId: string, v: ScreenValues, scope: ScreenScope): Promise<VaultMatch[]> {
    const emailLegacy = v.emails.map(legacyEmailHash);
    const emailKeys = v.emails.map((e) => matchKey('email', e));
    const phoneKeys = v.phones.map((p) => matchKey('phone', p));
    if (!emailLegacy.length && !phoneKeys.length && !v.domains.length) return [];
    const arr = (a: string[]) => sql`array[${sql.join((a.length ? a : ['']).map((x) => sql`${x}`), sql`, `)}]::text[]`;
    const scopeCond = (alias: string) => {
      const a = sql.raw(alias);
      return sql`(${a}.client_id is null and ${a}.campaign_id is null${scope.clientId ? sql` or ${a}.client_id = ${scope.clientId}` : sql``}${scope.campaignId ? sql` or ${a}.campaign_id = ${scope.campaignId}` : sql``})`;
    };
    const supScope = await this.suppressionCond(ex, 's', scope);
    const sup = await rows<{ id: string; kind: string; client_id: string | null; campaign_id: string | null; reason: string | null; source: string | null; jurisdiction: string | null }>(ex, sql`
      select s.id, s.kind, s.client_id, s.campaign_id, s.reason, s.source, s.jurisdiction from suppressions s
      where s.tenant_id = ${tenantId} and s.status = 'active' and ${supScope} and (
        (s.kind = 'email' and (s.value = any(${arr(emailLegacy)}) or s.match_key = any(${arr(emailKeys)})))
        or (s.kind = 'phone' and s.match_key = any(${arr(phoneKeys)}))
        or (s.kind = 'domain' and s.value = any(${arr(v.domains)})))`);
    const dnc = await rows<{ id: string; kind: string; scope: string; reason: string | null; source: string; jurisdiction: string | null }>(ex, sql`
      select d.id, d.kind, d.scope, d.reason, d.source, d.jurisdiction from dnc_entries d
      where d.tenant_id = ${tenantId} and d.status = 'active' and ${scopeCond('d')} and (
        (d.kind = 'email' and d.match_key = any(${arr(emailKeys)})) or (d.kind = 'phone' and d.match_key = any(${arr(phoneKeys)})))`);
    return [
      ...dnc.map((d) => ({ vault: 'dnc' as const, entryId: d.id, kind: d.kind, scope: d.scope, reason: d.reason, source: d.source, jurisdiction: d.jurisdiction })),
      ...sup.map((s) => ({ vault: 'suppression' as const, entryId: s.id, kind: s.kind, scope: s.campaign_id ? 'campaign' : s.client_id ? 'client' : 'global', reason: s.reason, source: s.source, jurisdiction: s.jurisdiction })),
    ];
  }

  static outcome(matches: VaultMatch[]): ScreeningResult {
    if (matches.some((m) => m.vault === 'dnc' || m.vault === 'contact_flag')) return 'dnc';
    if (matches.length) return 'suppressed';
    return 'clear';
  }

  /**
   * Screens a contact for a lead workflow step and records the result. Errors return result 'error'
   * (never 'clear'), so callers that require 'clear' fail closed.
   */
  async screenContact(ex: Executor, input: { tenantId: string; contactId: string; campaignId: string | null; leadId?: string | null; stage: ScreeningStage; actorId: string | null }): Promise<ScreenOutcome> {
    try {
      const c = (await (ex as Database).select().from(contacts).where(eq(contacts.id, input.contactId)))[0];
      if (!c || c.tenantId !== input.tenantId) return { result: 'error', matches: [], error: 'contact not found' };
      const camp = input.campaignId ? (await (ex as Database).select({ clientId: campaigns.clientId }).from(campaigns).where(eq(campaigns.id, input.campaignId)))[0] : null;
      const matches = await this.lookup(ex, input.tenantId, this.contactValues(c), { clientId: camp?.clientId ?? null, campaignId: input.campaignId });
      if (c.isDnc) matches.unshift({ vault: 'contact_flag', entryId: null, kind: 'contact', scope: 'global', reason: 'contact marked do-not-contact', source: null });
      const result = ScreeningService.outcome(matches);
      await ex.insert(dataScreenings).values({ tenantId: input.tenantId, contactId: c.id, leadId: input.leadId ?? null, stage: input.stage, result, matches, actorId: input.actorId });
      return { result, matches };
    } catch (e) {
      this.log.error(`screening failed (${input.stage}): ${(e as Error).message}`);
      try {
        await this.db.insert(dataScreenings).values({ tenantId: input.tenantId, contactId: input.contactId, leadId: input.leadId ?? null, stage: input.stage, result: 'error', matches: [{ error: (e as Error).message }], actorId: input.actorId });
      } catch {
        /* history write is best effort when the database itself is failing */
      }
      return { result: 'error', matches: [], error: (e as Error).message };
    }
  }

  /**
   * Screens DICE records (current values) and updates their screening status. Records with a DNC or suppression
   * match become BLOCKED; clear records move to NEEDS_QC (unless already reviewed). Returns counts.
   */
  async screenRecords(ex: Executor, projectId: string, ids: string[], stage: ScreeningStage, actorId: string | null, jobId: string | null, scopeOverride?: ScreenScope) {
    const project = (await (ex as Database).select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const camp = project.campaignId ? (await (ex as Database).select({ clientId: campaigns.clientId }).from(campaigns).where(eq(campaigns.id, project.campaignId)))[0] : null;
    const scope = scopeOverride ?? { clientId: project.clientId ?? camp?.clientId ?? null, campaignId: project.campaignId };
    const recs = await rows<{ id: string; email_norm: string | null; phone_keys: string[]; company_domain: string | null; email_domain: string | null; state: string; contact_id: string | null }>(
      ex, sql`select id, email_norm, phone_keys, company_domain, email_domain, state, contact_id from data_records where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`,
    );
    const counts = { clear: 0, suppressed: 0, dnc: 0, error: 0 };
    // One vault query for the whole batch, then mapped back to records.
    const all: ScreenValues = { emails: [], phones: [], domains: [] };
    for (const r of recs) {
      if (r.email_norm) all.emails.push(r.email_norm);
      all.phones.push(...(r.phone_keys ?? []));
      for (const d of [r.company_domain, r.email_domain]) if (d) all.domains.push(d);
    }
    let matches: VaultMatch[] & Array<{ _value?: string }> = [];
    let failed: string | null = null;
    try {
      matches = await this.lookupDetailed(ex, project.tenantId, { emails: uniq(all.emails), phones: uniq(all.phones), domains: uniq(all.domains) }, scope);
    } catch (e) {
      failed = (e as Error).message;
    }
    const flagged = recs.filter((r) => r.contact_id).length
      ? new Set((await rows<{ id: string }>(ex, sql`select id from contacts where is_dnc and id in (${sql.join(recs.filter((r) => r.contact_id).map((r) => sql`${r.contact_id}::uuid`), sql`, `)})`)).map((x) => x.id))
      : new Set<string>();
    const history: Array<typeof dataScreenings.$inferInsert> = [];
    const updates: Array<{ id: string; status: string; state: string }> = [];
    for (const r of recs) {
      let result: ScreeningResult;
      let mine: VaultMatch[] = [];
      if (failed) result = 'error';
      else {
        const keys = new Set<string>([...(r.email_norm ? [`email:${r.email_norm}`] : []), ...(r.phone_keys ?? []).map((p) => `phone:${p}`), ...[r.company_domain, r.email_domain].filter(Boolean).map((d) => `domain:${d}`)]);
        mine = (matches as Array<VaultMatch & { _value?: string }>).filter((m) => keys.has(m._value ?? '')).map(({ _value, ...m }) => m as VaultMatch);
        if (r.contact_id && flagged.has(r.contact_id)) mine.unshift({ vault: 'contact_flag', entryId: null, kind: 'contact', scope: 'global', reason: 'existing contact marked do-not-contact', source: null });
        result = ScreeningService.outcome(mine);
      }
      counts[result as keyof typeof counts]++;
      history.push({ tenantId: project.tenantId, projectId, recordId: r.id, contactId: r.contact_id, stage, result, matches: failed ? [{ error: failed }] : mine, actorId, jobId });
      const reviewed = ['APPROVED', 'REJECTED', 'EXPORT_READY', 'EXPORTED', 'PROMOTED', 'MERGED'].includes(r.state);
      const state = result === 'dnc' || result === 'suppressed' ? (['MERGED', 'PROMOTED', 'EXPORTED'].includes(r.state) ? r.state : 'BLOCKED') : result === 'clear' ? (reviewed ? r.state : 'NEEDS_QC') : r.state;
      updates.push({ id: r.id, status: result, state });
    }
    if (history.length) await ex.insert(dataScreenings).values(history);
    if (updates.length) {
      await ex.execute(sql`update data_records r set screening_status = x.status, state = x.state, screened_at = now(), updated_at = now()
        from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as x(id uuid, status text, state text) where r.id = x.id`);
    }
    return counts;
  }

  /**
   * Screens many lead contacts at once for one campaign scope. Every contact gets a result; any failure makes
   * every result 'error' (fail closed). History rows are written when `record` is true.
   */
  async screenLeadContacts(ex: Executor, input: { tenantId: string; scope: ScreenScope; items: Array<{ contactId: string; leadId?: string | null }>; stage: ScreeningStage; actorId: string | null; record?: boolean }): Promise<Map<string, ScreenOutcome>> {
    const out = new Map<string, ScreenOutcome>();
    if (!input.items.length) return out;
    try {
      const ids = uniq(input.items.map((i) => i.contactId));
      const cs = await rows<{ id: string; tenant_id: string; email: string | null; direct_phone: string | null; mobile_phone: string | null; country: string | null; is_dnc: boolean }>(
        ex, sql`select id, tenant_id, email, direct_phone, mobile_phone, country, is_dnc from contacts where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`,
      );
      const vals = new Map(cs.map((c) => [c.id, this.contactValues({ email: c.email, directPhone: c.direct_phone, mobilePhone: c.mobile_phone, country: c.country })]));
      const all: ScreenValues = { emails: [], phones: [], domains: [] };
      for (const v of vals.values()) {
        all.emails.push(...v.emails);
        all.phones.push(...v.phones);
        all.domains.push(...v.domains);
      }
      const matches = await this.lookupDetailed(ex, input.tenantId, { emails: uniq(all.emails), phones: uniq(all.phones), domains: uniq(all.domains) }, input.scope);
      for (const c of cs) {
        if (c.tenant_id !== input.tenantId) {
          out.set(c.id, { result: 'error', matches: [], error: 'contact belongs to another tenant' });
          continue;
        }
        const v = vals.get(c.id)!;
        const keys = new Set([...v.emails.map((e) => `email:${e}`), ...v.phones.map((p) => `phone:${p}`), ...v.domains.map((d) => `domain:${d}`)]);
        const mine: VaultMatch[] = matches.filter((m) => keys.has(m._value ?? '')).map(({ _value, ...m }) => m);
        if (c.is_dnc) mine.unshift({ vault: 'contact_flag', entryId: null, kind: 'contact', scope: 'global', reason: 'contact marked do-not-contact', source: null });
        out.set(c.id, { result: ScreeningService.outcome(mine), matches: mine });
      }
      for (const id of ids) if (!out.has(id)) out.set(id, { result: 'error', matches: [], error: 'contact not found' });
    } catch (e) {
      this.log.error(`batch screening failed (${input.stage}): ${(e as Error).message}`);
      for (const i of input.items) out.set(i.contactId, { result: 'error', matches: [], error: (e as Error).message });
    }
    if (input.record !== false) {
      try {
        await ex.insert(dataScreenings).values(input.items.map((i) => {
          const o = out.get(i.contactId)!;
          return { tenantId: input.tenantId, contactId: i.contactId, leadId: i.leadId ?? null, stage: input.stage, result: o.result, matches: o.error ? [{ error: o.error }] : o.matches, actorId: input.actorId };
        }));
      } catch (e) {
        this.log.error(`screening history write failed: ${(e as Error).message}`);
      }
    }
    return out;
  }

  /** Batch lookup returning matches keyed by tag (`email:x`, `phone:+1…`, `domain:d`). Throws on failure. */
  async matchTags(ex: Executor, tenantId: string, v: ScreenValues, scope: ScreenScope): Promise<Map<string, VaultMatch[]>> {
    const out = new Map<string, VaultMatch[]>();
    if (!v.emails.length && !v.phones.length && !v.domains.length) return out;
    for (const m of await this.lookupDetailed(ex, tenantId, { emails: uniq(v.emails), phones: uniq(v.phones), domains: uniq(v.domains) }, scope)) {
      const { _value, ...rest } = m;
      if (_value) out.set(_value, [...(out.get(_value) ?? []), rest]);
    }
    return out;
  }

  /** Like lookup, but tags each match with the normalised value it matched (for batch mapping). */
  private async lookupDetailed(ex: Executor, tenantId: string, v: ScreenValues, scope: ScreenScope) {
    const byLegacy = new Map(v.emails.map((e) => [legacyEmailHash(e), `email:${e}`]));
    const byEmailKey = new Map(v.emails.map((e) => [matchKey('email', e), `email:${e}`]));
    const byPhoneKey = new Map(v.phones.map((p) => [matchKey('phone', p), `phone:${p}`]));
    const arr = (a: string[]) => sql`array[${sql.join((a.length ? a : ['']).map((x) => sql`${x}`), sql`, `)}]::text[]`;
    const scopeCond = (alias: string) => {
      const a = sql.raw(alias);
      return sql`(${a}.client_id is null and ${a}.campaign_id is null${scope.clientId ? sql` or ${a}.client_id = ${scope.clientId}` : sql``}${scope.campaignId ? sql` or ${a}.campaign_id = ${scope.campaignId}` : sql``})`;
    };
    const supScope = await this.suppressionCond(ex, 's', scope);
    const out: Array<VaultMatch & { _value?: string }> = [];
    for (let i = 0; i < Math.max(v.emails.length, v.phones.length, v.domains.length, 1); i += 5000) {
      const emails = v.emails.slice(i, i + 5000);
      const phones = v.phones.slice(i, i + 5000);
      const domains = v.domains.slice(i, i + 5000);
      const sup = await rows<{ id: string; kind: string; value: string; match_key: string | null; client_id: string | null; campaign_id: string | null; reason: string | null; source: string | null; jurisdiction: string | null }>(ex, sql`
        select s.id, s.kind, s.value, s.match_key, s.client_id, s.campaign_id, s.reason, s.source, s.jurisdiction from suppressions s
        where s.tenant_id = ${tenantId} and s.status = 'active' and ${supScope} and (
          (s.kind = 'email' and (s.value = any(${arr(emails.map(legacyEmailHash))}) or s.match_key = any(${arr(emails.map((e) => matchKey('email', e)))})))
          or (s.kind = 'phone' and s.match_key = any(${arr(phones.map((p) => matchKey('phone', p)))}))
          or (s.kind = 'domain' and s.value = any(${arr(domains)})))`);
      for (const s of sup) {
        const value = s.kind === 'domain' ? `domain:${s.value}` : s.kind === 'phone' ? byPhoneKey.get(s.match_key ?? '') : (byLegacy.get(s.value) ?? byEmailKey.get(s.match_key ?? ''));
        out.push({ vault: 'suppression', entryId: s.id, kind: s.kind, scope: s.campaign_id ? 'campaign' : s.client_id ? 'client' : 'global', reason: s.reason, source: s.source, jurisdiction: s.jurisdiction, _value: value });
      }
      const dnc = await rows<{ id: string; kind: string; match_key: string; scope: string; reason: string | null; source: string; jurisdiction: string | null }>(ex, sql`
        select d.id, d.kind, d.match_key, d.scope, d.reason, d.source, d.jurisdiction from dnc_entries d
        where d.tenant_id = ${tenantId} and d.status = 'active' and ${scopeCond('d')} and (
          (d.kind = 'email' and d.match_key = any(${arr(emails.map((e) => matchKey('email', e)))})) or (d.kind = 'phone' and d.match_key = any(${arr(phones.map((p) => matchKey('phone', p)))})))`);
      for (const d of dnc) out.push({ vault: 'dnc', entryId: d.id, kind: d.kind, scope: d.scope, reason: d.reason, source: d.source, jurisdiction: d.jurisdiction, _value: d.kind === 'phone' ? byPhoneKey.get(d.match_key) : byEmailKey.get(d.match_key) });
    }
    return out;
  }
}

@Global()
@Module({ providers: [ScreeningService], exports: [ScreeningService] })
export class ComplianceModule {}

