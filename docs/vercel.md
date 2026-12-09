# Deploy on Vercel

Two Vercel projects from the same Git repository. Data stays on Supabase.

| Project | Root Directory | What it is |
|---|---|---|
| `leadsmatics-api` | `apps/api` | NestJS API as one Vercel function (`api/index.js`) |
| `leadsmatics-web` | `apps/web` | Next.js app; `/api/v1/*` is proxied to the API project |

The browser only talks to the web project, so the login cookie stays on one domain.

## 1. Push the code to GitHub

`.env` and `.local/` are git-ignored: secrets never go to GitHub.

## 2. API project (create this first)

Vercel → Add New → Project → import the repo → **Root Directory: `apps/api`**. Build settings come from `apps/api/vercel.json`.

Environment variables (Production):

| Name | Value |
|---|---|
| `DATABASE_URL` | Supabase → Connect → **Transaction pooler** (port 6543), with the password |
| `SUPABASE_URL` | `https://PROJECT_REF.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key |
| `SESSION_SECRET` | a new random string, 40+ characters (not the development one) |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `WEB_ORIGIN` | the web project URL, e.g. `https://leadsmatics-web.vercel.app` |
| `LOGIN_RATE_LIMIT` | `60` (all sign-ins reach the API through the web project's proxy, so they share one IP; per-account lockout still stops password guessing) |
| `MAX_UPLOAD_MB` | `4` (Vercel limits a request body to 4.5 MB) |
| `DATABASE_POOL_MAX` | `3` (each function instance opens its own pool; optional, 3 is the Vercel default) |
| `CRON_SECRET` | a random string; Vercel Cron sends it to `/api/v1/jobs/run` |
| `NODEJS_HELPERS` | `0` (lets Express read request bodies and uploads itself) |

Deploy, then open `https://<api-project>.vercel.app/api/v1/health`. It must show `"database":"ok","storage":"ok"`.

## 3. Web project

Add another project from the same repo → **Root Directory: `apps/web`**.

| Name | Value |
|---|---|
| `API_INTERNAL_URL` | the API project URL, e.g. `https://leadsmatics-api.vercel.app` (no trailing slash) |

`/api/v1/*` on the web site is forwarded to that URL by `apps/web/src/app/api/v1/[...path]/route.ts`. If sign-in
shows "The web app does not know where the API is" or "No Leadsmatics API answered at …", the variable is missing
or points to the wrong project: fix it under Settings → Environment Variables and **redeploy** the web project.

Deploy and open the web URL. Sign in with `SEED_ADMIN_EMAIL` and the seed password. Change it later in Profile; admins set other users' passwords in Administration → Users.

## Tables and the first admin

Run once from your computer, with `DATABASE_URL` in `.env` (or run `supabase/schema.sql` in the SQL Editor first):

```bash
npm run supabase:setup     # tables (skips ones that exist) + first admin
```

## How background jobs run on Vercel

Lead imports are rows in `import_jobs`. After an upload the API processes the import in the same function, kept alive
with `waitUntil` (up to `maxDuration`, 300 s). Checking an import's status also restarts a waiting job. As a safety net,
Vercel Cron calls `/api/v1/jobs/run` daily (Hobby plans allow one run a day; on Pro you can make it every few minutes in
`apps/api/vercel.json`).

## Limits to know

- Uploads and downloads through the API are capped at about **4.5 MB** per request on Vercel (lead files, documents,
  delivery files). Bigger lead files: split them, or run the API on a server instead.
- The rate limiter counts per function instance, so it is looser than on a single server.
