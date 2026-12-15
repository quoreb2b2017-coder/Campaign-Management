# Data Intelligence, Cleansing & Enrichment (DICE): implementation plan

Stage 0 output. Written after inspecting the repository and running its existing build and tests.

## 1. Baseline (measured before any change)

| Check | Command | Result |
| --- | --- | --- |
| Install | `npm ci` | ok |
| Shared packages build | `npm run build:packages` | ok |
| Migrations + seed on empty PostgreSQL 16 | `npm run db:migrate && npm run db:seed` | ok (3 migrations) |
| Business-rule unit tests | `npm test -w @leadsmatics/rules` | 19/19 pass |
| API build | `npm run build -w @leadsmatics/api` | ok |
| Web typecheck | `npx tsc --noEmit` (apps/web) | ok |
| End-to-end API workflow (Redis + separate worker) | `node dist/scripts/e2e.js` | **64/64 pass** |

Every stage below re-runs all of these; DICE is not "done" if any regresses.

## 2. What exists and is reused

| Area | Existing implementation | How DICE uses it |
| --- | --- | --- |
| Auth, sessions, CSRF, rate limits | `common/auth.ts` (`AuthGuard`, `PermissionsGuard`, `RequirePermissions`, `can`, `scopeOf`), helmet, throttler | Unchanged; every DICE endpoint uses the same guards |
| Tenant isolation | `tenant_id` on every table, filtered from the session | Every DICE table carries `tenant_id`; tenant never read from the request |
| Permissions | `packages/contracts/src/permissions.ts` (`module.resource.action`, scoped grants, `DEFAULT_ROLES`) | Extended with `data_intelligence.*`; new roles `database_manager`, `qc_manager` |
| Field catalogue | `SYSTEM_FIELDS` + aliases, `matchHeader` | Mapping and auto-mapping use it; a few fields added (`alternate_phone`, `sub_industry`, `company_description`, `timezone`) |
| Contacts / accounts | `contacts` (unique per tenant on email), `accounts` (unique per tenant on domain) | DICE records match against them and promote approved records into them; never a parallel contact table |
| Campaign import | `ImportService.upsertLead` | Left unchanged. Promotion writes to the same `accounts`/`contacts`/`leads` tables and unique keys with its own upsert, deliberately stricter: it only fills empty contact fields (lead import lets newer file values win) |
| Suppression vault | `suppressions` (global / client, email SHA-256, domain) | Extended in place (phone, campaign scope, keyed match key, status, source, jurisdiction); screening reads it |
| DNC | `contacts.is_dnc`, `do_not_contact` disposition | Kept and fed by a new DNC vault; vault is authoritative for calling eligibility |
| Storage | `StorageService` (local disk or MinIO/S3) | Extended with streaming read/write and short-lived signed downloads |
| Jobs | `JobsService` (BullMQ, inline without Redis), `worker.ts` | Extended: per-queue options, progress, dead letter, per-tenant concurrency, graceful shutdown; worker registers DICE queues |
| Audit | Hash-chained `audit_logs` via `audit()` | All material DICE actions audited |
| UI | App shell, sidebar (`lib/nav.ts`), `DataTable`, dialogs, charts, file drop, toasts | New "Data Intelligence & Cleansing" section built from the same components |

## 3. Gaps and technical debt found

| # | Finding | Effect on DICE | Plan |
| --- | --- | --- | --- |
| G1 | `parseTable` reads the whole file into memory; uploads use multer memory storage (50 MB cap) | Not acceptable for 100k–1M rows | DICE uses disk upload + streaming parsers (papaparse stream, ExcelJS streaming reader); existing campaign import untouched |
| G2 | `StorageService` has only buffer `put/get` | Large files, exports | Add `putStream`, `getStream`, `signedDownload` |
| G3 | Suppression: email stored as **unsalted SHA-256**; no phone; hard delete; no campaign scope; no screening history | Screening requirements | Add keyed HMAC `match_key` (pepper from env) for new entries, keep `value` for legacy matching, add phone/campaign/status/source/jurisdiction, deactivate instead of delete |
| G4 | DNC not checked when a lead is assigned or a call is logged | Compliance gap (also reported in the WorkTrack integration Phase 0) | Screening service used by assignment, calling queue, call logging and delivery; fail closed |
| G5 | `JobsService` has fixed retry, no progress, no dead letter | Job requirements | `data_jobs` table for state/progress/checkpoints; BullMQ failed set = dead letter, surfaced in UI with replay |
| G6 | Lead verification runs synchronously in the HTTP request, capped at 20,000 rows | Not reused for DICE | DICE validation runs in workers |
| G7 | Contacts require an email (unique key) | Phone-only records cannot become contacts | Promotion requires an email for contact creation; phone-only records stay in DICE and are reported; documented limitation |
| G8 | No `pg_trgm` | Fuzzy matching | Enable the extension in a migration (available in PostgreSQL 16 contrib and the official image) |
| G9 | API tests are one end-to-end script | DICE tests | DICE gets its own unit tests (rules package) and an integration/security test script in the same style |

