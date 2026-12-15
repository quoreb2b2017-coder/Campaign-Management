# Data Intelligence API

Base path `/api/v1`. Same conventions as the rest of the API (`docs/api.md`): session cookie, `x-requested-with:
leadsmatics` header on state-changing requests, JSON problem-details errors `{ status, code, message, fields? }`,
paginated lists `{ items, total, page, pageSize }`. Permission keys below omit the `data_intelligence.` prefix.
Records and projects outside the caller's scope return 403; ids from other tenants return 404.

## Overview and health

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/data-intelligence/overview` | view | Totals, grades, states, 7-day throughput, recent jobs |
| GET | `/data-intelligence/health` | view | Queue mode (redis/inline), job counts, oldest queued job, AI configured |

## Projects

| Method | Path | Permission | Body / query |
| --- | --- | --- | --- |
| GET | `/data-intelligence/projects` | view | `q`, `status` (active/archived), `page`, `pageSize` |
| POST | `/data-intelligence/projects` | projects.create | `{ name, description?, workflow: standalone|campaign, clientId?, campaignId?, ruleVersionId? }` — campaign workflow requires `campaignId` (422 `CAMPAIGN_REQUIRED`) |
| GET | `/data-intelligence/projects/:id` | view | Stats, imports, jobs, latest profile, resolved rules |
| PATCH | `/data-intelligence/projects/:id` | owner or projects.manage | `{ name?, description?, ruleVersionId?, clientId? }` |
| POST | `/data-intelligence/projects/:id/archive` | owner or projects.manage | 409 `JOBS_RUNNING` while jobs run |

## Imports and mapping

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/data-intelligence/imports` | import | multipart: `file`, `projectId`, optional `sheetName`, `templateId`. Returns headers, first 100 rows (masked without `leads.pii`), auto-mapping, field catalogue. 422 `FILE_REJECTED`/`FILE_TOO_LARGE`/`FILE_EMPTY`, 409 `DUPLICATE_IMPORT` |
| GET | `/data-intelligence/imports` | view | `projectId?` |
| GET | `/data-intelligence/imports/:id` | view | Includes jobs and mapping templates |
| POST | `/data-intelligence/imports/:id/sheet` | mapping.manage | `{ sheetName }` (XLSX, before processing) |
| POST | `/data-intelligence/imports/:id/map` | mapping.manage | `{ mapping: {header: field}, customFields?: {header: name}, saveTemplate?: { name, clientId? } }`. 422 `NO_IDENTITY`, `UNKNOWN_HEADER`, `UNKNOWN_FIELD` |
| POST | `/data-intelligence/imports/:id/process` | import | Starts the import job |
| POST | `/data-intelligence/imports/:id/profile` | cleanse.run | Profile this import only |
| POST | `/data-intelligence/imports/:id/cancel` | import | Before parsing completes |
| GET | `/data-intelligence/mapping-templates` | view | |

## Jobs

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/data-intelligence/jobs` | depends on type | `{ projectId, type: profile|cleanse|score|validate|deduplicate|enrich|screen, importId?, options? }`. 409 `JOB_RUNNING` |
| GET | `/data-intelligence/jobs` | view | `projectId?`, `status?`, `type?` |
| GET | `/data-intelligence/jobs/:id` | view | With events |
| GET | `/data-intelligence/jobs/:id/results` | view | |
| POST | `/data-intelligence/jobs/:id/retry` | permission of the job type | Resumes from the checkpoint |
| POST | `/data-intelligence/jobs/:id/cancel` | requester or projects.manage | Stops at the next batch |

Job statuses: `queued`, `running`, `completed`, `failed`, `dead` (retries exhausted), `cancelled`.

## Records, validation, standardisation

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/data-intelligence/records` | view | `projectId?`, `importId?`, `state` (comma list), `emailStatus`, `phoneStatus`, `screening`, `grade`, `issue`, `q` (email search only with `leads.pii`) |
| GET | `/data-intelligence/records/:id` | view | Raw, source, current, overrides, checks, score breakdown, issues, provenance, screenings, enrichment, corrections, QC, readiness |
| POST | `/data-intelligence/corrections` | qc.review or cleanse.run | `{ recordId, field, value, reason? }` (proposal) |
| GET | `/data-intelligence/validation/:projectId` | view | Email/phone status counts, issues by code, checks, DNS summary, limits |
| GET | `/data-intelligence/validation/issues/list` | view | `projectId`, `code?`, `severity?` |
| GET | `/data-intelligence/standardization` | view | `projectId`; changed counts and masked before/after samples per field |

## Duplicates

| Method | Path | Permission | Body |
| --- | --- | --- | --- |
| POST | `/data-intelligence/deduplication/run` | deduplication.manage | `{ projectId }` |
| GET | `/data-intelligence/duplicates` | view | `projectId`, `status` (open/resolved/all), `band?` |
| POST | `/data-intelligence/duplicates/resolve` | deduplication.manage | `{ projectId, groupId, resolution: duplicate|keep_separate|linked|rejected_match|escalated, survivorRecordId?, note? }` |
| POST | `/data-intelligence/duplicates/merge` | deduplication.manage | `{ projectId, groupId, survivorRecordId, fieldChoices: {field: recordId}, note? }` → `{ historyId }` |
| POST | `/data-intelligence/duplicates/unmerge` | deduplication.manage | `{ projectId, mergeId, note? }` |

