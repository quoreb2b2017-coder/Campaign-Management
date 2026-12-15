# Data Intelligence, Cleansing & Enrichment (DICE): architecture

DICE is a module inside the existing Leadsmatics modular monolith. It uses the same NestJS API, the same worker
process, PostgreSQL, Redis/BullMQ, MinIO (or local storage), sessions, permissions, audit chain and web shell. It adds
no new service, no Python runtime, no paid SaaS and no dependency on WorkTrack.

```
Browser (Next.js, /data-intelligence/*)
   │  same-origin /api/v1 (session cookie, CSRF header)
   ▼
nginx ── /api/v1/data-intelligence/imports … (210 MB, streamed) ──► API (NestJS)
                                                                   │  DataIntelligenceController, DataProcessingController
                                                                   │  ScreeningService (global ComplianceModule)
                                                                   ├─► PostgreSQL 16 (records, jobs, vaults, history)
                                                                   ├─► MinIO / local disk (uploaded files, exports)
                                                                   └─► Redis ─► Worker (BullMQ, data-* queues)
                                                                                 import · profile · cleanse · validate
                                                                                 deduplicate · enrich · screen · export · promote
```

Without `REDIS_URL` every job runs inline in the API process (development, small files). With Redis, jobs run in
`dist/worker.js`; scale by running more worker containers.

## Code layout

| Path | What it holds |
| --- | --- |
| `packages/rules/src/dice/` | Pure functions, unit-tested: text/name cleaning, email checks, phone parsing (libphonenumber-js), countries/regions/postal codes, company/website/LinkedIn/domain normalisation, job-title dictionary, record standardisation, quality score, matching, enrichment candidate validation, rule configuration |
| `packages/contracts/src/dice.ts` | States, job types, queue names, screening stages, Zod request schemas |
| `packages/contracts/src/permissions.ts` | 17 `data_intelligence.*` permissions, `dnc.view/manage/deactivate`, roles `database_manager` and `qc_manager` |
| `packages/db/src/schema-dice.ts` | 26 tables (below) |
| `packages/db/migrations/0003–0005` | Generated tables, custom SQL (pg_trgm, triggers, constraints), `overrides` column. Earlier migrations untouched |
| `apps/api/src/modules/data-intelligence/` | `ingest.ts` (file detection and streaming readers), `jobs.ts` (job runner), `processors-core.ts` (import, profile, cleanse, validate), `dedupe.ts`, `enrichment.ts`, `screening.ts`, `outputs.ts` (QC, export, promotion, purge), two controllers |
| `apps/api/src/modules/{work,distribution,delivery,leads}.ts` | Existing lead workflow, now calling `ScreeningService` at allocation, calling, validation, delivery and import |
| `apps/web/src/app/(app)/data-intelligence/` | 16 screens + import and project detail pages; shared pieces in `components/dice.tsx` |

## Record model

Each imported row becomes one `data_records` row:

| Column | Meaning | Mutable? |
| --- | --- | --- |
| `raw` | Every cell exactly as in the file, keyed by header | Never (database trigger) |
| `source` | Mapped values, unmodified | Never (database trigger) |
| `extra` | Custom fields | Never |
| `std` | `standardizeRecord(source)` under the project's rule version | Recomputed by cleansing |
| `overrides` | Approved changes (enrichment, corrections, merges) with origin and reference | Appended by approvals |
| `current` | `standardizeRecord(source + overrides)` — the value everyone works with | Recomputed |
| match keys | `email_norm`, `email_domain`, `phone_keys[]`, `linkedin_person`, `company_domain`, `company_key`, `last_key`, `first_key` | Recomputed; indexed |
| statuses | `state`, `email_status`, `phone_status`, `quality_score`, `grade`, `screening_status`, `enrichment_status`, `dup_status`, `qc_status` | Recomputed / set by decisions |

Every change to `current` other than automatic standardisation is written to `data_field_provenance`
(append-only: previous value, new value, origin, provider, confidence, actor, time).

## States

