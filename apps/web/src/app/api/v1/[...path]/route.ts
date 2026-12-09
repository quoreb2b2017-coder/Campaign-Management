import type { NextRequest } from 'next/server';

/**
 * Forwards every /api/v1/* call from the browser to the Leadsmatics API, so the browser only ever talks to this site
 * (one domain, so the sign-in cookie just works).
 *
 * The API address is read at request time from API_INTERNAL_URL, so changing it in Vercel takes effect without a
 * rebuild, and a missing or wrong value produces a clear message instead of a bare 404.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

function apiBase(): string | null {
  const raw = process.env.API_INTERNAL_URL?.trim();
  if (raw) return raw.replace(/\/+$/, '').replace(/\/api\/v1$/, ''); // tolerate a trailing "/" or "/api/v1"
  if (process.env.VERCEL) return null; // on Vercel the API is a separate project: the URL must be set
  return 'http://localhost:4000'; // local development and Docker defaults
}

function problem(status: number, code: string, message: string) {
  return Response.json({ status, code, message }, { status, headers: { 'content-type': 'application/problem+json' } });
}

// Headers that belong to one connection and must not be copied through a proxy.
const DROP_REQUEST = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'accept-encoding', 'upgrade'];
const DROP_RESPONSE = ['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive'];

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const base = apiBase();
  if (!base) {
    return problem(503, 'API_NOT_CONFIGURED', 'The web app does not know where the API is. In Vercel, set API_INTERNAL_URL on the web project to the API project URL, then redeploy.');
  }
  const { path } = await ctx.params;
  const target = `${base}/api/v1/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;

  const headers = new Headers(req.headers);
  for (const h of DROP_REQUEST) headers.delete(h);
  headers.set('x-forwarded-host', req.headers.get('host') ?? '');
  headers.set('x-forwarded-proto', req.nextUrl.protocol.replace(':', ''));

  const hasBody = !['GET', 'HEAD'].includes(req.method);
  let res: Response;
  try {
    res = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: 'manual',
      cache: 'no-store',
      // Stream the upload straight through instead of buffering it.
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit);
  } catch {
    return problem(502, 'API_UNREACHABLE', `Could not reach the API at ${base}. Check that the API project is deployed and API_INTERNAL_URL is right.`);
  }

  // A non-JSON 404 means the address is not a Leadsmatics API at all (e.g. a wrong Vercel URL).
  if (res.status === 404 && !(res.headers.get('content-type') ?? '').includes('json')) {
    return problem(502, 'API_NOT_FOUND', `No Leadsmatics API answered at ${base}. Check API_INTERNAL_URL on the web project (it should be the API project URL, e.g. https://your-api.vercel.app).`);
  }

  const out = new Headers(res.headers);
  for (const h of DROP_RESPONSE) out.delete(h);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE, proxy as HEAD, proxy as OPTIONS };
