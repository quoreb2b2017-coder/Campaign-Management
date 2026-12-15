# Data cleansing workflows

## Two kinds of project

| Workflow | Use it for | Ends with |
| --- | --- | --- |
| **Standalone** | Cleansing a supplier or client file | A clean CSV/XLSX export |
| **Campaign** | Data that will be worked in a campaign | Approved records promoted into the campaign as leads at **Sourced** (never assigned) |

A campaign project takes its client from the campaign, so client- and campaign-level suppressions and DNC entries apply.

## Step by step (screens under *Data Intelligence & Cleansing*)

1. **Create a project** (Cleansing Projects → New project). Choose workflow, campaign or client, and rule version.
2. **Upload a file** (project → Upload file, or Data Imports). Accepted: CSV/TSV/TXT (any delimiter; UTF-8,
   UTF-16 with BOM, Windows-1252), XLSX, JSON array, NDJSON. Refused with a clear message: executables, legacy
   `.xls`, macro-enabled workbooks, ZIPs that are not workbooks, ZIP64, compression bombs, empty files, and a file
   identical (SHA-256) to one already imported into the project. The file is stored unchanged in MinIO.
3. **Map columns** (Field Mapping / the import page). Columns are auto-mapped from header aliases; pick a field,
   keep it as a custom field, or ignore it (it stays in the raw row). For XLSX choose the worksheet. At least one
   identifying column is required (email, a phone, LinkedIn, or last name with company). Save the mapping as a
   template to reuse it.
4. **Import.** Rows are streamed in batches; nothing holds the whole file in memory. Each row keeps its raw cells
   byte-for-byte. Rows without an identifier or with more values than columns are imported and flagged.
5. **Profile.** Completeness, distinct and duplicate values, most common values, invalid emails/phones/URLs,
   unrecognised countries, inconsistent country spellings, suspicious names, and **sensitive columns** (government
   IDs, dates of birth, card numbers, bank details, passwords) found by header and by value pattern.
6. **Cleanse & standardise.** For each record, under the project's rule version:
   * whitespace, control characters and zero-width characters removed; placeholder values ("N/A", "null", "none",
     "-", "unknown", "TBD", "#N/A") treated as empty;
   * names proper-cased only when supplied all-upper/all-lower (particles such as van, de, al kept lower case;
     O'Brien, McDonald); reversed or suspicious names ("Test Test", digits, repeated characters) flagged;
   * emails trimmed and lower-cased, syntax checked, disposable/role/free-mail detected, common domain typos
     suggested (never changed);
   * phones parsed with the record's country into E.164 with extension and type; a phone never replaces another;
     country mismatches flagged;
   * country names, ISO codes and aliases to one standard name; US/CA/IN/AU regions; postal-code formats;
   * websites and LinkedIn URLs normalised; company domain derived from website or email (multi-part suffixes such
     as `.co.uk` handled); company names normalised for matching;
   * job titles through the title dictionary, with seniority, department and function; employee size and revenue
     into bands; industry aliases;
   * cities and titles supplied in all-upper/all-lower case proper-cased;
   * cells that look like spreadsheet formulas flagged (and neutralised on export);
   * quality score, grade, verification confidence; open issues replaced with the current set.
7. **Validate (DNS).** Distinct email domains are looked up (MX, then A) with a timeout and concurrency limit and
   cached (positive 7 days, negative 1 day, failed lookups 1 hour). First, well-known canary domains are resolved:
   if none resolves, DNS is considered unavailable, nothing is cached and no domain is marked missing.
8. **Deduplicate** — see `data-deduplication.md`.
9. **Enrich** — see `data-enrichment-providers.md`.
10. **Screen.** Suppression lists (global, client, campaign; email, phone, domain) and the DNC vault. Matches →
    `BLOCKED`; clear → `NEEDS_QC`.
11. **QC review.** Exceptions tab first. Approve, reject (reason required), request correction, escalate, mark
    unresolved. Approval re-screens; blocked and duplicate records are refused for everyone. Batch approval requires
    confirming the number of exceptions in the batch. Field corrections are proposed by reviewers and accepted or
    rejected by a QC approver; accepted values become overrides with provenance.
12. **Export** (standalone) or **Promote** (campaign). Both re-screen. Exports contain only clear rows.
    Promotion creates/updates the account (fill empty only), the contact (fill empty only) and a lead at **Sourced**
    with `source = quore_database`; the existing verification and allocation steps then apply unchanged.

Every step is a background job you can leave; re-running a step is safe (it recomputes from the source values).

## What never happens

* A supplied value is overwritten (database trigger refuses changes to `raw` and `source`).
* An uncertain duplicate is merged without a reviewer.
* An enriched value replaces an existing one without an approval.
* A DNC or suppressed record is approved, exported, promoted, assigned, called or delivered.
* An email is called "deliverable" or a phone "active" — statuses say exactly what was checked.

## Corrections after QC

A reviewer can propose a correction at any time before export/promotion. Exported, promoted and merged records are
locked. To change an exported record, correct it and export again; the earlier export keeps its SHA-256 in the history.