## 4. Architecture decisions

| Decision | Choice | Why |
| --- | --- | --- |
| Language for processing | **TypeScript only, no Python worker** | Every required capability has a maintained TS implementation: `libphonenumber-js` (port of Google libphonenumber, same metadata as Python `phonenumbers`), `pg_trgm` for fuzzy matching in the database, Node `dns` for MX. A Python service would add a second runtime, image and contract without a measured benefit. Revisit if fuzzy matching outside SQL becomes the bottleneck |
| Where processing runs | Existing worker process, new BullMQ queues `data-imports`, `data-profiling`, `data-cleansing`, `data-validation`, `data-deduplication`, `data-enrichment`, `data-screening`, `data-exports` | Workers scale by running more worker containers |
| Working record | `data_records`: one row per source row; raw payload kept as imported (JSONB), standardized/current values separate, matching keys as indexed columns | Raw never overwritten; current values derived from standardized + approved changes; matching uses indexes, not JSON scans |
| JSONB use | Raw source rows, standardized values, per-check results, profiles, rule versions, provider metadata | Flexible or document-shaped data only; everything queried relationally (status, keys, scores, groups, decisions, provenance) is in columns/tables |
| New dependencies | `libphonenumber-js` (MIT), `i18n-iso-countries` (MIT), `disposable-email-domains` (MIT) | Each replaces code that would otherwise be hand-maintained data; no paid service. (A presigned-URL package was considered and dropped: the browser cannot reach MinIO on the private network, so downloads stream through the API with short-lived signed tokens.) |
| Enrichment | Provider interface; built-in providers: internal database (accounts/contacts), customer-supplied file, manual. Licensed HTTP providers are a documented adapter slot, **disabled and shown as unavailable** until real credentials exist | Brief forbids fabricated provider integrations |
| AI assistance | Optional Ollama adapter for job-title / seniority / department classification suggestions; off unless `OLLAMA_URL` is set; suggestions labelled with model and version, never auto-applied | Deterministic rules remain the source of truth |
| Hashing for vault matching | HMAC-SHA-256 with `DATA_HASH_PEPPER` | Unsalted hashes of emails/phones are reversible by dictionary |

## 5. Data model (new tables, all with `tenant_id`, UUIDv7 ids, timestamps)

| Table | Purpose |
| --- | --- |
| `data_projects` | Cleansing project: standalone or campaign-linked, client, rule version, status |
| `data_imports` | Uploaded file: checksum (duplicate-import detection), format, encoding, delimiter, sheet, headers, mapping, counts, status |
| `data_records` | One row per source row: raw, standardized, current values; match keys; per-stage statuses; score; links to existing contact/account |
| `data_mapping_templates` | Reusable header→field mappings (per client or global) |
| `data_profiles` | Profiling results per import |
| `data_jobs`, `data_job_events` | Processing jobs: type, progress, checkpoint, attempts, error, idempotency key; event log |
| `data_issues` | Validation/quality issues per record (failures and warnings) |
| `data_corrections` | Proposed/approved field corrections |
| `data_field_provenance` | Append-only history of every change to a record's current value (source, previous, new, who, when, reference) |
| `data_duplicate_groups`, `data_duplicate_members` | Candidate groups with level, confidence, matching/conflicting fields, resolution |
| `data_merge_history` | Merges with before-snapshots so they can be reversed |
| `data_enrichment_providers` | Configured providers (encrypted credentials, limits, priority, disclosure settings) |
| `data_enrichment_jobs`, `data_enrichment_results` | Enrichment runs and candidate values with confidence, provenance, approval |
| `data_enrichment_usage`, `data_enrichment_cache` | Credit/usage tracking and cache reuse |
| `data_screenings` | Screening history: stage, result, matched vault entries |
| `dnc_entries`, `dnc_imports`, `suppression_imports` | DNC vault and import audit history |
| `data_qc_reviews` | QC decisions (append-only) |
| `data_rule_sets`, `data_rule_versions` | Versioned rules: enabled checks, thresholds, weights, dictionaries |
| `data_exports` | Export files with checksum and expiry |
| `data_dns_cache` | MX/domain lookup cache |