`IMPORTED → PROFILED → ENRICHMENT_PENDING → NEEDS_QC → APPROVED / EXPORT_READY → EXPORTED / PROMOTED`, with side
states `BLOCKED` (DNC/suppressed/screening failed), `REJECTED`, `MERGED`, `FAILED`. Screening is what moves a
record into `NEEDS_QC` (clear) or `BLOCKED`. Only QC approval makes a record `APPROVED`/`EXPORT_READY`.

## Tables

`data_rule_sets`, `data_rule_versions` (immutable), `data_projects`, `data_mapping_templates`, `data_imports`,
`data_records`, `data_issues`, `data_corrections`, `data_field_provenance`*, `data_jobs`, `data_job_events`*,
`data_profiles`, `data_duplicate_groups`, `data_duplicate_members`, `data_merge_history`, `data_enrichment_providers`,
`data_enrichment_results`, `data_enrichment_usage`, `data_enrichment_cache`, `data_screenings`*, `data_qc_reviews`*,
`data_exports`, `data_dns_cache`, `dnc_imports`, `suppression_imports`, `dnc_entries`†. Existing `suppressions`† gained
`campaign_id`, `match_key`, `display_hint`, `source`, `jurisdiction`, `status`, `import_id`, deactivation columns.

\* append-only (update/delete raise an error). † delete raises an error; entries are deactivated instead.

## Jobs

`data_jobs` is the source of truth; BullMQ only carries `{jobId}`.

* Idempotency key per request; a duplicate request returns the existing job.
* One running data job per project (other than exports) — a second request gets `409 JOB_RUNNING`.
* Per-tenant concurrency (`DATA_TENANT_CONCURRENCY`) through PostgreSQL advisory-lock slots held on a dedicated
  connection, so a crashed worker never leaves a slot taken.
* Work is done in id-ordered batches (`DATA_BATCH_SIZE`); after each batch the job stores `processed` and a
  `checkpoint`. Cancel is honoured at the next batch boundary. Retry re-queues the same job and resumes after the
  checkpoint. Each attempt is recorded in `data_job_events`.
* BullMQ retries 3 times with backoff; after the last attempt the job is `dead` (kept in the failed set and in the
  database for inspection). A job still `running` more than two hours after it started with no progress event in the last ten minutes is marked failed (worker gone) when job lists are read; retry resumes it from its checkpoint.

## Compliance screening

`ScreeningService` is the only place that decides DNC/suppression eligibility. It is used by DICE (`cleansing`,
`pre_qc`, `pre_delivery` for exports, `pre_allocation` for promotion) and by the existing workflow (lead import,
`pre_allocation` in `POST /campaigns/:id/assign`, `pre_call` for the calling queue / `call-check` / `logCall`,
`pre_delivery` in final validation, batch creation and batch release). DNC outranks suppression. A failure returns
`error`, which every caller treats as not eligible.

## Security model

* Same session, CSRF header, rate limits and permission guards as the rest of the API. Tenant always from the session.
* Project scope: `data_intelligence.view` is `own` (projects you created), `campaign` (projects of campaigns you can
  see) or `global`. Out-of-scope projects in the same tenant return 403; other tenants' ids return 404.
* PII: users without `leads.pii` see masked emails and phones everywhere (records, previews, raw rows, issue
  suggestions, standardisation samples). Exports and downloads require `leads.pii`.
* Vault values are keyed hashes (HMAC-SHA-256 with `DATA_HASH_PEPPER`) plus a masked hint. Legacy suppression emails
  keep their unsalted SHA-256 `value` for compatibility and gain a keyed `match_key`.
* Provider credentials: AES-256-GCM with `DATA_ENCRYPTION_KEY`; write-only through the API.
* Uploads: streamed to a temp file, magic-byte detection, executables/OLE/macro workbooks/non-workbook ZIPs/ZIP64
  refused, uncompressed-size and ratio limits, encoding detection, XLSX formulas read as cached values only.
* Exports: formula-like cells prefixed, SHA-256 recorded, download needs session + `data_intelligence.export` +
  `leads.pii` + a 10-minute token bound to the export and the user; `Cache-Control: no-store`; files deleted after
  `DATA_EXPORT_RETENTION_DAYS`.