## Enrichment

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/data-intelligence/enrichment/providers` | view | Providers with availability, usage, enrichable fields. Credentials never returned |
| PUT | `/data-intelligence/enrichment/providers` | providers.manage | `{ key, name, kind, enabled, priority, dailyLimit?, perProjectLimit?, sendsPersonalData, dataProcessingNote?, config, credential? }`. 422 `ADAPTER_NOT_INSTALLED`, `DISCLOSURE_REQUIRED` |
| POST | `/data-intelligence/enrichment/providers/:key/file` | providers.manage | multipart: `file`, `keyColumn`, `keyType` (domain/email), `mapping` (JSON), `sourceDate?` |
| POST | `/data-intelligence/enrichment/run` | enrichment.run | `{ projectId, providers[], fields[], onlyMissing, recordIds? }`. 422 `FIELD_NOT_ENRICHABLE`, `PROVIDER_UNAVAILABLE` |
| GET | `/data-intelligence/enrichment/jobs/:id` | view | |
| GET | `/data-intelligence/enrichment/results` | view | `projectId`, `status` (comma list or all), `field?`, `proposal?` |
| POST | `/data-intelligence/enrichment/approve` · `/reject` · `/unresolved` | enrichment.approve | `{ projectId, resultIds[], note? }` |
| POST | `/data-intelligence/enrichment/manual` | enrichment.run | `{ recordId, field, value, sourceRef? }` |

## Screening and vaults

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/data-intelligence/screening/run` | screening.run | `{ projectId, recordIds? }` |
| GET | `/data-intelligence/screening/results` | view | `projectId`, `result?` |
| GET | `/data-intelligence/dnc` | dnc.view | `status` (active/inactive/all), `scope?`, `source?`, `q` (exact number or email) |
| POST | `/data-intelligence/dnc` | dnc.manage | `{ value, kind?, scope: global|client|campaign, clientId?, campaignId?, country?, source, jurisdiction?, reason? }` → `{ added, duplicate }` |
| POST | `/data-intelligence/dnc/import` | dnc.manage | multipart: `file` + the same fields (no `value`), optional `column` |
| GET | `/data-intelligence/dnc/imports` | dnc.view | |
| POST | `/data-intelligence/dnc/:id/deactivate-request` | dnc.deactivate | `{ reason }` |
| POST | `/data-intelligence/dnc/:id/deactivate-approve` | dnc.deactivate | Must be a different user (403) |
| GET | `/suppressions` | leads.import | Existing endpoint; now `clientId?`, `campaignId?`, `status?`; shows masked hints |
| POST | `/suppressions` | leads.import | Existing; now also phone numbers, `campaignId`, `country`, `source`, `jurisdiction` |
| POST | `/suppressions/import` | leads.import | Existing; adds `campaignId`, `country`, `source`, `jurisdiction`; closes in-flight leads that now match |
| DELETE | `/suppressions/:id` | leads.import + admin.settings.manage | **Now deactivates** (optional `?reason=`); entries are never deleted |
| POST | `/leads/:id/call-check` | leads.work (assigned agent) | Pre-call screening → `{ allowed, result, code, message }`; closes DNC/suppressed leads |

## QC, export, promotion

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/data-intelligence/qc/queue` | qc.review | `projectId`, `view` (all/exceptions/clean/blocked/correction_requested/escalated); counts |
| POST | `/data-intelligence/qc/approve` | qc.approve | `{ projectId, recordIds[], comment?, approveCorrectionIds?, rejectCorrectionIds?, acknowledgedExceptions? }` — batches need the exact exception count (409 `ACKNOWLEDGE_EXCEPTIONS` with `details`); only blocked/duplicates → 409 `NOT_APPROVABLE` |
| POST | `/data-intelligence/qc/reject` | qc.approve | `reason` required |
| POST | `/data-intelligence/qc/request-correction` · `/escalate` · `/unresolved` | qc.review | |
| POST | `/data-intelligence/exports` | export + `leads.pii` | `{ projectId, format: csv|xlsx, scope: approved|export_ready|all_clean, includeRaw }` → `{ id, jobId }` |
| GET | `/data-intelligence/exports` | view | `projectId?` |
| GET | `/data-intelligence/exports/:id` | view | `downloadUrl` (10-minute personal token) when allowed |
| GET | `/data-intelligence/exports/:id/download?token=` | export + `leads.pii` | Streams the file; `X-Content-SHA256`; 403 without a valid token, 410 after retention |
| POST | `/data-intelligence/promote` | qc.approve (+ `leads.import` for a campaign) | `{ projectId, campaignId?, recordIds? }`; leads at Sourced, never assigned |

## Rules, reports, audit

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/data-intelligence/rules` | view | Rule sets and versions |
| GET | `/data-intelligence/rules/versions/:id` | view | Stored content + resolved rules |
| POST | `/data-intelligence/rules/versions` | rules.manage | `{ ruleSetId?, name? (new set), content, note? }` → new immutable version |
| GET | `/data-intelligence/reports` | view | `projectId`; completeness before/after, statuses, issues, enrichment, screening, readiness reasons |
| GET | `/data-intelligence/audit` | audit.view | `projectId?`; `data.*`, `dnc.*`, `suppression.*` entries |

## Changed behaviour of existing endpoints

* `POST /campaigns/:id/assign` response adds `blocked: { dnc, suppressed, screeningErrors }`.
* `GET /calling/queue` omits leads that are not screening-clear.
* `POST /leads/:id/calls` returns 409 `DNC` / `SUPPRESSED` or 503 `SCREENING_UNAVAILABLE` before recording (a
  `do_not_contact` disposition is always accepted).
* `GET /delivery/eligibility` and `POST /delivery/batches` exclude non-clear leads with a reason; release voids them.
* `GET /leads/:id/validation-checks` `dnc`/`suppression` checks use the vaults.
