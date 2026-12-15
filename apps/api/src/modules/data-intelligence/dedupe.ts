/** Duplicate detection (exact, fuzzy, composite), resolution, reversible merges. */
import { Inject, Injectable } from '@nestjs/common';
import { dataDuplicateGroups, dataDuplicateMembers, dataFieldProvenance, dataMergeHistory, dataProjects, dataRecords, Database } from '@leadsmatics/db';
import { compareRecords, DiceRules, duplicateBand, MatchInput, MatchResult } from '@leadsmatics/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { DB, Executor, rows } from '../../common/db';
import { AppError } from '../../common/http';
import { audit } from '../../common/services';
import { DataJobService, JobCancelled, JobContext } from './jobs';
import { CoreProcessors } from './processors-core';
import { rulesFor } from './shared';

type Rec = { id: string; email_norm: string | null; phone_keys: string[]; linkedin_person: string | null; first_key: string | null; last_key: string | null; company_key: string | null; company_domain: string | null; job_title: string | null; country_iso2: string | null; quality_score: number | null; row_no: number };

const toInput = (r: Rec): MatchInput => ({
  emailNorm: r.email_norm, phones: r.phone_keys ?? [], linkedinPerson: r.linkedin_person, firstKey: r.first_key, lastKey: r.last_key,
  companyKey: r.company_key, companyDomain: r.company_domain, jobTitle: r.job_title, countryIso2: r.country_iso2,
});

/** Largest block compared pairwise (shared switchboard numbers or huge companies are reported, not exploded). */
const MAX_BLOCK = 200;

@Injectable()
export class DedupeService {
  constructor(
    @Inject(DB) private db: Database,
    jobs: DataJobService,
    private core: CoreProcessors,
  ) {
    jobs.register('deduplicate', (ctx) => this.run(ctx));
  }

  private async load(ids: string[]): Promise<Map<string, Rec>> {
    const out = new Map<string, Rec>();
    for (let i = 0; i < ids.length; i += 2000) {
      const chunk = ids.slice(i, i + 2000);
      const list = await rows<Rec>(this.db, sql`select id, email_norm, phone_keys, linkedin_person, first_key, last_key, company_key, company_domain, current->>'job_title' job_title, country_iso2, quality_score, row_no from data_records where id in (${sql.join(chunk.map((x) => sql`${x}::uuid`), sql`, `)})`);
      for (const r of list) out.set(r.id, r);
    }
    return out;
  }

