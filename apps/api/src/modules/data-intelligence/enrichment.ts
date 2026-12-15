/**
 * Enrichment framework: provider interface, built-in providers, candidate collection with provenance and confidence,
 * usage limits, caching, approval and conflict handling. Enrichment never produces emails or phone numbers.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { dataEnrichmentCache, dataEnrichmentProviders, dataEnrichmentResults, dataEnrichmentUsage, dataFieldProvenance, dataProjects, dataRecords, Database } from '@leadsmatics/db';
import { candidateConfidence, classifyCandidate, DiceRules, ENRICHABLE_FIELDS, rankCandidates, validateCandidate } from '@leadsmatics/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { config } from '../../config';
import { DB, Executor, rows } from '../../common/db';
import { AppError } from '../../common/http';
import { audit } from '../../common/services';
import { DedupeService } from './dedupe';
import { DataJobService, JobCancelled, JobContext } from './jobs';
import { decryptSecret, rulesFor } from './shared';

export interface EnrichRecord {
  id: string;
  current: Record<string, string | null>;
  emailNorm: string | null;
  companyDomain: string | null;
}
export interface ProviderCandidate {
  recordId: string;
  field: string;
  value: string;
  confidence: number;
  matchedOn: 'email' | 'domain' | 'name_company' | 'manual' | 'file_key';
  sourceRef: string | null;
  sourceDate: Date | null;
  aiModel?: string | null;
}
export interface ProviderMetadata {
  key: string;
  kind: string;
  name: string;
  version: string;
  available: boolean;
  unavailableReason?: string;
  sendsPersonalData: boolean;
  fields: string[];
}

/** Provider contract. Built-in providers query this database; adapters for licensed services implement the same contract. */
export interface EnrichmentProvider {
  metadata(): ProviderMetadata;
  /** Candidates for the requested fields; `lookups` counts billable lookups, `cacheHits` lookups served from cache. */
  enrich(records: EnrichRecord[], fields: string[]): Promise<{ candidates: ProviderCandidate[]; lookups: number; cacheHits: number }>;
  creditsEstimate(records: number): number;
}

const CONTACT_FIELDS: Record<string, string> = {
  first_name: 'first_name', last_name: 'last_name', job_title: 'job_title', seniority: 'seniority', department: 'department', job_function: 'job_function',
  linkedin_url: 'linkedin_url', city: 'city', state: 'state', postal_code: 'postal_code', country: 'country', company_address: 'company_address', timezone: 'timezone',
};
const ACCOUNT_FIELDS: Record<string, string> = {
  company_name: 'name', industry: 'industry', employee_size: 'employee_size', revenue_range: 'revenue_range', company_linkedin_url: 'linkedin_url', company_phone: 'phone',
};

class InternalContactsProvider implements EnrichmentProvider {
  constructor(private db: Executor, private tenantId: string, private key: string) {}
  metadata(): ProviderMetadata {
    return { key: this.key, kind: 'internal_contacts', name: 'Leadsmatics contacts', version: 'db', available: true, sendsPersonalData: false, fields: Object.keys(CONTACT_FIELDS) };
  }
  creditsEstimate() {
    return 0;
  }
  async enrich(records: EnrichRecord[], fields: string[]) {
    const want = fields.filter((f) => CONTACT_FIELDS[f]);
    const emails = [...new Set(records.map((r) => r.emailNorm).filter((e): e is string => !!e))];
    if (!want.length || !emails.length) return { candidates: [], lookups: 0, cacheHits: 0 };
    const found = await rows<Record<string, string | null> & { id: string; email: string; updated_at: Date }>(this.db, sql`select * from contacts where tenant_id = ${this.tenantId} and email = any(array[${sql.join(emails.map((e) => sql`${e}`), sql`, `)}]::text[])`);
    const byEmail = new Map(found.map((c) => [c.email, c]));
    const candidates: ProviderCandidate[] = [];
    for (const r of records) {
      const c = r.emailNorm ? byEmail.get(r.emailNorm) : undefined;
      if (!c) continue;
      for (const f of want) {
        const v = c[CONTACT_FIELDS[f]];
        if (v) candidates.push({ recordId: r.id, field: f, value: String(v), confidence: 0.95, matchedOn: 'email', sourceRef: `contact:${c.id}`, sourceDate: c.updated_at ? new Date(c.updated_at) : null });
      }
    }
    return { candidates, lookups: emails.length, cacheHits: 0 };
  }
}

