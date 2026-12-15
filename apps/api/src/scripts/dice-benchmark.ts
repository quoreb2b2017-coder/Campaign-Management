/**
 * DICE throughput benchmark through the real HTTP API and worker. Generates a synthetic contact file (clearly
 * labelled benchmark data with reserved .test domains; nothing is sent anywhere), then times each pipeline stage.
 *   BENCH_ROWS=100000 DATABASE_URL=... node dist/scripts/dice-benchmark.js
 * Prints a JSON result with hardware details. Run on a quiet machine; numbers are only valid for that hardware.
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ROWS = Number(process.env.BENCH_ROWS ?? 100_000);
const PASSWORDS = [process.env.E2E_ADMIN_NEW_PASSWORD ?? 'Leadsmatics#Admin2026', process.env.E2E_ADMIN_PASSWORD ?? 'Leadsmatics#2026!'];
const RUN = Date.now().toString(36).slice(-5);

let cookie = '';
async function req(method: string, path: string, body?: unknown): Promise<any> {
  const isForm = body instanceof FormData;
  const res = await fetch(BASE + path, { method, headers: { ...(cookie ? { cookie } : {}), 'x-requested-with': 'leadsmatics', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined });
  const set = res.headers.get('set-cookie');
  if (set?.includes('lm_session=')) cookie = set.split(';')[0];
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status >= 400) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

/** Peak resident memory of the worker/API processes, sampled while a stage runs. */
function rssMb(): number {
  try {
    const pids = execSync("pgrep -f 'node dist/(worker|main).js'").toString().trim().split('\n');
    return Math.max(...pids.map((p) => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? 0) / 1024));
  } catch {
    return 0;
  }
}

async function waitJob(id: string) {
  let peak = 0;
  const t = Date.now();
  for (;;) {
    const j = await req('GET', `/data-intelligence/jobs/${id}`);
    peak = Math.max(peak, rssMb());
    if (['completed', 'failed', 'dead', 'cancelled'].includes(j.status)) {
      if (j.status !== 'completed') throw new Error(`job ${j.type} ${j.status}: ${j.error}`);
      return { seconds: (Date.now() - t) / 1000, processed: j.processed, peakRssMb: Math.round(peak), result: j.result };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

function synthetic(n: number): string {
  const firsts = ['James', 'Maria', 'David', 'Sarah', 'Michael', 'Laura', 'Daniel', 'Emily', 'Robert', 'Olivia', 'Arjun', 'Priya', 'Wei', 'Fatima', 'Lucas'];
  const lasts = ['Carter', 'Nguyen', 'Brooks', 'Patel', 'Reed', 'Foster', 'Hayes', 'Kim', 'Ward', 'Price', 'Sharma', 'Chen', 'Silva', 'Haddad', 'Novak'];
  const titles = ['cio', 'IT Director', 'VP of IT', 'Head of Infrastructure', 'CISO', 'IT MANAGER', 'Network Engineer', '"Director, IT Operations"'];
  const countries = ['USA', 'United States', 'US', 'Canada', 'UK', 'India', 'Germany'];
  const lines = ['First Name,Last Name,Email,Direct Dial,Job Title,Company,Website,Country,City,Employees,Industry'];
  for (let i = 0; i < n; i++) {
    const dup = i % 50 === 0 && i > 0; // ~2% exact duplicates of the previous row
    const k = dup ? i - 1 : i;
    const co = `bench${k % 20000}-${RUN}`;
    const f = firsts[k % firsts.length];
    const l = lasts[(k * 7) % lasts.length];
    const email = i % 97 === 0 ? `bad@@${co}` : `${firsts[k % firsts.length].toLowerCase()}.${lasts[(k * 7) % lasts.length].toLowerCase()}${k}@${co}.test`;
    const phone = `+1 512 ${String(200 + (k % 700)).padStart(3, '0')} ${String(k % 10000).padStart(4, '0')}`;
    lines.push([f, l, email, phone, titles[i % titles.length], `${co} Inc`, `https://www.${co}.test`, countries[i % countries.length], 'austin', '"1,000-5,000"', 'software'].join(','));
  }
  return lines.join('\n');
}

async function main() {
  for (const p of PASSWORDS) {
    try {
      await req('POST', '/auth/login', { email: process.env.E2E_ADMIN_EMAIL ?? 'admin@quoreb2b.com', password: p });
      break;
    } catch {}
  }
  const t0 = Date.now();
  const csv = synthetic(ROWS);
  const genSeconds = (Date.now() - t0) / 1000;
  const proj = await req('POST', '/data-intelligence/projects', { name: `Benchmark ${ROWS} rows ${RUN}` });
  const fd = new FormData();
  fd.append('file', new Blob([csv], { type: 'text/csv' }), `benchmark_${ROWS}.csv`);
  fd.append('projectId', proj.id);
  const tu = Date.now();
  const up = await req('POST', '/data-intelligence/imports', fd);
  const uploadSeconds = (Date.now() - tu) / 1000;
  await req('POST', `/data-intelligence/imports/${up.id}/map`, { mapping: up.mapping });
  const stages: Record<string, unknown> = {};
  stages.import = await waitJob((await req('POST', `/data-intelligence/imports/${up.id}/process`)).id);
  stages.profile = await waitJob((await req('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'profile' })).id);
  stages.cleanse = await waitJob((await req('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'cleanse' })).id);
  stages.validate = await waitJob((await req('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'validate' })).id);
  stages.deduplicate = await waitJob((await req('POST', '/data-intelligence/deduplication/run', { projectId: proj.id })).id);
  stages.screen = await waitJob((await req('POST', '/data-intelligence/screening/run', { projectId: proj.id })).id);
  const out = {
    rows: ROWS,
    fileMb: Math.round((Buffer.byteLength(csv) / 1048576) * 10) / 10,
    generatedInSeconds: genSeconds,
    uploadSeconds,
    stages: Object.fromEntries(Object.entries(stages).map(([k, v]: [string, any]) => [k, { ...v, recordsPerSecond: Math.round(ROWS / v.seconds) }])),
    totalSeconds: Math.round(Object.values(stages).reduce((n: number, s: any) => n + s.seconds, 0) * 10) / 10,
    hardware: { cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 1073741824), platform: `${os.platform()} ${os.release()}`, node: process.version },
    config: { workerConcurrency: process.env.DATA_WORKER_CONCURRENCY ?? '2 (default)', batchSize: process.env.DATA_BATCH_SIZE ?? '1000 (default)', queue: 'Redis + BullMQ, separate worker process', database: 'PostgreSQL 16 on the same machine' },
    projectId: proj.id,
  };
  console.log(JSON.stringify(out, null, 2));
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
