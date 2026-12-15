/** Import, profiling, cleansing/standardisation and DNS validation processors. */
import { Inject, Injectable } from '@nestjs/common';
import { SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { dataDnsCache, dataImports, dataProfiles, dataProjects, dataRecords, Database } from '@leadsmatics/db';
import {
  checkEmail, checkPersonName, checkPhone, completeness, DiceRules, DomainLookup, qualityScore, standardizeCountry,
  standardizeLinkedIn, standardizeRecord, standardizeWebsite, verificationConfidence,
} from '@leadsmatics/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { promises as dnsp } from 'node:dns';
import { uuidv7 } from 'uuidv7';
import { config } from '../../config';
import { DB, rows } from '../../common/db';
import { StorageService } from '../../common/services';
import { Detection, openTable } from './ingest';
import { DataJobService, JobCancelled, JobContext } from './jobs';
import { rulesFor } from './shared';

const FIELD_LABEL = Object.fromEntries(SYSTEM_FIELDS.map((f) => [f.key, f.label]));
const PRE_QC_STATES = ['IMPORTED', 'PROFILED', 'CLEANSING', 'VALIDATING', 'ENRICHMENT_PENDING', 'ENRICHING', 'SCREENING', 'NEEDS_QC', 'BLOCKED', 'FAILED'];

@Injectable()
export class CoreProcessors {
  constructor(
    @Inject(DB) private db: Database,
    private storage: StorageService,
    private jobs: DataJobService,
  ) {
    jobs.register('import', (ctx) => this.importRows(ctx));
    jobs.register('profile', (ctx) => this.profile(ctx));
    jobs.register('cleanse', (ctx) => this.cleanse(ctx));
    jobs.register('score', (ctx) => this.cleanse(ctx));
    jobs.register('validate', (ctx) => this.validate(ctx));
  }

  /* ---------------- Import: stream rows into data_records ---------------- */

  async importRows(ctx: JobContext) {
    const imp = (await this.db.select().from(dataImports).where(eq(dataImports.id, ctx.job.importId!)))[0];
    if (!imp) throw new Error('Import not found');
    if (imp.status === 'cancelled') throw new JobCancelled();
    await this.db.update(dataImports).set({ status: 'parsing', error: null }).where(eq(dataImports.id, imp.id));
    const det: Detection = { format: imp.format as Detection['format'], encoding: imp.encoding, delimiter: imp.delimiter, sheetNames: imp.sheetNames as string[] };
    const reader = await openTable(() => this.storage.getStream(imp.fileKey), det, imp.sheetName);
    const mapping = imp.mapping as Record<string, string>;
    const custom = imp.customFields as Record<string, string>;
    const resumeFrom = Number(ctx.job.checkpoint ?? 0);
    const rowErrors: Array<{ row: number; message: string }> = resumeFrom ? ((imp.rowErrors as Array<{ row: number; message: string }>) ?? []) : [];
    let count = resumeFrom ? imp.parsedRows : 0;
    let errorRows = resumeFrom ? imp.errorRows : 0;
    let batch: Array<typeof dataRecords.$inferInsert> = [];
    let lastRow = resumeFrom;
    const flush = async () => {
      if (!batch.length) return;
      await this.db.insert(dataRecords).values(batch).onConflictDoNothing({ target: [dataRecords.importId, dataRecords.rowNo] });
      batch = [];
      await this.db.update(dataImports).set({ parsedRows: count, errorRows, rowErrors: rowErrors.slice(0, 500) }).where(eq(dataImports.id, imp.id));
      await ctx.progress(count, undefined, String(lastRow), errorRows);
      if (await ctx.cancelled()) throw new JobCancelled();
    };
    for await (const row of reader.rows) {
      if (row.rowNo <= resumeFrom) continue;
      if (count >= config.dice.maxRowsPerImport) {
        await ctx.event(`row limit ${config.dice.maxRowsPerImport} reached; remaining rows were not imported`, undefined, 'warn');
        break;
      }
      const source: Record<string, string> = {};
      for (const [h, f] of Object.entries(mapping)) {
        const v = row.cells[h];
        if (v && v.trim() && !source[f]) source[f] = v.slice(0, 2000);
      }
      const extra: Record<string, string> = {};
      for (const [h, f] of Object.entries(custom ?? {})) if (row.cells[h]?.trim()) extra[f] = row.cells[h].slice(0, 2000);
      const identity = source.business_email || source.direct_phone || source.mobile_phone || source.linkedin_url || ((source.last_name || source.full_name) && source.company_name); // values here are non-blank
      if (row.problem || !identity) {
        errorRows++;
        if (rowErrors.length < 500) rowErrors.push({ row: row.rowNo, message: row.problem ?? 'no identifying field (email, phone, LinkedIn, or name with company)' });
      }
      batch.push({ id: uuidv7(), tenantId: imp.tenantId, projectId: imp.projectId, importId: imp.id, rowNo: row.rowNo, raw: row.cells, source, extra, state: 'IMPORTED' });
      count++;
      lastRow = row.rowNo;
      if (batch.length >= config.dice.batchSize) await flush();
    }
    await flush();
    await this.db.update(dataImports).set({ status: 'parsed', totalRows: count, parsedRows: count, errorRows, rowErrors: rowErrors.slice(0, 500), parsedAt: new Date() }).where(eq(dataImports.id, imp.id));
    await ctx.progress(count, count, String(lastRow), errorRows);
    return { rows: count, rowsWithProblems: errorRows, headerRow: reader.hasHeaderRow };
  }

  /* ---------------- Profiling ---------------- */

  async profile(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const importId = ctx.job.importId;
    const scope = importId ? sql`import_id = ${importId}` : sql`project_id = ${projectId}`;
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select count(*)::int n from data_records where ${scope}`);
    await ctx.progress(0, n);
    const present = await rows<{ k: string }>(this.db, sql`select distinct jsonb_object_keys(source) k from data_records where ${scope}`);
    const keys = present.map((p) => p.k).sort((a, b) => SYSTEM_FIELDS.findIndex((f) => f.key === a) - SYSTEM_FIELDS.findIndex((f) => f.key === b));
    const fields: Array<{ field: string; filled: number; duplicateRows: number; duplicateValues: number } & Record<string, unknown>> = [];
    for (const k of keys) {
      const [s] = await rows<{ filled: number; distinct: number; dup_values: number; dup_rows: number }>(
        this.db,
        sql`with v as (select lower(trim(source->>${k})) v from data_records where ${scope} and coalesce(trim(source->>${k}), '') <> ''),
            g as (select v, count(*) c from v group by v)
            select (select count(*) from v)::int filled, (select count(*) from g)::int "distinct",
                   (select count(*) from g where c > 1)::int dup_values, coalesce((select sum(c) from g where c > 1), 0)::int dup_rows`,
      );
      const top = ['country', 'industry', 'job_title', 'seniority', 'department', 'employee_size', 'revenue_range', 'state', 'city', 'job_function'].includes(k)
        ? await rows<{ value: string; count: number }>(this.db, sql`select source->>${k} "value", count(*)::int "count" from data_records where ${scope} and coalesce(source->>${k}, '') <> '' group by 1 order by 2 desc limit 10`)
        : [];
      fields.push({
        field: k, label: FIELD_LABEL[k] ?? k, filled: s.filled, missing: n - s.filled, completeness: n ? round(s.filled / n) : 0,
        distinct: s.distinct, uniqueness: s.filled ? round(s.distinct / s.filled) : 0, duplicateValues: s.dup_values, duplicateRows: s.dup_rows, top,
      });
    }
    // Row-level pattern checks in batches (counts only).
    const c = { emptyRecords: 0, invalidEmail: 0, freeEmail: 0, disposableEmail: 0, roleEmail: 0, invalidPhone: 0, unknownPhone: 0, unrecognisedCountry: 0, invalidUrl: 0, suspiciousName: 0 };
    const countryForms = new Map<string, Set<string>>();
    const sensitive = new Map<string, { reason: string; count: number }>();
    let last = '00000000-0000-0000-0000-000000000000';
    let done = 0;
    while (true) {
      const batch = await rows<{ id: string; source: Record<string, string>; raw: Record<string, string> }>(this.db, sql`select id, source, raw from data_records where ${scope} and id > ${last} order by id limit ${config.dice.batchSize}`);
      if (!batch.length) break;
      for (const r of batch) {
        const s = r.source ?? {};
        if (!Object.values(s).some((v) => String(v ?? '').trim())) c.emptyRecords++;
        if (s.business_email) {
          const e = checkEmail(s.business_email);
          if (!e.syntaxValid) c.invalidEmail++;
          else {
            if (e.freeProvider) c.freeEmail++;
            if (e.disposable) c.disposableEmail++;
            if (e.roleBased) c.roleEmail++;
          }
        }
        const country = standardizeCountry(s.country);
        if (s.country && !country.recognized) c.unrecognisedCountry++;
        if (country.iso2 && s.country) {
          const set = countryForms.get(country.iso2) ?? new Set<string>();
          if (set.size < 20) set.add(s.country.trim());
          countryForms.set(country.iso2, set);
        }
        for (const f of ['direct_phone', 'mobile_phone', 'company_phone', 'alternate_phone']) {
          if (!s[f]) continue;
          const p = checkPhone(s[f], country.iso2);
          if (p.status === 'INVALID') c.invalidPhone++;
          if (p.status === 'UNKNOWN') c.unknownPhone++;
        }
        if (s.company_website && !standardizeWebsite(s.company_website)) c.invalidUrl++;
        for (const f of ['linkedin_url', 'company_linkedin_url']) if (s[f] && !standardizeLinkedIn(s[f]).url) c.invalidUrl++;
        if ((s.first_name || s.last_name) && checkPersonName(s.first_name ?? null, s.last_name ?? null).suspicious.length) c.suspiciousName++;
        for (const [h, v] of Object.entries(r.raw ?? {})) {
          const reason = sensitiveReason(h, v);
          if (reason) {
            const cur = sensitive.get(h) ?? { reason, count: 0 };
            cur.count++;
            sensitive.set(h, cur);
          }
        }
      }
      done += batch.length;
      last = batch[batch.length - 1].id;
      await ctx.progress(done, n);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    const inconsistentCountries = [...countryForms.entries()].filter(([, s]) => s.size > 1).map(([iso2, s]) => ({ iso2, forms: [...s] }));
    const byField = (k: string) => fields.find((f) => f.field === k);
    const profile = {
      rowCount: n,
      ...c,
      missing: Object.fromEntries(['first_name', 'last_name', 'business_email', 'direct_phone', 'mobile_phone', 'company_name', 'job_title', 'country'].map((k) => [k, n - (byField(k)?.filled ?? 0)])),
      duplicateEmails: byField('business_email')?.duplicateRows ?? 0,
      duplicatePhones: (byField('direct_phone')?.duplicateRows ?? 0) + (byField('mobile_phone')?.duplicateRows ?? 0),
      duplicateCompanies: byField('company_name')?.duplicateValues ?? 0,
      inconsistentCountries,
      sensitiveColumns: [...sensitive.entries()].map(([header, v]) => ({ header, reason: v.reason, rows: v.count })),
      fields,
    };
    await this.db.insert(dataProfiles).values({ id: uuidv7(), tenantId: ctx.job.tenantId, projectId, importId: importId ?? null, jobId: ctx.job.id, rowCount: n, profile });
    await this.db.execute(sql`update data_records set state = 'PROFILED', updated_at = now() where ${scope} and state = 'IMPORTED'`);
    return { rows: n, fields: fields.length, sensitiveColumns: profile.sensitiveColumns.length };
  }

  /* ---------------- Cleansing / standardisation / scoring ---------------- */

  /**
   * Standardises and scores records. `std` = standardise(source); `current` = standardise(source with approved
   * overrides applied). Raw and source values are never touched (a database trigger enforces this too).
   */
  async cleanse(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules = await rulesFor(this.db, project.ruleVersionId);
    const opts = ctx.job.options as { recordIds?: string[]; includeReviewed?: boolean };
    const states = opts.includeReviewed ? [...PRE_QC_STATES, 'APPROVED', 'REJECTED', 'EXPORT_READY'] : PRE_QC_STATES;
    const filter = sql`project_id = ${projectId} and state in (${sql.join(states.map((s) => sql`${s}`), sql`, `)})${opts.recordIds?.length ? sql` and id in (${sql.join(opts.recordIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}`;
    const [{ n }] = await rows<{ n: number }>(this.db, sql`select (${ctx.job.checkpoint ? ctx.job.processed ?? 0 : 0} + count(*))::int n from data_records where ${filter} and id > ${ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000'}::uuid`);
    let last = ctx.job.checkpoint ?? '00000000-0000-0000-0000-000000000000';
    // On retry, progress continues from what the earlier attempt already processed.
    let done = ctx.job.checkpoint ? (ctx.job.processed ?? 0) : 0;
    let issues = 0;
    await ctx.progress(0, n);
    while (true) {
      const batch = await rows<{ id: string; source: Record<string, string>; overrides: Record<string, { value: string | null }>; state: string }>(
        this.db,
        sql`select id, source, overrides, state from data_records where ${filter} and id > ${last}::uuid order by id limit ${config.dice.batchSize}`,
      );
      if (!batch.length) break;
      issues += await this.cleanseBatch(ctx.job.tenantId, projectId, batch, rules);
      done += batch.length;
      last = batch[batch.length - 1].id;
      await ctx.progress(done, n, last);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    return { records: done, issues };
  }

  async cleanseBatch(tenantId: string, projectId: string, batch: Array<{ id: string; source: Record<string, string>; overrides: Record<string, { value: string | null }>; state: string }>, rules: DiceRules) {
    const domains = [...new Set(batch.map((r) => checkEmail(r.source?.business_email).domain).filter((d): d is string => !!d))];
    const dns = new Map<string, DomainLookup>();
    if (domains.length) {
      const cached = await this.db.select().from(dataDnsCache).where(inArray(dataDnsCache.domain, domains));
      for (const c of cached) dns.set(c.domain, { domainExists: c.domainExists, mx: c.mx, error: c.error });
    }
    const updates: Array<Record<string, unknown>> = [];
    const issueRows: Array<Record<string, unknown>> = [];
    for (const r of batch) {
      const src = r.source ?? {};
      const ovr = r.overrides ?? {};
      const dnsFor = (email: string | undefined) => {
        const d = checkEmail(email).domain;
        return d ? (dns.get(d) ?? null) : null;
      };
      const std = standardizeRecord(src, rules, dnsFor(src.business_email));
      const input: Record<string, unknown> = { ...src };
      for (const [k, o] of Object.entries(ovr)) input[k] = o?.value ?? null;
      const cur = Object.keys(ovr).length ? standardizeRecord(input, rules, dnsFor((input.business_email as string) ?? undefined)) : std;
      // Override values that are not standard fields (e.g. company_domain) are kept as approved.
      for (const [k, o] of Object.entries(ovr)) if (!(k in cur.values) || cur.values[k] === null) cur.values[k] = o?.value ?? null;
      const score = qualityScore(cur.values, cur.emailStatus, cur.phoneStatus, rules.scoring);
      const enrichTargets = ['job_title', 'seniority', 'department', 'company_name', 'company_domain', 'industry', 'employee_size', 'revenue_range', 'country', 'state', 'city'];
      const nextState = ['IMPORTED', 'PROFILED', 'CLEANSING', 'VALIDATING', 'FAILED'].includes(r.state) ? 'ENRICHMENT_PENDING' : r.state;
      const errors = cur.issues.filter((i) => i.severity === 'error').length;
      updates.push({
        id: r.id, std: std.values, current: cur.values, checks: cur.checks, state: nextState,
        email_norm: cur.keys.emailNorm, email_domain: cur.keys.emailDomain, phone_keys: cur.keys.phones, company_domain: cur.keys.companyDomain,
        linkedin_person: cur.keys.linkedinPerson, first_key: cur.keys.firstKey, last_key: cur.keys.lastKey, company_key: cur.keys.companyKey,
        country_iso2: cur.keys.countryIso2, email_status: cur.emailStatus, phone_status: cur.phoneStatus, quality_score: score.total, grade: score.grade,
        score_breakdown: score.breakdown, verification_confidence: verificationConfidence(cur.emailStatus, cur.phoneStatus, !!dnsFor((input.business_email as string) ?? undefined)),
        enrichment_completeness: Math.round(completeness(cur.values, enrichTargets) * 100) / 100, issue_count: cur.issues.length, error_issue_count: errors,
      });
      for (const i of cur.issues) issueRows.push({ tenantId, projectId, recordId: r.id, field: i.field, code: i.code, severity: i.severity, message: i.message.slice(0, 500), suggestion: i.suggestion ?? null });
    }
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`
        update data_records r set std = x.std, current = x.current, checks = x.checks, state = x.state, email_norm = x.email_norm, email_domain = x.email_domain,
          phone_keys = coalesce((select array_agg(e) from jsonb_array_elements_text(x.phone_keys) e), '{}'), company_domain = x.company_domain,
          linkedin_person = x.linkedin_person, first_key = x.first_key, last_key = x.last_key, company_key = x.company_key, country_iso2 = x.country_iso2,
          email_status = x.email_status, phone_status = x.phone_status, quality_score = x.quality_score, grade = x.grade, score_breakdown = x.score_breakdown,
          verification_confidence = x.verification_confidence, enrichment_completeness = x.enrichment_completeness, issue_count = x.issue_count,
          error_issue_count = x.error_issue_count, version = r.version + 1, updated_at = now()
        from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as x(id uuid, std jsonb, current jsonb, checks jsonb, state text, email_norm text, email_domain text,
          phone_keys jsonb, company_domain text, linkedin_person text, first_key text, last_key text, company_key text, country_iso2 text, email_status text,
          phone_status text, quality_score smallint, grade text, score_breakdown jsonb, verification_confidence numeric, enrichment_completeness numeric,
          issue_count int, error_issue_count int)
        where r.id = x.id`);
      await tx.execute(sql`delete from data_issues where record_id in (${sql.join(batch.map((b) => sql`${b.id}::uuid`), sql`, `)}) and status = 'open'`);
      if (issueRows.length) {
        await tx.execute(sql`insert into data_issues (tenant_id, project_id, record_id, field, code, severity, message, suggestion)
          select x."tenantId", x."projectId", x."recordId", x.field, x.code, x.severity, x.message, x.suggestion
          from jsonb_to_recordset(${JSON.stringify(issueRows)}::jsonb) as x("tenantId" uuid, "projectId" uuid, "recordId" uuid, field text, code text, severity text, message text, suggestion text)`);
      }
    });
    return issueRows.length;
  }

  /* ---------------- DNS / MX validation ---------------- */

  /** Looks up each distinct email domain once (cached), then re-runs cleansing so statuses and scores use the results. */
  async validate(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const domains = await rows<{ d: string }>(
      this.db,
      sql`select distinct r.email_domain d from data_records r left join data_dns_cache c on c.domain = r.email_domain
          where r.project_id = ${projectId} and r.email_domain is not null
            and (c.domain is null or c.checked_at < now() - make_interval(days => ${config.dice.dnsCacheDays}) or (c.domain_exists is null and c.checked_at < now() - interval '1 hour') or (c.domain_exists = false and c.checked_at < now() - interval '1 day'))`,
    );
    const list = domains.map((d) => d.d);
    await ctx.progress(0, list.length);
    const resolver = new dnsp.Resolver({ timeout: config.dice.dnsTimeoutMs, tries: 1 });
    // Resolver health probe: if well-known domains do not resolve, DNS is broken here and "not found" answers
    // cannot be trusted. Nothing is cached and no domain is marked missing; statuses stay UNKNOWN.
    const probes = await Promise.all(config.dice.dnsCanaryDomains.map((d) => lookupDomain(resolver, d)));
    if (list.length && !probes.some((p) => p.domainExists === true)) {
      await ctx.event(`DNS resolver unavailable (canaries ${config.dice.dnsCanaryDomains.join(', ')} did not resolve); domain checks skipped and statuses stay UNKNOWN_DELIVERABILITY`, { probes }, 'warn');
      const re = await this.cleanse({ ...ctx, job: { ...ctx.job, checkpoint: null } });
      return { domainsChecked: 0, dnsUnavailable: true, ...re };
    }
    let done = 0;
    let unreachable = 0;
    for (let i = 0; i < list.length; i += config.dice.dnsConcurrency) {
      const chunk = list.slice(i, i + config.dice.dnsConcurrency);
      const results = await Promise.all(chunk.map((d) => lookupDomain(resolver, d)));
      for (const [j, r] of results.entries()) {
        if (r.domainExists === null) unreachable++;
        await this.db.insert(dataDnsCache).values({ domain: chunk[j], domainExists: r.domainExists, mx: r.mx, error: r.error ?? null, checkedAt: new Date() })
          .onConflictDoUpdate({ target: dataDnsCache.domain, set: { domainExists: r.domainExists, mx: r.mx, error: r.error ?? null, checkedAt: new Date() } });
      }
      done += chunk.length;
      await ctx.progress(done, list.length);
      if (await ctx.cancelled()) throw new JobCancelled();
    }
    if (list.length && unreachable === list.length) await ctx.event('No DNS lookup succeeded: statuses stay UNKNOWN_DELIVERABILITY (check the server can reach a DNS resolver)', { domains: list.length }, 'warn');
    const re = await this.cleanse({ ...ctx, job: { ...ctx.job, checkpoint: null } });
    return { domainsChecked: list.length, lookupsFailed: unreachable, ...re };
  }
}

