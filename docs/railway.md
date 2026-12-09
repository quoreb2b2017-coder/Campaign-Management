# Backend on Railway, frontend on Vercel

The API (NestJS) runs on Railway as an always-on server; the website (Next.js) runs on Vercel and forwards
`/api/v1/*` to the API. Data stays on Supabase.

## 1. API on Railway

1. railway.com → New Project → Deploy from GitHub repo → this repo. Leave Root Directory empty:
   `railway.json` at the repo root sets the build, start command and health check.
2. Settings → Region: **Southeast Asia (Singapore)**, the closest to Supabase `ap-northeast-2`.
3. Variables:

| Name | Value |
|---|---|
| `DATABASE_URL` | Supabase transaction pooler URL (port 6543) with the password |
| `SUPABASE_URL` | `https://PROJECT_REF.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key |
| `SESSION_SECRET` | a new random string, 40+ characters |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `LOGIN_RATE_LIMIT` | `60` (sign-ins arrive through the Vercel site, so they share its IPs) |
| `WEB_ORIGIN` | the Vercel site URL |

Railway sets `PORT` itself. Background jobs (lead imports) run inside this server; no cron is needed.

4. Settings → Networking → **Generate Domain**. Check `https://<domain>/api/v1/health` shows
   `"database":"ok","storage":"ok"`.

## 2. Website on Vercel

Project with Root Directory `apps/web`. Environment variable:

| Name | Value |
|---|---|
| `API_INTERNAL_URL` | the Railway domain, e.g. `https://leadsmatics-api.up.railway.app` |

Redeploy after changing it.

## Limits

Uploads pass through the Vercel site, so one upload can be at most about **4.5 MB**. For bigger lead files, split
them, or host the website on Railway too.
