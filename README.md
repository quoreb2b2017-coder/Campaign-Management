# Leadsmatics

Campaign management, distribution and lead-operations platform for **Quore B2B Marketing LLC**.
A standalone application (its own users, roles, database and sign-in; nothing shared with WorkTrack),
hosted on-premise, with an encrypted offsite backup copy in Supabase Storage.

```
Advertiser → End client (brand) & IO → Campaign (type, qualification model, spec, assets, questions, delivery format) → Approval → Live
   → Allocation to teams / agents → Calling & SDR qualification → QA → Final validation
   → Delivery batch (client's exact file format) → Client acceptance / rejection → Finance
```

## What's in the box

| Area | Built |
|---|---|
| **Shell** | Collapsible sidebar grouped by module, permission-aware (each role sees only its modules), command palette (Ctrl+K) searching campaigns/leads/clients, notifications, profile |
| **Dashboards** | Role-aware dashboard: KPI tiles, daily production chart, leads by stage, live-campaign pacing & health; agents get "My day" (queue, callbacks, rework, calls, approvals); a workspace block shows the queues this person can act on |
| **Admin panel** | Users (create, roles, teams, designation, effective access, deactivate, reset password, unlock), Roles & permissions (17 default roles including QA Manager and Data QC Analyst, compare, permission matrix with scopes: own / team / campaign / global), Departments, Teams, Access review, Audit log with hash-chain verification, Settings (including data-QC separation of duties) |
| **Advertisers & Brands** | Advertisers / direct clients (contacts, billing, commercial terms, insertion orders), shared end-client (brand) directory, advertiser and end-client reports |
| **Campaigns** | 9-step creation wizard (autosaved draft) with internal campaign ID and advertiser reference, admin-managed campaign types and qualification models, per-campaign suppression switches, lifecycle (draft → approval → live → paused → completed/cancelled) with go-live checklist and four-eyes approval, campaign team assignment (QA, validation, database, email, calling), versioned specs, assets, qualification questions, activity timeline, clone |
| **Data Intelligence** | Imports, mapping, standardisation, validation, deduplication, enrichment, suppression and DNC screening, QC with assigned reviewers and separation of duties, quality reports, and promotion into campaigns |
| **Distribution** | Allocation plans by team/agent (quantity or %, largest-remainder split), over-target exceptions with approval, assignment and reassignment (team leaders limited to their team) |
| **Audience** | CSV/XLSX import with header auto-mapping and preview, verification (format, free-mail, duplicates, suppression, contact fatigue), suppression vault (hashed emails and domains) |
| **Telemarketing & SDR** | Prioritised queue (rework → due callbacks → priority), call workspace with keyboard dispositions 1–9, calling-window warning, qualification questions, corrections, call history, frozen submissions |
| **QA & Validation** | Separate queues and reviewers; 14-point QA checklist, approve / rework / reject / escalate; final validation with automated checks; original submission is read-only |
| **Client delivery** | Delivery formats per client (column mapping, transforms, mandatory fields, versioning, test file), eligibility gate, batches (CSV/XLSX, formula-injection safe), release, void, client feedback per lead |
| **Leads** | Lead list with stage filters, lead passport (versions, events, calls, QA, validation, delivery history), PII masking by permission |
| **Reports & Finance** | Productivity, quality (rejection reasons, QA outcomes), campaign financials (CPL, revenue, accepted vs target) behind commercial permissions |
| **Documents** | Versioned document library with approval, sensitive contracts/SOWs behind a separate permission |
| **Security** | argon2 passwords, lockout, forced first-login password change, HTTP-only session cookie + CSRF header, optional Keycloak SSO (OIDC, MFA in realm), rate limits, helmet, RFC 9457 errors, append-only hash-chained audit, record-level scopes, field masking |

## Repository layout

