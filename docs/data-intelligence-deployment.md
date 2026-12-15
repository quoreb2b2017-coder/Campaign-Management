# Deploying Data Intelligence (DICE)

DICE ships inside the existing API, worker and web images. Upgrading an installation is: new secrets, migrate,
sync roles, restart.

## 1. New secrets and settings (`.env`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATA_HASH_PEPPER` | **yes** (production refuses to start without it) | — | Key for HMAC hashes of emails/phones in the DNC and suppression vaults. Generate once (`openssl rand -base64 48`), **never change it** after go-live, store it in the password manager |
| `DATA_ENCRYPTION_KEY` | **yes** | — | 32-byte base64 key (`openssl rand -base64 32`) for enrichment provider credentials |
| `DATA_MAX_UPLOAD_MB` | no | 200 | Upload limit for DICE files (nginx allows 210 MB on those paths) |
| `DATA_MAX_XLSX_UNCOMPRESSED_MB` | no | 1024 | Zip-bomb guard for XLSX |
| `DATA_MAX_ROWS_PER_IMPORT` | no | 2,000,000 | Rows read per file; the rest is reported, not imported |
| `DATA_BATCH_SIZE` | no | 1000 | Records per database batch in jobs |
| `DATA_TENANT_CONCURRENCY` | no | 2 | Data jobs one tenant may run at once across all workers |
| `DATA_WORKER_CONCURRENCY` | no | 2 | Data jobs per worker process |
| `WORKER_CONCURRENCY` | no | 2 | Other queues (campaign lead imports) per worker process |
| `DATA_DNS_TIMEOUT_MS`, `DATA_DNS_CONCURRENCY`, `DATA_DNS_CACHE_DAYS` | no | 4000, 20, 7 | DNS validation |
| `DATA_DNS_CANARY_DOMAINS` | no | gmail.com,outlook.com,yahoo.com | Probed before DNS validation; if none resolves, DNS is treated as unavailable. On an air-gapped network set this to domains your internal resolver answers |
| `DATA_DOWNLOAD_TOKEN_MINUTES` | no | 10 | Lifetime of a personal export download link |
| `DATA_EXPORT_RETENTION_DAYS` | no | 7 | Export files are deleted (hourly sweep in the worker) after this |
| `OLLAMA_URL`, `OLLAMA_MODEL` | no | empty, `llama3.1:8b` | Optional local AI title classification. Empty = AI unavailable |

All are wired in `docker-compose.yml` (`x-api-env`) and documented in `.env.example`.

## 2. Upgrade steps (Docker)

```bash
# back up first (see docs/backup-and-restore.md)
docker compose --env-file .env build api web
docker compose --env-file .env run --rm migrate      # applies 0003_dice_core, 0004_dice_sql, 0005_dice_overrides
docker compose --env-file .env run --rm sync-roles   # adds Database Manager, QC Manager and the new permissions
docker compose --env-file .env up -d api worker web nginx
```

* Migrations only add tables, columns, indexes, constraints and triggers; no existing column is dropped or rewritten.
  `0004` enables the `pg_trgm` extension (part of standard PostgreSQL contrib; the official image has it).
* **Behaviour change to plan for:** after `0004`, `DELETE` on `suppressions` is refused by the database. The API's
  existing remove action now deactivates instead, so the UI keeps working; any external script that deleted rows must
  switch to `UPDATE … SET status = 'inactive'`.
* `sync-roles` is idempotent: it creates missing default roles and adds only `data_intelligence.*` and `dnc.*` grants
  to existing system roles. Custom roles are untouched; grant DICE permissions to them in Administration › Roles.
* Give `dnc.manage` / `dnc.deactivate` to the people responsible for compliance (by default only super admins have them).

## 3. Without Docker (development / single server)

```bash
npm ci && npm run build:packages
DATABASE_URL=… npm run db:migrate && DATABASE_URL=… npm run db:sync-roles
npm run build -w @leadsmatics/api && npm run build -w @leadsmatics/web
# API and worker need the same env; the worker is only needed with REDIS_URL
node apps/api/dist/main.js & node apps/api/dist/worker.js &
```

Without `REDIS_URL` jobs run inside the API process — fine for files of a few thousand rows, not for large imports.

## 4. nginx

`deploy/nginx/leadsmatics.conf` adds two locations:

* upload paths (`/api/v1/data-intelligence/imports`, `…/dnc/import`, `…/enrichment/providers/:key/file`,
  `/api/v1/suppressions/import`): `client_max_body_size 210m`, request buffering off, 300 s timeout, and ModSecurity
  request-body inspection off **for these paths only** (CSV cells such as `=HYPERLINK(…)` or SQL-like text are data and
  would trip CRS rules). The API validates these files itself.
* export downloads: response buffering off.

This nginx change has not been exercised in this environment (the Docker stack could not be started here); test an
upload of 100+ MB through nginx in staging before go-live.

## 5. Storage and backups

* Uploaded DICE files go to the existing bucket under `data-imports/`, exports under `data-exports/`. MinIO backups
  already cover the bucket.
* New tables are in the same PostgreSQL database and are covered by pgBackRest and the encrypted Supabase offsite copy.
* Back up `DATA_HASH_PEPPER` and `DATA_ENCRYPTION_KEY` with the other secrets. A restore with a different pepper makes
  every vault entry unmatchable; a different encryption key makes stored provider credentials unreadable (re-enter them).
* Disk: the API writes each upload to the OS temp directory before storing it; allow free space of at least twice
  the largest expected upload in the API container's `/tmp`.

## 6. Capacity

See the benchmark table in `data-intelligence-operations.md`. Scale by adding worker containers
(`docker compose up -d --scale worker=3`) and raising `DATA_TENANT_CONCURRENCY`; PostgreSQL CPU and I/O become the
limit before the workers do.

## 7. Verify after deployment

```bash
# as a super admin
curl -s https://<host>/api/v1/data-intelligence/health -b cookies.txt     # queueMode should be "redis"
```

Then, in the UI: create a project, upload a small CSV, run the pipeline, approve, export and download. On a staging
copy, `node apps/api/dist/scripts/dice-tests.js` runs the full integration and security suite (it creates its own
users, client, campaign and a second tenant, so never run it against production).