export async function lookupDomain(resolver: dnsp.Resolver, domain: string): Promise<DomainLookup> {
  try {
    const mx = await resolver.resolveMx(domain);
    return { domainExists: true, mx: mx.some((m) => m.exchange && m.exchange !== '.') };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND') return { domainExists: false, mx: false, error: 'NXDOMAIN' };
    if (code === 'ENODATA') {
      // Domain exists but has no MX; per RFC 5321 an A record can still receive mail, so this is "risky", not invalid.
      try {
        await resolver.resolve4(domain);
        return { domainExists: true, mx: false, error: 'no MX (A record only)' };
      } catch {
        return { domainExists: true, mx: false, error: 'no MX record' };
      }
    }
    return { domainExists: null, mx: null, error: `lookup failed: ${code ?? (e as Error).message}` };
  }
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

/** Flags columns that look like they hold data that should not be in a B2B contact file. */
function sensitiveReason(header: string, v: unknown): string | null {
  const h = header.toLowerCase();
  const phoneColumn = /phone|mobile|tel|fax|cell|dial/.test(h);
  if (/\b(ssn|social security|aadhaar|aadhar|pan number|passport|national id|nin|tax id)\b/.test(h)) return 'government identifier column';
  if (/\b(dob|date of birth|birth ?date|birthday)\b/.test(h)) return 'date of birth column';
  if (/\b(salary|bank|iban|account number|card number|credit card|password|pwd)\b/.test(h)) return 'financial or credential column';
  if (/\b(religion|caste|ethnicity|race|health|medical|disability|sexual)\b/.test(h)) return 'special-category data column';
  const s = typeof v === 'string' ? v : '';
  if (!s) return null;
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(s)) return 'value looks like a US SSN';
  if (/\b\d{4}\s\d{4}\s\d{4}\b/.test(s) && !/[a-z]/i.test(s)) return 'value looks like an Aadhaar number';
  const digits = s.replace(/[\s-]/g, '');
  if (!phoneColumn && /^\d{13,19}$/.test(digits) && luhn(digits)) return 'value looks like a payment card number';
  return null;
}
function luhn(d: string) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    sum += x;
  }
  return sum % 10 === 0;
}

