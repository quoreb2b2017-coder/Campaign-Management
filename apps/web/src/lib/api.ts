'use client';

/** Error thrown for any non-2xx API response, carrying the problem-details body. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Array<{ path: string; message: string }>,
    public details?: unknown,
  ) {
    super(message);
  }
}

const BASE = '/api/v1';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-requested-with': 'leadsmatics',
        ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'No internet connection, or the server could not be reached. Check your connection and try again.');
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const d = (typeof data === 'object' ? data : {}) as Record<string, unknown>;
    // No problem-details body: the request never reached the API (it is down or restarting) or a proxy failed.
    if (!d.code) throw new ApiError(res.status, 'UNREACHABLE', friendlyStatus(res.status));
    if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    throw new ApiError(res.status, String(d.code ?? 'ERROR'), String(d.message ?? res.statusText), d.fields as never, d.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(path: string) => request<T>('GET', path),
  post: <T = any>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T = any>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T = any>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T = any>(path: string) => request<T>('DELETE', path),
  upload: <T = any>(path: string, form: FormData) => request<T>('POST', path, form),
};

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

function friendlyStatus(status: number): string {
  if (status === 413) return 'The file is too large to upload.';
  if (status === 429) return 'Too many attempts. Please wait a minute and try again.';
  if (status >= 500) return 'The server is not responding right now. Please try again in a moment.';
  if (status === 404) return 'Not found.';
  return 'Something went wrong. Please try again.';
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.fields?.length) return e.fields.map((f) => `${f.path ? f.path + ': ' : ''}${f.message}`).join('; ');
    if (e.status === 429) return 'Too many attempts. Please wait a minute and try again.';
    if (e.status >= 500 && e.code === 'INTERNAL') return 'Something went wrong on the server. Please try again; if it keeps happening, tell the admin.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong';
}