class InternalAccountsProvider implements EnrichmentProvider {
  constructor(private db: Executor, private tenantId: string, private key: string) {}
  metadata(): ProviderMetadata {
    return { key: this.key, kind: 'internal_accounts', name: 'Leadsmatics accounts', version: 'db', available: true, sendsPersonalData: false, fields: Object.keys(ACCOUNT_FIELDS) };
  }
  creditsEstimate() {
    return 0;
  }
  async enrich(records: EnrichRecord[], fields: string[]) {
    const want = fields.filter((f) => ACCOUNT_FIELDS[f]);
    const domains = [...new Set(records.map((r) => r.companyDomain).filter((d): d is string => !!d))];
    if (!want.length || !domains.length) return { candidates: [], lookups: 0, cacheHits: 0 };
    const found = await rows<Record<string, string | null> & { id: string; domain: string; created_at: Date }>(this.db, sql`select * from accounts where tenant_id = ${this.tenantId} and domain = any(array[${sql.join(domains.map((d) => sql`${d}`), sql`, `)}]::text[])`);
    const byDomain = new Map(found.map((a) => [a.domain, a]));
    const candidates: ProviderCandidate[] = [];
    for (const r of records) {
      const a = r.companyDomain ? byDomain.get(r.companyDomain) : undefined;
      if (!a) continue;
      for (const f of want) {
        const v = a[ACCOUNT_FIELDS[f]];
        if (v && !(f === 'company_name' && v === a.domain)) candidates.push({ recordId: r.id, field: f, value: String(v), confidence: 0.9, matchedOn: 'domain', sourceRef: `account:${a.id}`, sourceDate: a.created_at ? new Date(a.created_at) : null });
      }
    }
    return { candidates, lookups: domains.length, cacheHits: 0 };
  }
}

/** Customer-supplied enrichment file loaded into the cache: lookups by email and by domain. */
class CustomerFileProvider implements EnrichmentProvider {
  constructor(private db: Executor, private tenantId: string, private key: string, private baseConfidence: number) {}
  metadata(): ProviderMetadata {
    return { key: this.key, kind: 'customer_file', name: 'Customer enrichment file', version: 'file', available: true, sendsPersonalData: false, fields: [...ENRICHABLE_FIELDS] };
  }
  creditsEstimate() {
    return 0;
  }
  async enrich(records: EnrichRecord[], fields: string[]) {
    const emails = [...new Set(records.map((r) => r.emailNorm).filter((e): e is string => !!e))];
    const domains = [...new Set(records.map((r) => r.companyDomain).filter((d): d is string => !!d))];
    const keys = [...emails.map((e) => ['email', e]), ...domains.map((d) => ['domain', d])];
    if (!keys.length) return { candidates: [], lookups: 0, cacheHits: 0 };
    const found = await rows<{ lookup_type: string; lookup_key: string; payload: Record<string, string>; fetched_at: Date }>(this.db, sql`
      select lookup_type, lookup_key, payload, fetched_at from data_enrichment_cache where tenant_id = ${this.tenantId} and provider_key = ${this.key}
        and ((lookup_type = 'email' and lookup_key = any(array[${sql.join((emails.length ? emails : ['']).map((e) => sql`${e}`), sql`, `)}]::text[]))
          or (lookup_type = 'domain' and lookup_key = any(array[${sql.join((domains.length ? domains : ['']).map((d) => sql`${d}`), sql`, `)}]::text[])))`);
    const map = new Map(found.map((f) => [`${f.lookup_type}:${f.lookup_key}`, f]));
    const candidates: ProviderCandidate[] = [];
    for (const r of records) {
      for (const [type, k] of [['email', r.emailNorm], ['domain', r.companyDomain]] as const) {
        const hit = k ? map.get(`${type}:${k}`) : undefined;
        if (!hit) continue;
        for (const f of fields) {
          const v = hit.payload[f];
          if (v) candidates.push({ recordId: r.id, field: f, value: String(v), confidence: type === 'email' ? this.baseConfidence : this.baseConfidence * 0.95, matchedOn: 'file_key', sourceRef: `file:${type}:${k}`, sourceDate: hit.payload.__source_date ? new Date(hit.payload.__source_date) : new Date(hit.fetched_at) });
        }
      }
    }
    return { candidates, lookups: 0, cacheHits: found.length };
  }
}

