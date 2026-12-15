# Data security and compliance

This describes what DICE enforces in code and what remains an organisational responsibility. It is not legal advice:
TCPA, the UK TPS/CTPS rules, India's NCPR/TRAI rules, GDPR, CAN-SPAM and similar laws have requirements that the
software supports but cannot decide for you (lawful basis, consent records, registry subscriptions, retention periods).

## Access control

Existing guards, sessions, CSRF header and rate limits apply to every DICE endpoint. Permissions added:

| Permission | Who has it by default |
| --- | --- |
| `data_intelligence.view` (scope own / campaign / global) | super admin, management, campaign manager (campaign), operations manager, database manager, database executive (own), QA analyst, QC manager, auditor |
| `projects.create` · `import` · `mapping.manage` · `cleanse.run` · `validation.run` · `screening.run` | database manager, database executive (+ super admin) |
| `projects.manage` · `deduplication.manage` · `enrichment.run` · `export` · `audit.view` | database manager (+ super admin; QC manager has dedup and audit) |
| `enrichment.approve` | database manager, QC manager |
| `qc.review` | database manager, QA analyst, QC manager |
| `qc.approve` | QC manager, super admin |
| `rules.manage`, `providers.manage` | super admin only |
| `dnc.view` | database manager, QC manager, auditor, super admin |
| `dnc.manage`, `dnc.deactivate` | super admin only (grant to a compliance role as needed) |

Telemarketing, SDR and email roles get no DICE permission. `npm run db:sync-roles` (or the `sync-roles` compose
service) adds new roles and grants to existing tenants without touching customised roles' other grants.

## Separation of duties

* QC approval is a separate permission from reviewing; a reviewer can propose corrections but not accept them.
* DNC deactivation needs a request with a reason and approval by a **different** person.
* Batch QC approval requires confirming the number of exceptions in the batch.
* Enrichment approval is separate from running enrichment.

## Personal data

* Masking: without `leads.pii`, emails and phones are masked in record lists, record detail, import previews, raw
  rows (by header and by value pattern), issue suggestions and standardisation samples. Search by email is disabled.
* Exports and downloads require `leads.pii`; exports are personal, short-lived links (10 minutes, bound to the user
  and export), `no-store`, audited, and the files are deleted after `DATA_EXPORT_RETENTION_DAYS` (default 7).
* Profiling flags sensitive columns (government identifiers, dates of birth, card numbers by Luhn check, bank or
  credential columns). Such columns stay only in the raw row unless someone maps them; delete the source file if it
  should not have been received.
* Uploaded source files are kept (MinIO) as the audit basis for raw values. Delete them by policy if required;
  records keep their raw cells in the database.

## Vaults (DNC and suppression)

* Emails and phone numbers are stored as HMAC-SHA-256 keyed hashes (`DATA_HASH_PEPPER`) plus a masked hint
  (`j•••@company.com`, `+14•••0100`). Existing suppression emails keep their legacy SHA-256 in `value` so earlier
  entries still match. Domains are stored in clear (they are not personal data).
* Lookup is exact-value only (type the full number or email); the vault cannot be listed in clear text.
* Entries are **never deleted**: the database rejects `DELETE` on `dnc_entries` and `suppressions`. Removal sets
  `status = inactive` with who/when/why. The existing `DELETE /suppressions/:id` now deactivates.
* Scopes: global, client, campaign. Sources: national registry, client list, call opt-out, email unsubscribe,
  internal request, legal request; jurisdiction recorded per entry.
* A `do_not_contact` call disposition now also writes every phone and email of the contact to the DNC vault
  (source `call_opt_out`), in addition to the existing contact flag and legacy email suppression.
* `DATA_HASH_PEPPER` must not change after go-live; if it is lost, vault entries cannot be matched. Keep it with the
  other secrets and in the password manager.

## Where screening is enforced (fail closed)

| Point | Behaviour |
| --- | --- |
| DICE cleansing screening, pre-QC (approval), export, promotion | Non-clear records are blocked, refused or skipped |
| Lead import (existing campaign import) | Suppressed or DNC rows rejected with a reason |
| `POST /campaigns/:id/assign` | Every lead screened before assignment; DNC/suppressed leads closed with an event; leads that cannot be screened stay unassigned |
| Calling queue | Leads whose contact is DNC/suppressed or cannot be screened are not shown |
| `POST /leads/:id/call-check` (calling workspace, before showing dial buttons) and `POST /leads/:id/calls` | DNC → 409 `DNC` and the lead is closed; suppressed → 409 `SUPPRESSED`; screening failure → 503, nothing dialled. Recording a `do_not_contact` outcome is always allowed |
| Final validation checks | `dnc` and `suppression` checks use the vaults (campaign scope included) |
| Delivery eligibility, batch creation and batch release | Non-clear leads excluded (release voids them) |

Every screening is recorded in `data_screenings` (append-only) with stage, result and the matched entries.

## Files and injection

* Upload checks: magic bytes (executables, OLE `.xls`, macro workbooks, non-workbook ZIPs refused), ZIP central
  directory read without extraction, ZIP64 refused, uncompressed size ≤ `DATA_MAX_XLSX_UNCOMPRESSED_MB` and ratio
  limit, upload ≤ `DATA_MAX_UPLOAD_MB`, row limit `DATA_MAX_ROWS_PER_IMPORT`.
* XLSX formulas are never evaluated; the last calculated value is used.
* All SQL uses parameterised queries (Drizzle `sql` template). Values are rendered as text in the UI.
* CSV/XLSX exports prefix with `'` any cell starting with `=`, `@`, tab or carriage return, or with `+`/`-` followed by anything other than a number, so spreadsheets do not run it (phone numbers such as `+1 512 555 0100` stay unchanged).
* Enrichment values containing formulas, markup or script URLs are refused.

## Outbound data

Nothing leaves the server unless an administrator enables a source with `sendsPersonalData` and records a legal
basis. Built-in sources and customer files stay local. DNS validation sends only domain names to the configured
resolver. The optional AI source talks only to the local Ollama URL and receives job titles only.

## Audit

All DICE actions (`data.*`, `dnc.*`, `suppression.*`) go into the existing hash-chained `audit_logs`; field-level
history is in `data_field_provenance`; QC decisions in `data_qc_reviews`; screenings in `data_screenings`; job steps in
`data_job_events` — all append-only.

## Organisational responsibilities

Registry subscriptions and refresh schedule (e.g. load the national DNC file monthly), consent records, retention
schedules for source files and records, a data-processing agreement before enabling any external provider, choosing
who holds `dnc.manage`/`dnc.deactivate`, and regular review of the audit trail.
