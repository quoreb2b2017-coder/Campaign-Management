# Supabase setup

Leadsmatics uses one backend service: **Supabase**. There is no other database, no Redis and no MinIO.

| What | Where in Supabase | Used by |
|---|---|---|
| All tables | Postgres database (`public` schema) | API, worker, migrations, seed |
| Uploaded files (documents, lead imports, delivery files) | Storage, private bucket `leadsmatics` | API (service-role key) |
| Background jobs (lead imports) | The `import_jobs` table, polled with `FOR UPDATE SKIP LOCKED` | API (and the optional worker) |

The API refuses to start if `DATABASE_URL` is not a Supabase host or `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are missing.

## 1. Create the project

supabase.com → New project. Note the **database password** you choose and pick the region closest to your users.

## 2. Fill `.env`

**Database** — press **Connect** in the top bar of the dashboard:

```env
# Transaction pooler, port 6543: used by the running app
DATABASE_URL=postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:6543/postgres
# Session pooler, port 5432: used by migrations and seed
DATABASE_MIGRATION_URL=postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres
DATABASE_POOL_MAX=5
```

- URL-encode special characters in the password: `@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`, `%` → `%25`.
- TLS is always on. `DATABASE_SSL=verify` with `DATABASE_SSL_CA=path/to/prod-ca-2021.crt` also checks the certificate
  (download it from Project Settings → Database → SSL Configuration).
- Keep the pool small; Supabase limits connections per plan.

**Storage** — Project Settings → API (or API Keys):

```env
SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...            # the service_role key, or a new secret key sb_secret_...
SUPABASE_STORAGE_BUCKET=leadsmatics
```

The service-role key stays on the server. The web app never talks to Supabase directly; it only calls our API,
which checks permissions and then reads or writes Supabase. The bucket is created automatically as **private**
when the API starts.

## 3. Create the tables and the first admin

```bash
npm install
npm run build:packages
npm run db:migrate      # runs every migration, then turns on row level security for all public tables
npm run db:seed         # first install only; SEED_ADMIN_PASSWORD must be 12+ characters
```

### Why row level security

Supabase publishes the `public` schema through its Data API to anyone holding the `anon` key. Leadsmatics does not use
that API. `db:migrate` enables RLS on every table with no policies, so the Data API returns nothing, while our API
(which connects as the table owner, `postgres`) keeps full access. It runs after every migration, so new tables are
covered as well.

## 4. Start and check

```bash
cd apps/api && npm run build && npm start
curl http://localhost:4000/api/v1/health
# {"status":"ok","supabase":{"database":"ok","storage":"ok"},...}
```

## Jobs

Imports are saved as rows in `import_jobs` with status `queued`. The API polls that table every `JOBS_POLL_MS`
(default 5 s) and wakes up immediately when a new import is uploaded. To run imports in a separate process, start
`node apps/api/dist/worker.js` and set `JOBS_DISABLED=true` on the API. Several processes can poll at once safely.

## Backups

Supabase takes daily backups on paid plans; point-in-time recovery is an add-on (Project Settings → Add-ons).
For an extra copy, run from any machine with the Postgres client tools:

```bash
pg_dump --no-owner --no-privileges "$DATABASE_MIGRATION_URL" > leadsmatics-$(date +%F).sql
```
