# Operating Data Intelligence

## Daily checks

* **Overview** — pending QC, blocked records, throughput.
* **Processing History** — filter `failed` and `dead`; open a job for its events and error; Retry resumes from the
  checkpoint.
* **DNC vault** — pending removal requests need a second approver.
* `GET /api/v1/data-intelligence/health` — `queueMode` must be `redis` in production; `oldestQueuedAt` should be recent.

## Routine tasks

| Task | How |
| --- | --- |
| Load a registry or client DNC file | DNC vault → Import list (choose scope, source, jurisdiction, default country). Re-importing the same numbers is harmless (duplicates are counted, not added) |
| Record a removal from DNC | Request removal (reason) → a different person with `dnc.deactivate` approves |
| Add suppressions | Audience & Database → Suppression vault (email, domain or phone; global, client or campaign) |
| Change scoring or thresholds | Rules & Configuration → save as new version → move projects to it (project PATCH) → re-run cleansing |
| Add an enrichment file | Data Enrichment → Add source (customer file) → Load file |
| Clean up | Archive finished projects (read-only). Export files are deleted automatically after the retention period |
| New installation or upgrade | `migrate`, then `sync-roles` (see `data-intelligence-deployment.md`) |

## Benchmarks (measured)

Measured with `npm run benchmark -w @leadsmatics/api` (`apps/api/src/scripts/dice-benchmark.ts`) through the real
HTTP API, Redis/BullMQ and a separate worker process, on synthetic benchmark data (reserved `.test` domains, ~2 %
exact duplicates, ~1 % invalid emails, repeated first/last names across companies, mixed countries).

Hardware: **2 vCPU Intel Xeon @ 2.10 GHz, 8 GB RAM, one disk; PostgreSQL 16, Redis, API and worker on the same
machine**; `DATA_BATCH_SIZE=1000`, `DATA_WORKER_CONCURRENCY=2`; DNS unavailable in the test environment (the validate
stage therefore measures the canary probe plus the re-score pass, not live MX lookups).

| Stage | 100,000 rows: time · records/s · peak RSS | 500,000 rows: time · records/s · peak RSS |
| --- | --- | --- |
| Import (parse + store) | 24 s · 4,097 · 490 MB | 116 s · 4,295 · 865 MB |
| Profile | 32 s · 3,121 · 490 MB | 114 s · 4,371 · 863 MB |
| Cleanse & standardise | 48 s · 2,065 · 561 MB | 158 s · 3,159 · 387 MB |
| Validate (DNS unavailable → canary + re-score) | 49 s · 2,037 · 566 MB | 180 s · 2,775 · 391 MB |
| Deduplicate | 48 s · 2,082 · 890 MB | 457 s · 1,095 · 2,327 MB |
| Suppression & DNC screening | 31 s · 3,205 · 945 MB | 145 s · 3,443 · 1,531 MB |
| **All stages** | **233 s** (≈ 429 records/s end to end) | **1171 s** (≈ 427 records/s end to end) |

Files: 16.3 MB and 81.7 MB CSV; upload took 0.3 s and 1.7 s. Deduplication scored 574,722 / 2,587,249 candidate pairs and wrote 13,706 / 133,430 groups (1,958 / 9,793 exact). Raw JSON results: `docs/benchmarks/dice-100k.json`, `dice-500k.json`.

Storage measured afterwards: `data_records` used about 5.2 KB per record including indexes (8.5 GB for 1.7 million records across all test projects).

"Peak RSS" is the larger of the API and worker processes while the stage ran.

What the numbers mean and do not mean:

* They are for this small machine with everything co-located. A production server with more cores, PostgreSQL on its
  own disk and 2–3 worker containers will be faster; measure there with the same script before promising throughput.
* Deduplication time depends on how many candidate pairs the data produces. The synthetic data repeats a few names
  across companies, which is a heavy case; varied real names produce fewer pairs.
* Live DNS validation is bounded by the resolver: distinct domains ÷ `DATA_DNS_CONCURRENCY` × lookup time, cached
  for 7 days afterwards.
* 1,000,000 rows: not measured here (see Known limitations). Import, profile, cleanse, validate and screen are
  batch-streamed and their throughput held between 100k and 500k rows. (Peak RSS of the screening stage includes heap
  the same worker process kept after deduplication; Node returns memory to the OS lazily.)
  **Deduplication holds candidate pairs in memory** in the worker: 0.9 GB at 100k rows and 2.3 GB at 500k rows on this
  heavy synthetic data. For files of 1M rows or more on an 8 GB server, split the file or run deduplication on a
  worker with more memory.

## Known limitations

* **External enrichment APIs** (ZoomInfo, Apollo, Clearbit, Lusha…) are not implemented: no vendor adapter exists, and
  the system refuses to enable such a source. Built-in sources, customer files, manual research and local AI work.
* **Email deliverability** is never verified at mailbox level (no SMTP probing); statuses stop at domain/MX.
  **Phone activity** is not verified (no HLR/carrier lookup); statuses stop at numbering-plan validity.
* **Docker/nginx not exercised here:** the Docker stack could not be started in the build environment, so the compose
  changes, the nginx upload location (210 MB, ModSecurity body inspection off on upload paths) and MinIO streaming were
  not tested end-to-end. The S3 storage code path (`putFile`/`getStream` with MinIO) is untested; local-disk storage
  was used for every test. Test an upload and an export download through nginx + MinIO in staging.
* **1M-row benchmark** not run (time limits of the build environment); 100k and 500k were.
* **Legacy `.xls`**, Google Sheets links and encodings other than UTF-8/UTF-16/Windows-1252 are not supported; save as
  XLSX or UTF-8 CSV.
* Region standardisation covers US, Canada, India and Australia; other countries keep the supplied region text.
* The duplicate review screen shows up to 10 groups per page; very large candidate sets (tens of thousands of groups)
  are workable through filtering by band but not through bulk actions.
* Screening counts in a job result reflect the last attempt only when a job was retried mid-way.
* WorkTrack integration is a separate track and is not part of this module.

## Monitoring hints

* Alert when a data job is `dead`, or `queued` for more than 30 minutes.
* Watch PostgreSQL disk: each record stores raw, source, standardised and current values — about 5 KB per record with
  indexes, so a 500k-row project needs roughly 2.5 GB, plus issues, screenings and provenance.
* Watch the API container's `/tmp` during large uploads.