```
leadsmatics/
├── apps/
│   ├── api/                 NestJS 11 API (modular monolith) + BullMQ worker
│   │   └── src/
│   │       ├── common/      auth guard, permissions & scopes, db, http errors, storage, jobs
│   │       ├── modules/     auth, admin, clients, end clients, catalogue, campaigns, data intelligence, documents, leads, distribution, work, delivery, insights
│   │       ├── scripts/     e2e.ts — full workflow test against a running API
│   │       ├── main.ts      HTTP server (prefix /api/v1)
│   │       └── worker.ts    background jobs (imports, verification, delivery files, notifications)
│   └── web/                 Next.js 15 (App Router) front end
│       └── src/
│           ├── app/(app)/   every screen: dashboard, campaigns, clients, distribution, audience, leads,
│           │                telemarketing, qa, validation, delivery, reports, finance, documents, admin, profile
│           ├── components/  app shell (sidebar, topbar, palette), data table, charts, forms, ui primitives
│           └── lib/         api client, auth context (useCan / useScope), navigation, formatting
├── packages/
│   ├── contracts/           shared enums, permission catalogue + default roles, zod schemas, field catalogue
│   ├── rules/               pure business rules (lifecycle, lead workflow, allocation, delivery, metrics) + tests
│   └── db/                  Drizzle schema, SQL migrations, migrate & seed scripts
├── deploy/
│   ├── docker/              api, web and postgres (with pgBackRest) images
│   ├── nginx/               TLS + ModSecurity/OWASP CRS edge config
│   ├── backup/              pgBackRest config, backup / offsite-sync / restore-test scripts, crontab
│   ├── keycloak/            realm import for optional SSO
│   └── postgres/init/       first-boot SQL
├── docs/                    architecture, deployment, backup & restore, API, roles, roadmap
├── docker-compose.yml       app containers (api, web, nginx); data lives on Supabase
└── .env.example             every setting, documented
```

## Run it locally (development)

Requirements: Node 20+ (22 recommended) and a Supabase project. There is no local database, Redis or file
storage: the database, uploaded files (Supabase Storage, private bucket) and the import job queue all live in
Supabase. Fill `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in
`.env` first; see [docs/database.md](docs/database.md).

```bash
npm install
npm run build:packages                                 # contracts, rules, db
npm run db:migrate                                     # creates the tables on Supabase, locks the Data API (RLS)
npm run db:seed                                        # roles, departments, delivery templates, campaign catalogue, first admin
npm run db:sync-roles                                  # after an upgrade: new permissions and catalogue rows

# terminal 1: API on :4000 (also processes import jobs)
cd apps/api && npm run build && npm start
# terminal 2: web on :3000 (proxies /api/v1 to the API)
cd apps/web && npm run dev
```

Check the connection: http://localhost:4000/api/v1/health shows `database` and `storage` as `ok`.

Open http://localhost:3000 and sign in as `admin@quoreb2b.com` with the seed password; you'll be asked to
choose a new one. Defaults for development live in `apps/api/src/config.ts`; in production every secret
must come from the environment.

### Tests

```bash
npm test -w @leadsmatics/rules                         # business-rule unit tests
cd apps/api && LOGIN_RATE_LIMIT=200 node dist/main.js &  # then:
E2E_ADMIN_PASSWORD='your-admin-password' npm run e2e -w @leadsmatics/api
```

The e2e script creates a full cast of users (one per role), a client, IO and campaign, takes it live,
allocates and assigns work, imports and verifies contacts, makes calls, submits, runs QA rework and
approval, final validation, builds a delivery batch in the client's format, releases it and records
client feedback — checking permissions and scopes at every step (63 checks). If the admin still has
the seed password, the script changes it to `E2E_ADMIN_NEW_PASSWORD`. Run it against a test database only:
it leaves demo users and data behind.

## Deploy on-premise

See **[docs/deployment.md](docs/deployment.md)**. In short, on an Ubuntu 24.04 server with Docker:

```bash
cp .env.example .env && nano .env                      # fill every value
docker compose --env-file .env build
docker compose --env-file .env up -d
docker compose --env-file .env run --rm migrate
docker compose --env-file .env run --rm seed           # first install only
docker compose --env-file .env exec -u postgres postgres pgbackrest --stanza=leadsmatics stanza-create
```

Backups and the Supabase offsite copy: **[docs/backup-and-restore.md](docs/backup-and-restore.md)**.

## Not built yet (next phases)

Dialler/telephony integration (click-to-call, automatic recording references), client portal, email
sending and verification provider integrations, Active Directory / LDAP user sync, a configurable rule
engine for custom QA/validation checks, invoicing exports to accounting. See [docs/roadmap.md](docs/roadmap.md).