/** Optional local model (Ollama) that classifies job titles into seniority, department and function. Suggestions only. */
class OllamaTitleProvider implements EnrichmentProvider {
  constructor(private db: Executor, private tenantId: string, private key: string) {}
  metadata(): ProviderMetadata {
    return {
      key: this.key, kind: 'ai_ollama', name: `Local AI (${config.dice.ollamaModel})`, version: config.dice.ollamaModel, available: !!config.dice.ollamaUrl,
      unavailableReason: config.dice.ollamaUrl ? undefined : 'OLLAMA_URL is not configured', sendsPersonalData: false, fields: ['seniority', 'department', 'job_function'],
    };
  }
  creditsEstimate() {
    return 0;
  }
  async enrich(records: EnrichRecord[], fields: string[]) {
    if (!config.dice.ollamaUrl) throw new ProviderUnavailable('OLLAMA_URL is not configured');
    const want = fields.filter((f) => ['seniority', 'department', 'job_function'].includes(f));
    const titles = [...new Set(records.map((r) => r.current.job_title).filter((t): t is string => !!t))];
    const candidates: ProviderCandidate[] = [];
    let lookups = 0;
    let cacheHits = 0;
    const results = new Map<string, Record<string, string>>();
    for (const t of titles) {
      const key = t.toLowerCase();
      const cached = (await (this.db as Database).select().from(dataEnrichmentCache).where(and(eq(dataEnrichmentCache.tenantId, this.tenantId), eq(dataEnrichmentCache.providerKey, this.key), eq(dataEnrichmentCache.lookupType, 'title'), eq(dataEnrichmentCache.lookupKey, key))))[0];
      if (cached) {
        cacheHits++;
        results.set(key, cached.payload as Record<string, string>);
        continue;
      }
      lookups++;
      const prompt = `Classify the B2B job title "${t.replace(/"/g, "'")}". Answer only JSON with keys seniority (one of: C-Level, VP, Director, Head, Manager, Senior Individual Contributor, Individual Contributor, Entry, Owner / Partner), department, job_function. Do not add other keys.`;
      const r = await fetch(`${config.dice.ollamaUrl.replace(/\/$/, '')}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: config.dice.ollamaModel, prompt, stream: false, format: 'json', options: { temperature: 0 } }), signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new ProviderUnavailable(`Ollama returned ${r.status}`);
      const body = (await r.json()) as { response?: string };
      let parsed: Record<string, string> = {};
      try {
        parsed = JSON.parse(body.response ?? '{}');
      } catch {
        parsed = {};
      }
      results.set(key, parsed);
      await (this.db as Database).insert(dataEnrichmentCache).values({ tenantId: this.tenantId, providerKey: this.key, lookupType: 'title', lookupKey: key, payload: parsed }).onConflictDoNothing();
    }
    for (const r of records) {
      const p = r.current.job_title ? results.get(r.current.job_title.toLowerCase()) : undefined;
      if (!p) continue;
      for (const f of want) if (typeof p[f] === 'string' && p[f]) candidates.push({ recordId: r.id, field: f, value: p[f], confidence: 0.6, matchedOn: 'name_company', sourceRef: `ai:${config.dice.ollamaModel}`, sourceDate: new Date(), aiModel: config.dice.ollamaModel });
    }
    return { candidates, lookups, cacheHits };
  }
}

/** Adapter slot for licensed services. No adapter ships enabled: there are no credentials to integrate-test with. */
class UnavailableProvider implements EnrichmentProvider {
  constructor(private key: string, private kind: string, private reason: string) {}
  metadata(): ProviderMetadata {
    return { key: this.key, kind: this.kind, name: this.key, version: '-', available: false, unavailableReason: this.reason, sendsPersonalData: true, fields: [] };
  }
  creditsEstimate() {
    return 0;
  }
  async enrich(): Promise<never> {
    throw new ProviderUnavailable(this.reason);
  }
}

export class ProviderUnavailable extends Error {}

export interface ProviderRow {
  key: string; kind: string; name: string; priority: number; id: string | null; enabled: boolean; dailyLimit: number | null; perProjectLimit: number | null;
  sendsPersonalData: boolean; dataProcessingNote: string | null; config: Record<string, unknown>; credentialSet: boolean; builtIn: boolean;
}

@Injectable()
export class EnrichmentService {
  private log = new Logger('Enrichment');
  constructor(
    @Inject(DB) private db: Database,
    jobs: DataJobService,
    private dedupe: DedupeService,
  ) {
    jobs.register('enrich', (ctx) => this.run(ctx));
  }

  /** Built-in providers exist for every tenant; configured rows can disable them or add file/AI/adapter providers. */
  async providers(tenantId: string) {
    const rowsCfg = await this.db.select().from(dataEnrichmentProviders).where(eq(dataEnrichmentProviders.tenantId, tenantId));
    const byKey = new Map(rowsCfg.map((r) => [r.key, r]));
    const builtIns = [
      { key: 'internal_contacts', kind: 'internal_contacts', name: 'Leadsmatics contacts', priority: 20 },
      { key: 'internal_accounts', kind: 'internal_accounts', name: 'Leadsmatics accounts', priority: 30 },
    ];
    const list: ProviderRow[] = builtIns.map((b) => {
      const r = byKey.get(b.key);
      return { ...b, id: r?.id ?? null, enabled: r ? r.enabled : true, dailyLimit: r?.dailyLimit ?? null, perProjectLimit: r?.perProjectLimit ?? null, sendsPersonalData: false, dataProcessingNote: r?.dataProcessingNote ?? 'Reads this tenant\'s own contacts/accounts; no data leaves Leadsmatics.', config: (r?.config ?? {}) as Record<string, unknown>, credentialSet: false, builtIn: true };
    });
    for (const r of rowsCfg) if (!builtIns.some((b) => b.key === r.key)) list.push({ key: r.key, kind: r.kind, name: r.name, priority: r.priority, id: r.id, enabled: r.enabled, dailyLimit: r.dailyLimit, perProjectLimit: r.perProjectLimit, sendsPersonalData: r.sendsPersonalData, dataProcessingNote: r.dataProcessingNote, config: (r.config ?? {}) as Record<string, unknown>, credentialSet: !!r.credentialEnc, builtIn: false });
    return list.map((p) => ({ ...p, metadata: this.instantiate(tenantId, p as never).metadata() }));
  }

  private instantiate(tenantId: string, p: { key: string; kind: string; config?: unknown; credentialEnc?: string | null }): EnrichmentProvider {
    switch (p.kind) {
      case 'internal_contacts':
        return new InternalContactsProvider(this.db, tenantId, p.key);
      case 'internal_accounts':
        return new InternalAccountsProvider(this.db, tenantId, p.key);
      case 'customer_file':
        return new CustomerFileProvider(this.db, tenantId, p.key, Number((p.config as { confidence?: number })?.confidence ?? 0.85));
      case 'ai_ollama':
        return new OllamaTitleProvider(this.db, tenantId, p.key);
      case 'http_adapter':
        return new UnavailableProvider(p.key, p.kind, 'No licensed adapter is installed for this provider. Add an adapter implementation and credentials, then integration-test it before enabling.');
      default:
        return new UnavailableProvider(p.key, p.kind, `Unknown provider kind ${p.kind}`);
    }
  }

  async run(ctx: JobContext) {
    const opts = ctx.job.options as { providers: string[]; fields: string[]; onlyMissing: boolean; recordIds?: string[] };
    const projectId = ctx.job.projectId!;
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules = await rulesFor(this.db, project.ruleVersionId);
    const all = await this.providers(ctx.job.tenantId);
    const chosen = opts.providers.map((k) => all.find((p) => p.key === k)).filter((p): p is (typeof all)[number] => !!p);
    const unknown = opts.providers.filter((k) => !all.some((p) => p.key === k));
    if (unknown.length) await ctx.event(`unknown providers ignored: ${unknown.join(', ')}`, undefined, 'warn');
    const fields = opts.fields.filter((f) => (ENRICHABLE_FIELDS as readonly string[]).includes(f));
    const states = ['ENRICHMENT_PENDING', 'NEEDS_QC', 'PROFILED', 'IMPORTED', 'ENRICHING'];
    const filter = sql`project_id = ${projectId} and state in (${sql.join(states.map((s) => sql`${s}`), sql`, `)})${opts.recordIds?.length ? sql` and id in (${sql.join(opts.recordIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}`;
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select (${ctx.job.checkpoint ? ctx.job.processed ?? 0 : 0} + count(*))::int n from data_records where ${filter} and id > ${ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000'}::uuid`);
    await ctx.progress(0, n);
    const today = new Date().toISOString().slice(0, 10);
    const stats = { candidates: 0, autoApproved: 0, providersUnavailable: [] as string[], limited: [] as string[] };
    let last = ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000';
    // On retry, progress continues from what the earlier attempt already processed.
    let done = ctx.job.checkpoint ? (ctx.job.processed ?? 0) : 0;
    const touched = new Set<string>();
    while (true) {
      const batch = await rows<{ id: string; current: Record<string, string | null>; email_norm: string | null; company_domain: string | null }>(this.db, sql`select id, current, email_norm, company_domain from data_records where ${filter} and id > ${last}::uuid order by id limit ${config.dice.batchSize}`);
      if (!batch.length) break;
      const recs: EnrichRecord[] = batch.map((b) => ({ id: b.id, current: b.current ?? {}, emailNorm: b.email_norm, companyDomain: b.company_domain }));
      const needFor = (r: EnrichRecord) => fields.filter((f) => !opts.onlyMissing || !r.current[f]);
      const pending = recs.filter((r) => needFor(r).length);
      await this.db.update(dataRecords).set({ enrichmentStatus: 'IN_PROGRESS' }).where(inArray(dataRecords.id, pending.map((p) => p.id).length ? pending.map((p) => p.id) : ['00000000-0000-0000-0000-000000000000']));
      const cands: ProviderCandidate[] = [];
      const fromProvider = new Map<ProviderCandidate, string>();
      for (const p of chosen) {
        if (!p.enabled) {
          if (!stats.providersUnavailable.includes(p.key)) {
            stats.providersUnavailable.push(p.key);
            await ctx.event(`${p.key}: provider is disabled; skipped (no data sent, no results produced)`, undefined, 'warn');
          }
          continue;
        }
        if (stats.limited.includes(p.key) || stats.providersUnavailable.includes(p.key)) continue;
        const usage = await rows<{ day: number; project: number }>(this.db, sql`select coalesce(sum(lookups) filter (where day = ${today}), 0)::int "day", coalesce(sum(lookups) filter (where project_id = ${projectId}), 0)::int project from data_enrichment_usage where tenant_id = ${ctx.job.tenantId} and provider_key = ${p.key}`);
        if ((p.dailyLimit !== null && usage[0].day >= p.dailyLimit) || (p.perProjectLimit !== null && usage[0].project >= p.perProjectLimit)) {
          stats.limited.push(p.key);
          await ctx.event(`${p.key}: usage limit reached; remaining records were not enriched by this provider`, { usage: usage[0] }, 'warn');
          continue;
        }
        const inst = this.instantiate(ctx.job.tenantId, { key: p.key, kind: p.kind, config: p.config });
        try {
          const res = await inst.enrich(pending, fields);
          for (const c of res.candidates) {
            cands.push(c);
            fromProvider.set(c, p.key);
          }
          await this.db.insert(dataEnrichmentUsage).values({ tenantId: ctx.job.tenantId, providerKey: p.key, projectId, day: today, lookups: res.lookups, cacheHits: res.cacheHits, credits: String(inst.creditsEstimate(res.lookups)) })
            .onConflictDoUpdate({ target: [dataEnrichmentUsage.tenantId, dataEnrichmentUsage.providerKey, dataEnrichmentUsage.projectId, dataEnrichmentUsage.day], set: { lookups: sql`${dataEnrichmentUsage.lookups} + ${res.lookups}`, cacheHits: sql`${dataEnrichmentUsage.cacheHits} + ${res.cacheHits}` } });
        } catch (e) {
          if (e instanceof ProviderUnavailable) {
            stats.providersUnavailable.push(p.key);
            await ctx.event(`${p.key} unavailable: ${e.message}`, undefined, 'warn');
          } else throw e;
        }
      }
      const autoApply: Array<{ resultId: string; recordId: string; field: string; value: string; provider: string; confidence: number }> = [];
      const inserts: Array<typeof dataEnrichmentResults.$inferInsert> = [];
      const byRecordField = new Map<string, ProviderCandidate[]>();
      for (const c of cands) {
        const k = `${c.recordId}|${c.field}`;
        byRecordField.set(k, [...(byRecordField.get(k) ?? []), c]);
      }
      for (const [k, list] of byRecordField) {
        const [recordId, field] = k.split('|');
        const rec = recs.find((r) => r.id === recordId)!;
        const existing = rec.current[field] ?? null;
        const ranked = rankCandidates(list.map((c) => ({ field, value: c.value, provider: fromProvider.get(c)!, confidence: c.confidence, retrievedAt: new Date(), sourceRef: c.sourceRef })), rules.enrichment.sourcePriority);
        for (const rc of ranked) {
          const c = list.find((x) => x.value === rc.value && fromProvider.get(x) === rc.provider)!;
          const valid = validateCandidate(field, c.value);
          if (!valid.ok || !valid.value) continue;
          const proposal = classifyCandidate(existing, valid.value);
          if (proposal === 'same_as_existing') continue;
          const ageDays = c.sourceDate ? (Date.now() - c.sourceDate.getTime()) / 86_400_000 : 0;
          const confidence = candidateConfidence(c.confidence, { ageDays, conflictsWithExisting: proposal === 'conflict', matchedOn: c.matchedOn });
          const id = uuidv7();
          const auto = !rules.enrichment.requireApproval && proposal === 'fill_empty' && confidence >= rules.enrichment.autoApproveMinConfidence && !c.aiModel && rc === ranked[0];
          inserts.push({
            id, tenantId: ctx.job.tenantId, projectId, recordId, jobId: ctx.job.id, field, previousValue: existing, candidateValue: valid.value, providerKey: rc.provider,
            providerVersion: chosen.find((p) => p.key === rc.provider)?.metadata.version ?? null, sourceRef: c.sourceRef, retrievedAt: new Date(), sourceDate: c.sourceDate,
            confidence: String(confidence), verificationStatus: 'validated', proposal, status: auto ? 'auto_approved' : 'pending', aiGenerated: !!c.aiModel, aiModel: c.aiModel ?? null,
          });
          if (auto) autoApply.push({ resultId: id, recordId, field, value: valid.value, provider: rc.provider, confidence });
        }
      }
      if (inserts.length) {
        const saved = await this.db.insert(dataEnrichmentResults).values(inserts).onConflictDoNothing().returning({ id: dataEnrichmentResults.id });
        stats.candidates += saved.length;
        const savedIds = new Set(saved.map((s) => s.id));
        for (const a of autoApply.filter((x) => savedIds.has(x.resultId))) {
          await this.applyValue(this.db, ctx.job.tenantId, projectId, a.recordId, a.field, a.value, { origin: 'enrichment', ref: a.resultId, provider: a.provider, confidence: a.confidence, actorId: null });
          touched.add(a.recordId);
          stats.autoApproved++;
        }
      }
      // Record-level status.
      for (const r of pending) {
        const want = needFor(r);
        const got = new Set(inserts.filter((i) => i.recordId === r.id).map((i) => i.field));
        const auto = new Set(autoApply.filter((a) => a.recordId === r.id).map((a) => a.field));
        const anyPending = [...got].some((f) => !auto.has(f));
        const status = !chosen.some((p) => p.enabled && !stats.providersUnavailable.includes(p.key))
          ? 'PROVIDER_UNAVAILABLE'
          : anyPending ? 'NEEDS_REVIEW' : got.size === 0 ? 'NO_MATCH_FOUND' : want.every((f) => auto.has(f)) ? 'ENRICHED' : 'PARTIALLY_ENRICHED';
        await this.db.update(dataRecords).set({ enrichmentStatus: status, updatedAt: new Date() }).where(eq(dataRecords.id, r.id));
      }
      for (const r of recs.filter((x) => !needFor(x).length)) await this.db.update(dataRecords).set({ enrichmentStatus: 'NOT_REQUIRED' }).where(eq(dataRecords.id, r.id));
      done += batch.length;
      last = batch[batch.length - 1].id;
      await ctx.progress(done, n, last);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    if (touched.size) for (const chunk of chunked([...touched], 1000)) await this.dedupe.recleanse(projectId, chunk);
    return { records: done, ...stats };
  }

  /** Writes an approved value into the record's overrides and the provenance log. */
  async applyValue(ex: Executor, tenantId: string, projectId: string, recordId: string, field: string, value: string | null, p: { origin: 'enrichment' | 'correction'; ref: string; provider: string | null; confidence: number | null; actorId: string | null }) {
    const r = (await (ex as Database).select({ current: dataRecords.current, overrides: dataRecords.overrides, state: dataRecords.state }).from(dataRecords).where(eq(dataRecords.id, recordId)).for('update'))[0];
    if (!r) throw new AppError('NOT_FOUND', 'Record not found', 404);
    if (['EXPORTED', 'PROMOTED', 'MERGED'].includes(r.state)) throw new AppError('RECORD_LOCKED', 'Exported, promoted or merged records cannot change');
    const prev = (r.current as Record<string, unknown>)[field];
    const overrides = { ...(r.overrides as Record<string, unknown>), [field]: { value, origin: p.origin, ref: p.ref, provider: p.provider, confidence: p.confidence } };
    await (ex as Database).update(dataRecords).set({ overrides, updatedAt: new Date() }).where(eq(dataRecords.id, recordId));
    await (ex as Database).insert(dataFieldProvenance).values({ tenantId, projectId, recordId, field, previousValue: prev === null || prev === undefined ? null : String(prev), newValue: value, origin: p.origin, refId: p.ref, provider: p.provider, confidence: p.confidence === null ? null : String(p.confidence), actorId: p.actorId });
  }

  async decide(me: { id: string; tenantId: string }, projectId: string, resultIds: string[], decision: 'approve' | 'reject' | 'unresolved', note?: string) {
    const touched = new Set<string>();
    await this.db.transaction(async (tx) => {
      const list = await tx.select().from(dataEnrichmentResults).where(and(inArray(dataEnrichmentResults.id, resultIds), eq(dataEnrichmentResults.tenantId, me.tenantId), eq(dataEnrichmentResults.projectId, projectId))).for('update');
      if (list.length !== resultIds.length) throw new AppError('NOT_FOUND', 'Some enrichment results were not found in this project', 404);
      const fieldsPerRecord = new Set<string>();
      for (const r of list) {
        if (!['pending', 'unresolved'].includes(r.status)) throw new AppError('ALREADY_DECIDED', `Result for ${r.field} was already ${r.status}`);
        if (decision === 'approve') {
          const k = `${r.recordId}|${r.field}`;
          if (fieldsPerRecord.has(k)) throw new AppError('CONFLICTING_APPROVALS', `Approve only one value for ${r.field} per record`);
          fieldsPerRecord.add(k);
          await this.applyValue(tx, me.tenantId, projectId, r.recordId, r.field, r.candidateValue, { origin: 'enrichment', ref: r.id, provider: r.providerKey, confidence: Number(r.confidence), actorId: me.id });
          await tx.update(dataEnrichmentResults).set({ status: 'superseded', decidedBy: me.id, decidedAt: new Date(), note: 'another value was approved' }).where(and(eq(dataEnrichmentResults.recordId, r.recordId), eq(dataEnrichmentResults.field, r.field), inArray(dataEnrichmentResults.status, ['pending', 'unresolved']), sql`${dataEnrichmentResults.id} <> ${r.id}`));
          touched.add(r.recordId);
        }
        await tx.update(dataEnrichmentResults).set({ status: decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'unresolved', decidedBy: me.id, decidedAt: new Date(), note: note ?? null }).where(eq(dataEnrichmentResults.id, r.id));
      }
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: `data.enrichment.${decision}`, entityType: 'data_project', entityId: projectId, summary: `${list.length} enrichment value(s) ${decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'marked unresolved'}` });
    });
    if (touched.size) await this.dedupe.recleanse(projectId, [...touched]);
    // Records with nothing left to review leave NEEDS_REVIEW.
    if (resultIds.length) {
      await this.db.execute(sql`update data_records r set enrichment_status = case when exists (select 1 from data_enrichment_results e where e.record_id = r.id and e.status in ('approved','auto_approved')) then 'ENRICHED' else 'NO_MATCH_FOUND' end
        where r.id in (select record_id from data_enrichment_results where id in (${sql.join(resultIds.map((i) => sql`${i}::uuid`), sql`, `)}))
          and r.enrichment_status = 'NEEDS_REVIEW' and not exists (select 1 from data_enrichment_results e where e.record_id = r.id and e.status in ('pending','unresolved'))`);
    }
    return { decided: resultIds.length };
  }

  /** Loads a customer-supplied enrichment file (rows keyed by email or domain) into the provider's cache. */
  async loadCustomerFile(tenantId: string, providerKey: string, rowsIn: AsyncIterable<{ cells: Record<string, string> }>, keyColumn: string, keyType: 'email' | 'domain', mapping: Record<string, string>, sourceDate: string | null) {
    let loaded = 0;
    let skipped = 0;
    let batch: Array<typeof dataEnrichmentCache.$inferInsert> = [];
    const flush = async () => {
      if (!batch.length) return;
      await this.db.insert(dataEnrichmentCache).values(batch).onConflictDoUpdate({ target: [dataEnrichmentCache.tenantId, dataEnrichmentCache.providerKey, dataEnrichmentCache.lookupType, dataEnrichmentCache.lookupKey], set: { payload: sql`excluded.payload`, fetchedAt: sql`now()` } });
      batch = [];
    };
    for await (const r of rowsIn) {
      const raw = (r.cells[keyColumn] ?? '').trim().toLowerCase();
      const key = keyType === 'email' ? raw : raw.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
      if (!key) {
        skipped++;
        continue;
      }
      const payload: Record<string, string> = {};
      for (const [h, f] of Object.entries(mapping)) if (r.cells[h] && (ENRICHABLE_FIELDS as readonly string[]).includes(f)) payload[f] = r.cells[h].slice(0, 500);
      if (sourceDate) payload.__source_date = sourceDate;
      if (!Object.keys(payload).filter((k) => k !== '__source_date').length) {
        skipped++;
        continue;
      }
      batch.push({ tenantId, providerKey, lookupType: keyType, lookupKey: key, payload, fetchedAt: new Date() });
      loaded++;
      if (batch.length >= 1000) await flush();
    }
    await flush();
    return { loaded, skipped };
  }

  credentialFor(row: { credentialEnc: string | null }) {
    return row.credentialEnc ? decryptSecret(row.credentialEnc) : null;
  }
}

function* chunked<T>(a: T[], n: number) {
  for (let i = 0; i < a.length; i += n) yield a.slice(i, i + n);
}