Changed tables: `suppressions` (new columns), `roles`/`role_permissions` (new roles and grants via seed + migration).

## 6. API (under `/api/v1/data-intelligence`)

Projects, imports (upload, map, profile, process, cancel, retry), jobs, validation, standardization, deduplication (run, list, resolve, merge, unmerge), enrichment (providers, run, results, approve, reject), screening (run, results), DNC vault, QC (queue, approve, reject, request correction, escalate, batch), exports (create, status, signed download), rules, records explorer, reports, dashboard, audit. All paginated, Zod-validated, permission-checked, tenant-scoped, audited for material changes.

## 7. Implementation order

| Stage | Content | Exit check |
| --- | --- | --- |
| 1 Foundation | Contracts, permissions, roles, schema + migration, projects, streaming import, mapping + templates, profiling, navigation, dashboard | Build, unit tests, regression e2e, DICE integration tests |
| 2 Cleansing & validation | Name, email (syntax, DNS/MX with cache, disposable, role, free, typo), phone (libphonenumber), country/state/postal, company/domain/LinkedIn, job-title dictionaries, issues | Same + normalisation unit tests |
| 3 Deduplication | Exact, trigram fuzzy, composite; groups; comparison; resolve; reversible merge | Same + matching tests |
| 4 Suppression & DNC | Vault extensions, DNC vault, screening service, gates in allocation/queue/call/delivery, fail closed | Same + security tests (bypass attempts) |
| 5 Enrichment | Provider framework, internal/customer-file/manual providers, provenance, confidence, conflicts, limits, cache, review UI; optional AI suggestions | Same + adapter tests |
| 6 QC, scoring, analytics | Score with breakdown, QC workflow, batch approval with exception summary, final eligibility, promotion to contacts/campaign, exports, reports | Same |
| 7 Hardening | Benchmarks at measured volumes, tenant-isolation and permission tests, Docker/env, backup, docs, screenshots | Full regression |

## 8. Testing strategy

- **Unit** (`packages/rules`, Vitest): normalisation, validation, scoring, matching, source priority, confidence.
- **Integration/security** (`apps/api/src/scripts/dice-tests.ts`, real API + PostgreSQL + Redis + worker): upload CSV/XLSX, raw preservation, mapping, profiling, processing, dedupe resolve/merge/unmerge, enrichment approve/reject, screening, QC, export download, promotion to a campaign, cross-tenant attempts, permission bypass attempts, malicious spreadsheet payloads, DNC bypass attempts.
- **Regression**: the existing 64-check e2e and 19 rule tests after every stage.
- **Benchmarks**: generated synthetic files at 100k and 500k rows (and 1M if the machine allows), timing each stage; reported with hardware details. Synthetic data is used for benchmarks only, never as product data.

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| DNS/MX lookups unavailable (restricted network) | Results recorded as `UNKNOWN` with the error, never as invalid; cache; per-domain lookups only |
| Fuzzy matching cost at 1M rows | Blocking keys + trigram indexes; candidate generation per block; measured in Stage 7 |
| Changing allocation/calling/delivery code (DNC gates) could regress existing workflows | Gates are additive checks; e2e must stay green; DNC check failure refuses the action (by design) |
| Licensed enrichment providers | Not available here; adapter slot documented; UI shows unavailable state |
| Benchmark limits of this sandbox (2 vCPU) | Report measured numbers with hardware; no extrapolated promises |


## Status

Stages 1–7 are implemented. What was built, tested and measured is recorded in the other `docs/data-intelligence-*.md`
files; deviations from this plan are listed in `data-intelligence-operations.md` (Known limitations).