  async run(ctx: JobContext) {
    const projectId = ctx.job.projectId!;
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules = await rulesFor(this.db, project.ruleVersionId);
    const live = sql`state not in ('MERGED', 'PROMOTED')`;
    await ctx.event('candidate generation started');

    // Union-find over record ids.
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let p = parent.get(x) ?? x;
      if (p !== x) {
        p = find(p);
        parent.set(x, p);
      }
      return p;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    const edges = new Map<string, MatchResult>(); // "a|b" → result
    const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const addEdge = (a: string, b: string, m: MatchResult) => {
      const band = duplicateBand(m, rules.dedupe);
      if (band === 'separate') return;
      const k = edgeKey(a, b);
      const prev = edges.get(k);
      if (!prev || prev.confidence < m.confidence) edges.set(k, m);
      union(a, b);
    };

    // Level 1: exact identity groups (email, person LinkedIn), no pairwise explosion.
    let oversized = 0;
    for (const col of ['email_norm', 'linkedin_person'] as const) {
      const groups = await rows<{ ids: string[] }>(this.db, sql`select array_agg(id order by row_no) ids from data_records where project_id = ${projectId} and ${live} and ${sql.raw(col)} is not null group by ${sql.raw(col)} having count(*) > 1`);
      for (const g of groups) {
        const m: MatchResult = { confidence: col === 'email_norm' ? 1 : 0.99, level: 'exact', matchFields: [col === 'email_norm' ? 'business_email' : 'linkedin_url'], conflictFields: [], exactIdentity: true };
        for (let i = 1; i < g.ids.length; i++) addEdge(g.ids[0], g.ids[i], m);
      }
    }
    await ctx.progress(1, 4);

    // Level 2/3 candidates from indexed blocks, scored with compareRecords.
    const pairs: Array<[string, string]> = [];
    const phoneBlocks = await rows<{ ids: string[] }>(this.db, sql`select array_agg(distinct id) ids from (select id, unnest(phone_keys) p from data_records where project_id = ${projectId} and ${live}) x group by p having count(distinct id) > 1`);
    for (const b of phoneBlocks) {
      if (b.ids.length > MAX_BLOCK) {
        oversized++;
        continue;
      }
      for (let i = 0; i < b.ids.length; i++) for (let j = i + 1; j < b.ids.length; j++) pairs.push([b.ids[i], b.ids[j]]);
    }
    await ctx.progress(2, 4);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', '0.5', true)`);
      const domainPairs = await rows<{ a: string; b: string }>(tx, sql`
        select a.id a, b.id b from data_records a join data_records b on b.project_id = a.project_id and b.company_domain = a.company_domain and a.id < b.id
          and left(a.last_key, 2) = left(b.last_key, 2) and (a.last_key = b.last_key or a.last_key % b.last_key)
        where a.project_id = ${projectId} and a.company_domain is not null and a.last_key is not null and a.state not in ('MERGED','PROMOTED') and b.state not in ('MERGED','PROMOTED')
        limit 500000`);
      for (const p of domainPairs) pairs.push([p.a, p.b]);
      const namePairs = await rows<{ a: string; b: string }>(tx, sql`
        select a.id a, b.id b from data_records a join data_records b on b.project_id = a.project_id and b.last_key = a.last_key and a.id < b.id
          and left(coalesce(a.first_key, ''), 1) = left(coalesce(b.first_key, ''), 1) and a.company_key % b.company_key
        where a.project_id = ${projectId} and a.last_key is not null and a.company_key is not null and a.state not in ('MERGED','PROMOTED') and b.state not in ('MERGED','PROMOTED')
        limit 500000`);
      for (const p of namePairs) pairs.push([p.a, p.b]);
    });
    await ctx.progress(3, 4);
    const uniq = [...new Map(pairs.map((p) => [edgeKey(p[0], p[1]), p])).values()];
    const recs = await this.load([...new Set(uniq.flat())]);
    let scored = 0;
    for (const [a, b] of uniq) {
      const ra = recs.get(a);
      const rb = recs.get(b);
      if (!ra || !rb) continue;
      addEdge(a, b, compareRecords(toInput(ra), toInput(rb)));
      if (++scored % 20000 === 0 && (await ctx.cancelled())) throw new JobCancelled();
    }

    // Existing contacts in the tenant (exact email or person LinkedIn).
    const existing = rules.dedupe.includeExistingContacts
      ? await rows<{ record_id: string; contact_id: string; field: string }>(this.db, sql`
          select r.id record_id, c.id contact_id, 'business_email' field from data_records r join contacts c on c.tenant_id = r.tenant_id and c.email = r.email_norm
            where r.project_id = ${projectId} and r.state not in ('MERGED','PROMOTED') and r.email_norm is not null
          union all
          select r.id, c.id, 'linkedin_url' from data_records r join contacts c on c.tenant_id = r.tenant_id and lower(rtrim(c.linkedin_url, '/')) = r.linkedin_person
            where r.project_id = ${projectId} and r.state not in ('MERGED','PROMOTED') and r.linkedin_person is not null`)
      : [];

    // Build groups. Exact identities form their own groups (classified automatically, never merged); any
    // uncertain link forms a separate review group, so an uncertain match is never resolved together with an exact one.
    const components = (exact: boolean) => {
      const par = new Map<string, string>();
      const f = (x: string): string => {
        const p = par.get(x) ?? x;
        if (p === x) return x;
        const r = f(p);
        par.set(x, r);
        return r;
      };
      for (const [k, m] of edges) {
        if (m.exactIdentity !== exact) continue;
        const [a, b] = k.split('|');
        const ra = f(a);
        const rb = f(b);
        if (ra !== rb) par.set(ra, rb);
      }
      const out = new Map<string, Set<string>>();
      for (const [k, m] of edges) {
        if (m.exactIdentity !== exact) continue;
        for (const id of k.split('|')) {
          const root = f(id);
          out.set(root, (out.get(root) ?? new Set<string>()).add(id));
        }
      }
      return [...out.values()].map((x) => [...x]);
    };
    const exactGroups = components(true);
    const reviewGroups = components(false);
    void find;
    const allIds = [...new Set([...exactGroups.flat(), ...reviewGroups.flat(), ...existing.map((e) => e.record_id)])];
    const full = await this.load(allIds);
    let created = 0;
    let autoResolved = 0;
    // Edge index by record id, so each group looks only at its own edges (not every edge in the project).
    const edgesByNode = new Map<string, string[]>();
    for (const k of edges.keys()) for (const id of k.split('|')) (edgesByNode.get(id) ?? edgesByNode.set(id, []).get(id)!).push(k);
    const existingByRecord = new Map<string, Array<{ contact_id: string; field: string }>>();
    for (const e of existing) existingByRecord.set(e.record_id, [...(existingByRecord.get(e.record_id) ?? []), e]);

    const writeGroup = async (members: string[], contactLinks: Array<{ contact_id: string; field: string }>, kind: 'exact' | 'review' | 'contact') => {
      const memberKeys = [kind, ...members.map((m) => `r:${m}`), ...contactLinks.map((c) => `c:${c.contact_id}`)].sort();
      const groupKey = createHash('sha1').update(memberKeys.join(',')).digest('hex');
      const exists = await rows(this.db, sql`select 1 from data_duplicate_groups where project_id = ${projectId} and group_key = ${groupKey}`);
      if (exists.length) return;
      // Group-level confidence = strongest edge; band from the same thresholds.
      let best: MatchResult | null = null;
      const memberScore = new Map<string, MatchResult>();
      const memberSet = new Set(members);
      const keys = new Set(members.flatMap((id) => edgesByNode.get(id) ?? []));
      for (const k of keys) {
        const m = edges.get(k)!;
        const [a, b] = k.split('|');
        if (!memberSet.has(a) || !memberSet.has(b)) continue;
        if (m.exactIdentity !== (kind === 'exact')) continue;
        if (!best || m.confidence > best.confidence) best = m;
        for (const id of [a, b]) if (!memberScore.has(id) || memberScore.get(id)!.confidence < m.confidence) memberScore.set(id, m);
      }
      if (contactLinks.length) {
        const m: MatchResult = { confidence: 1, level: 'exact', matchFields: [contactLinks[0].field], conflictFields: [], exactIdentity: true };
        if (!best || best.confidence < 1) best = m;
        for (const id of members) if (!memberScore.has(id)) memberScore.set(id, m);
      }
      const band = kind === 'review' && best!.exactIdentity ? 'strong' : duplicateBand(best!, rules.dedupe);
      const groupId = uuidv7();
      // Exact identities inside the project are classified automatically (never merged). Matches to existing contacts
      // link the record to that contact so promotion updates it instead of creating a duplicate.
      const auto = kind === 'exact' && band === 'auto' && members.length > 1 && !contactLinks.length;
      const survivor = members.map((m) => full.get(m)!).filter(Boolean).sort((x, y) => (y.quality_score ?? 0) - (x.quality_score ?? 0) || x.row_no - y.row_no)[0]?.id ?? null;
      await this.db.transaction(async (tx) => {
        await tx.insert(dataDuplicateGroups).values({
          id: groupId, tenantId: ctx.job.tenantId, projectId, jobId: ctx.job.id, groupKey, level: best!.level, band, confidence: String(best!.confidence),
          status: auto || (contactLinks.length && members.length === 1) ? 'resolved' : 'open', resolution: auto ? 'duplicate' : contactLinks.length && members.length === 1 ? 'linked' : null,
          survivorRecordId: auto ? survivor : null, note: auto ? 'Exact identity match classified automatically' : contactLinks.length && members.length === 1 ? 'Matches an existing contact' : null,
          resolvedAt: auto || (contactLinks.length && members.length === 1) ? new Date() : null,
        });
        await tx.insert(dataDuplicateMembers).values([
          ...members.map((m) => ({ groupId, memberKey: `r:${m}`, recordId: m, matchFields: memberScore.get(m)?.matchFields ?? [], conflictFields: memberScore.get(m)?.conflictFields ?? [], score: String(memberScore.get(m)?.confidence ?? best!.confidence) })),
          ...contactLinks.map((c) => ({ groupId, memberKey: `c:${c.contact_id}`, contactId: c.contact_id, matchFields: [c.field], conflictFields: [], score: '1' })),
        ]).onConflictDoNothing();
        if (auto && survivor) {
          await tx.update(dataRecords).set({ dupStatus: 'survivor', updatedAt: new Date() }).where(eq(dataRecords.id, survivor));
          const others = members.filter((m) => m !== survivor);
          await tx.update(dataRecords).set({ dupStatus: 'duplicate', duplicateOfId: survivor, updatedAt: new Date() }).where(inArray(dataRecords.id, others));
          await tx.execute(sql`update data_records set email_status = 'DUPLICATE' where id in (${sql.join(others.map((o) => sql`${o}::uuid`), sql`, `)}) and email_norm is not null and email_norm = (select email_norm from data_records where id = ${survivor})`);
        } else if (contactLinks.length && members.length === 1) {
          await tx.update(dataRecords).set({ dupStatus: 'existing', contactId: contactLinks[0].contact_id, updatedAt: new Date() }).where(eq(dataRecords.id, members[0]));
        } else {
          await tx.update(dataRecords).set({ dupStatus: 'candidate', updatedAt: new Date() }).where(and(inArray(dataRecords.id, members), eq(dataRecords.dupStatus, 'none')));
        }
      });
      created++;
      if (auto) autoResolved++;
    };
    let written = 0;
    const tick = async () => {
      if (++written % 500 === 0) {
        await ctx.event(`${written} groups written`);
        if (await ctx.cancelled()) throw new JobCancelled();
      }
    };
    for (const members of exactGroups) {
      const links = members.flatMap((m) => existingByRecord.get(m) ?? []);
      await writeGroup(members, [...new Map(links.map((l) => [l.contact_id, l])).values()], 'exact');
      for (const m of members) existingByRecord.delete(m);
      await tick();
    }
    for (const members of reviewGroups) {
      const links = members.flatMap((m) => existingByRecord.get(m) ?? []);
      await writeGroup(members, [...new Map(links.map((l) => [l.contact_id, l])).values()], 'review');
      for (const m of members) existingByRecord.delete(m);
      await tick();
    }
    for (const [recordId, links] of existingByRecord) await writeGroup([recordId], [...new Map(links.map((l) => [l.contact_id, l])).values()], 'contact');
    await ctx.progress(4, 4);
    const [{ open }] = await rows<{ open: number }>(this.db, sql`select count(*)::int open from data_duplicate_groups where project_id = ${projectId} and status = 'open'`);
    return { pairsScored: scored, groupsCreated: created, autoClassified: autoResolved, openGroups: open, oversizedBlocksSkipped: oversized };
  }

  /* ---------------- Resolution ---------------- */

  async resolve(me: { id: string; tenantId: string }, projectId: string, input: { groupId: string; resolution: string; survivorRecordId?: string | null; note?: string }) {
    return this.db.transaction(async (tx) => {
      const g = await this.loadGroup(tx, me.tenantId, projectId, input.groupId);
      const members = await tx.select().from(dataDuplicateMembers).where(eq(dataDuplicateMembers.groupId, g.id));
      const recordIds = members.map((m) => m.recordId).filter((x): x is string => !!x);
      if (['duplicate', 'linked'].includes(input.resolution)) {
        if (!input.survivorRecordId || !recordIds.includes(input.survivorRecordId)) throw new AppError('SURVIVOR_REQUIRED', 'Choose which record stays');
        await tx.update(dataRecords).set({ dupStatus: 'survivor', duplicateOfId: null, updatedAt: new Date() }).where(eq(dataRecords.id, input.survivorRecordId));
        const others = recordIds.filter((r) => r !== input.survivorRecordId);
        if (others.length) await tx.update(dataRecords).set({ dupStatus: input.resolution === 'linked' ? 'linked' : 'duplicate', duplicateOfId: input.survivorRecordId, updatedAt: new Date() }).where(inArray(dataRecords.id, others));
      } else if (['keep_separate', 'rejected_match'].includes(input.resolution)) {
        // Only records whose status came from this uncertain match change; an exact duplicate decided elsewhere stays.
        await tx.update(dataRecords).set({ dupStatus: 'separate', updatedAt: new Date() }).where(and(inArray(dataRecords.id, recordIds), inArray(dataRecords.dupStatus, ['candidate', 'none'])));
      }
      await tx.update(dataDuplicateGroups).set({ status: input.resolution === 'escalated' ? 'open' : 'resolved', resolution: input.resolution, survivorRecordId: input.survivorRecordId ?? null, note: input.note ?? null, resolvedBy: me.id, resolvedAt: new Date() }).where(eq(dataDuplicateGroups.id, g.id));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'data.duplicate.resolve', entityType: 'data_duplicate_group', entityId: g.id, summary: `${input.resolution} (${recordIds.length} records)` });
      return { ok: true };
    });
  }

  /** Merges group members into the survivor. Merged records are kept (state MERGED) with before-snapshots for reversal. */
  async merge(me: { id: string; tenantId: string }, projectId: string, input: { groupId: string; survivorRecordId: string; fieldChoices: Record<string, string>; note?: string }) {
    const result = await this.db.transaction(async (tx) => {
      const g = await this.loadGroup(tx, me.tenantId, projectId, input.groupId);
      const members = await tx.select().from(dataDuplicateMembers).where(eq(dataDuplicateMembers.groupId, g.id));
      const recordIds = members.map((m) => m.recordId).filter((x): x is string => !!x);
      if (!recordIds.includes(input.survivorRecordId)) throw new AppError('SURVIVOR_REQUIRED', 'The survivor must be a member of the group');
      if (recordIds.length < 2) throw new AppError('NOTHING_TO_MERGE', 'This group has only one project record');
      const recs = await tx.select().from(dataRecords).where(inArray(dataRecords.id, recordIds)).for('update');
      if (recs.some((r) => ['APPROVED', 'EXPORT_READY', 'EXPORTED', 'PROMOTED', 'MERGED'].includes(r.state))) throw new AppError('RECORD_LOCKED', 'Approved, exported, promoted or already merged records cannot be merged');
      const survivor = recs.find((r) => r.id === input.survivorRecordId)!;
      const overrides = { ...(survivor.overrides as Record<string, unknown>) } as Record<string, { value: unknown; origin: string; ref: string }>;
      for (const [field, fromId] of Object.entries(input.fieldChoices)) {
        if (fromId === survivor.id) continue;
        const from = recs.find((r) => r.id === fromId);
        if (!from) throw new AppError('INVALID_CHOICE', `Field ${field} refers to a record outside the group`);
        const value = (from.current as Record<string, unknown>)[field] ?? null;
        const prev = (survivor.current as Record<string, unknown>)[field] ?? null;
        overrides[field] = { value, origin: 'merge', ref: fromId };
        await tx.insert(dataFieldProvenance).values({ tenantId: me.tenantId, projectId, recordId: survivor.id, field, previousValue: prev === null ? null : String(prev), newValue: value === null ? null : String(value), origin: 'merge', refId: fromId, actorId: me.id });
      }
      const others = recs.filter((r) => r.id !== survivor.id);
      const historyId = uuidv7();
      await tx.insert(dataMergeHistory).values({
        id: historyId, tenantId: me.tenantId, projectId, groupId: g.id, survivorRecordId: survivor.id, mergedRecordIds: others.map((o) => o.id),
        survivorBefore: { overrides: survivor.overrides, state: survivor.state, dupStatus: survivor.dupStatus },
        mergedBefore: Object.fromEntries(others.map((o) => [o.id, { state: o.state, dupStatus: o.dupStatus, duplicateOfId: o.duplicateOfId }])),
        fieldChoices: input.fieldChoices, note: input.note ?? null, actorId: me.id,
      });
      await tx.update(dataRecords).set({ overrides, dupStatus: 'survivor', updatedAt: new Date() }).where(eq(dataRecords.id, survivor.id));
      await tx.update(dataRecords).set({ state: 'MERGED', dupStatus: 'merged', duplicateOfId: survivor.id, updatedAt: new Date() }).where(inArray(dataRecords.id, others.map((o) => o.id)));
      await tx.update(dataDuplicateGroups).set({ status: 'resolved', resolution: 'merged', survivorRecordId: survivor.id, note: input.note ?? null, resolvedBy: me.id, resolvedAt: new Date() }).where(eq(dataDuplicateGroups.id, g.id));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'data.duplicate.merge', entityType: 'data_duplicate_group', entityId: g.id, summary: `${others.length} record(s) merged into row ${survivor.rowNo}`, after: { historyId, fieldChoices: input.fieldChoices } });
      return { historyId, survivor };
    });
    await this.recleanse(projectId, [input.survivorRecordId]);
    return { historyId: result.historyId };
  }

  /** Reverses a merge: restores the survivor's previous overrides and every merged record's previous state. */
  async unmerge(me: { id: string; tenantId: string }, projectId: string, historyId: string, note?: string) {
    const h = await this.db.transaction(async (tx) => {
      const h = (await tx.select().from(dataMergeHistory).where(and(eq(dataMergeHistory.id, historyId), eq(dataMergeHistory.tenantId, me.tenantId), eq(dataMergeHistory.projectId, projectId))))[0];
      if (!h) throw new AppError('NOT_FOUND', 'Merge not found', 404);
      if (h.reversedAt) throw new AppError('ALREADY_REVERSED', 'This merge was already reversed');
      const before = h.survivorBefore as { overrides: Record<string, unknown>; state: string; dupStatus: string };
      const survivorNow = (await tx.select().from(dataRecords).where(eq(dataRecords.id, h.survivorRecordId)))[0];
      if (['EXPORTED', 'PROMOTED'].includes(survivorNow.state)) throw new AppError('RECORD_LOCKED', 'The surviving record was already exported or promoted');
      await tx.update(dataRecords).set({ overrides: before.overrides, dupStatus: before.dupStatus, updatedAt: new Date() }).where(eq(dataRecords.id, h.survivorRecordId));
      for (const [id, b] of Object.entries(h.mergedBefore as Record<string, { state: string; dupStatus: string; duplicateOfId: string | null }>)) {
        await tx.update(dataRecords).set({ state: b.state, dupStatus: b.dupStatus, duplicateOfId: b.duplicateOfId, updatedAt: new Date() }).where(eq(dataRecords.id, id));
      }
      for (const field of Object.keys(h.fieldChoices as Record<string, string>)) {
        await tx.insert(dataFieldProvenance).values({ tenantId: me.tenantId, projectId, recordId: h.survivorRecordId, field, origin: 'unmerge', refId: historyId, actorId: me.id });
      }
      await tx.update(dataMergeHistory).set({ reversedAt: new Date(), reversedBy: me.id, reverseNote: note ?? null }).where(eq(dataMergeHistory.id, historyId));
      await tx.update(dataDuplicateGroups).set({ status: 'open', resolution: null, survivorRecordId: null, resolvedBy: null, resolvedAt: null, note: `Merge reversed${note ? `: ${note}` : ''}` }).where(eq(dataDuplicateGroups.id, h.groupId));
      await audit(tx, { tenantId: me.tenantId, actorId: me.id, action: 'data.duplicate.unmerge', entityType: 'data_merge', entityId: historyId, summary: note ?? 'merge reversed' });
      return h;
    });
    await this.recleanse(projectId, [h.survivorRecordId]);
    return { ok: true };
  }

  private async loadGroup(tx: Executor, tenantId: string, projectId: string, groupId: string) {
    const g = (await (tx as Database).select().from(dataDuplicateGroups).where(and(eq(dataDuplicateGroups.id, groupId), eq(dataDuplicateGroups.tenantId, tenantId), eq(dataDuplicateGroups.projectId, projectId))).for('update'))[0];
    if (!g) throw new AppError('NOT_FOUND', 'Duplicate group not found', 404);
    return g;
  }

  /** Recomputes current values and score for a few records immediately (after merges, corrections, enrichment). */
  async recleanse(projectId: string, ids: string[]) {
    const project = (await this.db.select().from(dataProjects).where(eq(dataProjects.id, projectId)))[0];
    const rules: DiceRules = await rulesFor(this.db, project.ruleVersionId);
    const batch = await rows<{ id: string; source: Record<string, string>; overrides: Record<string, { value: string | null }>; state: string }>(this.db, sql`select id, source, overrides, state from data_records where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
    if (batch.length) await this.core.cleanseBatch(project.tenantId, projectId, batch, rules);
  }
}
