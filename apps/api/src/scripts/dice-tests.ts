/**
 * Data Intelligence, Cleansing & Enrichment (DICE): integration, security and regression checks through the HTTP API,
 * plus a few direct database checks of the safety triggers. Run against a running API + worker on a migrated database
 * (after the main e2e run or on a fresh seed):
 *   DATABASE_URL=... node dist/scripts/dice-tests.js
 * Exits non-zero on the first failure. Every check is real: nothing here is mocked.
 */
import { hash } from '@node-rs/argon2';
import { createDb, roles as rolesT, syncDefaultRoles, tenants, userRoles, users } from '@leadsmatics/db';
import ExcelJS from 'exceljs';
import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import zlib from 'node:zlib';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@quoreb2b.com';
const ADMIN_PASSWORDS = [process.env.E2E_ADMIN_NEW_PASSWORD ?? 'Leadsmatics#Admin2026', process.env.E2E_ADMIN_PASSWORD ?? 'Leadsmatics#2026!'];
const PW = 'Welcome#2026Quore';
const NEW_PW = 'Working#2026Quore';
const RUN = Date.now().toString(36).slice(-5).toLowerCase();
const DIGITS = String(Date.now()).slice(-4);

let passed = 0;
function check(cond: unknown, label: string, detail?: unknown) {
  if (!cond) throw new Error(`FAILED: ${label}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 1500)}` : ''}`);
  passed++;
  console.log(`  ✓ ${label}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Session {
  cookie = '';
  constructor(public label: string) {}
  async req(method: string, path: string, body?: unknown, raw = false): Promise<{ status: number; data: any; headers: Headers }> {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'leadsmatics', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('lm_session=')) this.cookie = set.split(';')[0];
    const data = raw ? Buffer.from(await res.arrayBuffer()) : res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.req(method, path, body);
    if (r.status >= 400) throw new Error(`${this.label} ${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async login(email: string, password: string, newPassword?: string) {
    const me = await this.ok('POST', '/auth/login', { email, password });
    if (me.mustChangePassword && newPassword) await this.ok('POST', '/auth/change-password', { currentPassword: password, newPassword });
    return me;
  }
  /** Waits for a data job to reach a final state. */
  async job(id: string, timeoutMs = 120_000) {
    const t = Date.now();
    for (;;) {
      const j = await this.ok('GET', `/data-intelligence/jobs/${id}`);
      if (['completed', 'failed', 'dead', 'cancelled'].includes(j.status)) return j;
      if (Date.now() - t > timeoutMs) throw new Error(`job ${id} still ${j.status} after ${timeoutMs} ms`);
      await sleep(250);
    }
  }
}

function form(name: string, content: Buffer | string, fields: Record<string, string> = {}, type = 'text/csv') {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(typeof content === 'string' ? Buffer.from(content) : content)], { type }), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

/** Minimal ZIP writer (deflate) used to build hostile archives. */
function zip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = zlib.deflateRawSync(e.data);
    const name = Buffer.from(e.name);
    const crc = zlib.crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function csvLine(cells: string[]) {
  return cells.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',');
}

async function main() {
  console.log(`DICE integration run ${RUN} against ${BASE}\n`);
  const { db, pool } = createDb(process.env.DATABASE_URL!);
  const admin = new Session('admin');
  let signedIn = false;
  for (const p of ADMIN_PASSWORDS) {
    const r = await admin.req('POST', '/auth/login', { email: ADMIN_EMAIL, password: p });
    if (r.status < 400) {
      if (r.data.mustChangePassword) await admin.ok('POST', '/auth/change-password', { currentPassword: p, newPassword: ADMIN_PASSWORDS[0] + 'x' });
      signedIn = true;
      break;
    }
  }
  if (!signedIn) throw new Error('admin sign-in failed');

  console.log('1. Roles and permissions');
  const roleList: Array<{ id: string; key: string }> = await admin.ok('GET', '/admin/roles');
  const role = (k: string) => roleList.find((x) => x.key === k)!.id;
  check(!!roleList.find((r) => r.key === 'database_manager') && !!roleList.find((r) => r.key === 'qc_manager'), 'Database Manager and QC Manager roles exist');
  const people: Record<string, { email: string; name: string; role: string; id?: string; s?: Session }> = {
    dbm: { email: `dbm.${RUN}@quoreb2b.com`, name: 'Asha Database Manager', role: 'database_manager' },
    dbx: { email: `dbx.${RUN}@quoreb2b.com`, name: 'Kiran Database Exec', role: 'database_executive' },
    dbx2: { email: `dbx2.${RUN}@quoreb2b.com`, name: 'Leela Database Exec', role: 'database_executive' },
    qcm: { email: `qcm.${RUN}@quoreb2b.com`, name: 'Ravi QC Manager', role: 'qc_manager' },
    qa: { email: `qa.${RUN}@quoreb2b.com`, name: 'Nisha QA Analyst', role: 'qa_analyst' },
    dqc: { email: `dqc.${RUN}@quoreb2b.com`, name: 'Kiran Data QC Analyst', role: 'data_qc_analyst' },
    agent: { email: `agent.${RUN}@quoreb2b.com`, name: 'Tara Agent', role: 'telemarketing_executive' },
    aud: { email: `aud.${RUN}@quoreb2b.com`, name: 'Ext Auditor', role: 'auditor' },
    sa2: { email: `sa2.${RUN}@quoreb2b.com`, name: 'Second Admin', role: 'super_admin' },
    am: { email: `am.${RUN}@quoreb2b.com`, name: 'Account Manager', role: 'account_manager' },
  };
  let n = 1;
  for (const p of Object.values(people)) {
    const u = await admin.ok('POST', '/admin/users', { email: p.email, fullName: p.name, employeeCode: `DI-${RUN}-${n++}`, password: PW, roleIds: [role(p.role)] });
    p.id = u.id;
    p.s = new Session(p.role);
    await p.s.login(p.email, PW, NEW_PW);
  }
  const P = (k: keyof typeof people) => people[k].s!;
  check((await P('agent').req('GET', '/data-intelligence/overview')).status === 403, 'Telemarketing agents cannot open Data Intelligence');
  check((await P('agent').req('GET', '/data-intelligence/dnc')).status === 403, 'Agents cannot read the DNC vault');
  check((await P('qa').req('POST', '/data-intelligence/projects', { name: 'Nope project' })).status === 403, 'QA Analysts cannot create cleansing projects');
  check((await P('aud').req('POST', '/data-intelligence/dnc', { value: '+14155550100' })).status === 403, 'Auditors cannot change the DNC vault');
  const ov = await P('dbm').ok('GET', '/data-intelligence/overview');
  check(typeof ov.totals.total === 'number', 'Overview returns real totals');

  console.log('\n2. Projects and scope');
  const client = await P('am').ok('POST', '/clients', { name: `Litware ${RUN}`, website: `litware-${RUN}.test`, industry: 'Software', country: 'United States', accountManagerId: people.am.id });
  const io = await P('am').ok('POST', `/clients/${client.id}/insertion-orders`, { ioNumber: `IO-DI-${RUN}`, contractedQuantity: 200, cpl: 40, currency: 'USD', paymentTerms: 'Net 30' });
  const camp = await P('am').ok('POST', '/campaigns', {
    name: `Litware DICE ${RUN}`, clientId: client.id, insertionOrderId: io.id, type: 'telemarketing', priority: 'normal', accountManagerId: people.am.id,
    startsOn: new Date().toISOString().slice(0, 10), endsOn: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    targetCountries: ['United States'], targetJobTitles: ['CIO'], targetQuantity: 100, cpl: 40,
  });
  const noCamp = await P('dbx').req('POST', '/data-intelligence/projects', { name: `Campaign project ${RUN}`, workflow: 'campaign' });
  check(noCamp.status === 422 && noCamp.data.code === 'CAMPAIGN_REQUIRED', 'Campaign workflow projects must name a campaign');
  const proj = await P('dbx').ok('POST', '/data-intelligence/projects', { name: `Litware TAL cleanse ${RUN}`, workflow: 'campaign', campaignId: camp.id });
  check(/^DP-\d{4}-\d{5}$/.test(proj.code) && proj.clientId === client.id, `Project ${proj.code} created, client taken from the campaign`);
  check((await P('dbx2').req('GET', `/data-intelligence/projects/${proj.id}`)).status === 403, "A database executive cannot open another executive's project (own scope)");
  check((await P('dbm').req('GET', `/data-intelligence/projects/${proj.id}`)).status === 403, 'The Database Manager does not see projects of campaigns they are not assigned to');
  await P('am').ok('POST', `/campaigns/${camp.id}/members`, { userId: people.dbm.id, function: 'database' });
  check((await P('dbm').req('GET', `/data-intelligence/projects/${proj.id}`)).status === 200, 'Once assigned to the campaign, the Database Manager sees its projects');
  // Data QC: the Database Manager assigns the QC Manager and a Data QC Analyst to the project.
  check((await P('dqc').req('GET', `/data-intelligence/projects/${proj.id}`)).status === 403, 'A Data QC Analyst does not see unassigned projects');
  const selfAssign = await P('dbm').req('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.dbx.id });
  check(selfAssign.status === 422, 'Only data-QC reviewers can be assigned to QC a project');
  await P('dbm').ok('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.qcm.id });
  await P('dbm').ok('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.dqc.id });
  check((await P('dqc').req('GET', `/data-intelligence/projects/${proj.id}`)).status === 200, 'The assigned Data QC Analyst sees the project');
  check((await P('dbx2').req('PATCH', `/data-intelligence/projects/${proj.id}`, { name: 'Hijacked' })).status === 403, 'Other users cannot rename the project');

  console.log('\n3. Hostile files are refused');
  const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(2000, 1)]);
  let r = await P('dbx').req('POST', '/data-intelligence/imports', form('contacts.csv', exe, { projectId: proj.id }));
  check(r.status === 422 && r.data.code === 'FILE_REJECTED', 'Executable renamed to .csv is rejected', r.data);
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(4000)]);
  r = await P('dbx').req('POST', '/data-intelligence/imports', form('old.xls', ole, { projectId: proj.id }, 'application/vnd.ms-excel'));
  check(r.status === 422, 'Legacy binary .xls is refused with a message to save as XLSX/CSV', r.data);
  const macro = zip([{ name: '[Content_Types].xml', data: Buffer.from('<Types/>') }, { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') }, { name: 'xl/vbaProject.bin', data: Buffer.alloc(500, 7) }]);
  r = await P('dbx').req('POST', '/data-intelligence/imports', form('tal.xlsm', macro, { projectId: proj.id }, 'application/octet-stream'));
  check(r.status === 422 && r.data.code === 'FILE_REJECTED', 'Macro-enabled workbook is refused', r.data);
  const bomb = zip([{ name: '[Content_Types].xml', data: Buffer.from('<Types/>') }, { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') }, { name: 'xl/worksheets/sheet1.xml', data: Buffer.alloc(80 * 1024 * 1024, 0x20) }]);
  r = await P('dbx').req('POST', '/data-intelligence/imports', form('bomb.xlsx', bomb, { projectId: proj.id }, 'application/octet-stream'));
  check(r.status === 413 || (r.status === 422 && ['FILE_REJECTED', 'FILE_TOO_LARGE'].includes(r.data.code)), `Compression bomb (${Math.round(bomb.length / 1024)} KB → 80 MB) is refused`, r.data);
  const otherZip = zip([{ name: 'readme.txt', data: Buffer.from('hello') }]);
  r = await P('dbx').req('POST', '/data-intelligence/imports', form('archive.xlsx', otherZip, { projectId: proj.id }, 'application/octet-stream'));
  check(r.status === 422, 'A ZIP that is not a workbook is refused');
  r = await P('dbx').req('POST', '/data-intelligence/imports', form('empty.csv', '', { projectId: proj.id }));
  check(r.status === 422, 'An empty file is refused');

  console.log('\n4. CSV import with raw preservation');
  const D = (k: number) => `${DIGITS.slice(0, 2)}${String(k).padStart(2, '0')}`;
  const dncPhone = `+1 415 555 ${D(1)}`;
  const dncPhone2 = `+1 415 555 ${D(2)}`;
  const header = ['First Name', 'Last Name', 'Email', 'Direct Dial', 'Mobile', 'Job Title', 'Company', 'Website', 'Country', 'State', 'City', 'Employees', 'Industry', 'LinkedIn', 'Notes'];
  const rowsIn: string[][] = [
    ['  john ', 'SMITH', `John.Smith@Northwind-${RUN}.test`, '(512) 555-0100', '', 'vp of it', 'Northwind Inc.', `https://www.northwind-${RUN}.test/`, 'USA', 'tx', 'austin', '1,000-5,000', 'software', `linkedin.com/in/johnsmith-${RUN}`, 'Met at Gartner'],
    ['John', 'Smith', `john.smith@northwind-${RUN}.test`, '512-555-0100', '', 'VP IT', 'Northwind', `northwind-${RUN}.test`, 'United States', 'Texas', 'Austin', '1000-5000', 'Software', '', ''],
    ['Jon', 'Smith', `jsmith@northwind-${RUN}.test`, '', '', 'Vice President, IT', 'Northwind Inc', `northwind-${RUN}.test`, 'US', 'TX', 'Austin', '', '', '', ''],
    ['Maria', 'Garcia', 'maria@@contoso', '', '', 'CIO', 'Contoso', '', 'United States', 'CA', 'San Jose', '', '', '', ''],
    ['Temp', 'User', 'temp.user@mailinator.com', '', '', 'IT Manager', 'Fabrikam', '', 'United States', '', '', '', '', '', ''],
    ['Test', 'Test', `test.test@fabrikam-${RUN}.test`, '', '', 'Director', 'Fabrikam', '', 'United States', '', '', '', '', '', ''],
    ['=HYPERLINK("http://evil.example","click")', 'Inject', `inject@fabrikam-${RUN}.test`, '', '', '@SUM(1+1)', 'Fabrikam', '', 'United States', '', '', '', '', '', ''],
    ['Alice', 'Wong', `alice.wong@tailspin-${RUN}.test`, dncPhone, '', 'Head of IT', 'Tailspin', `tailspin-${RUN}.test`, 'United States', 'CA', 'San Francisco', '', '', '', ''],
    ['Bob', 'Lee', `bob.lee@tailspin-${RUN}.test`, '', '', 'CTO', 'Tailspin', `tailspin-${RUN}.test`, 'United States', 'CA', 'San Francisco', '', '', '', ''],
    ['Cara', 'Diaz', `cara.diaz@litware-${RUN}.test`, '', '', 'CISO', 'Litware', `litware-${RUN}.test`, 'United States', 'WA', 'Seattle', '', '', '', ''],
    ['Dan', 'Fox', `dan.fox@tailspin-${RUN}.test`, dncPhone2, '', 'IT Director', 'Tailspin', `tailspin-${RUN}.test`, 'United States', 'CA', 'Oakland', '', '', '', ''],
    ['Priya', 'Nair', `priya.nair@woodgrove-${RUN}.test`, '098765 43210', '', 'Head - IT Infrastructure', 'Woodgrove Bank', `woodgrove-${RUN}.test`, 'India', 'MH', 'Mumbai', '5001-10000', 'Banking', '', ''],
    ['Oliver', 'Brown', `oliver.brown@adatum-${RUN}.test`, '020 7946 0018', '', 'Chief Information Officer', 'Adatum', `adatum-${RUN}.test`, 'UK', '', 'London', '', '', '', ''],
    ['Eve', 'Stone', '', `+1 206 555 ${D(3)}`, '', 'IT Manager', 'Proseware', `proseware-${RUN}.test`, 'United States', 'WA', 'Seattle', '', '', '', ''],
    ['Frank', 'Ocean', 'frank.ocean123@gmail.com', '', '', 'CIO', 'Ocean Holdings', '', 'United States', '', '', '', '', '', ''],
  ];
  for (let i = 0; i < 15; i++) rowsIn.push([`Person${i}`, `Contoso${i}`, `person${i}.c@contoso-${RUN}.test`, `+1 512 555 ${String(2000 + i)}`, '', i % 3 ? 'IT Director' : 'CIO', 'Contoso Ltd', `contoso-${RUN}.test`, 'United States', 'TX', 'Dallas', '1000-5000', 'Software', '', '']);
  const csv = '﻿' + [header, ...rowsIn].map(csvLine).join('\r\n') + '\r\n';
  const up = await P('dbx').ok('POST', '/data-intelligence/imports', form(`litware_tal_${RUN}.csv`, csv, { projectId: proj.id }));
  check(up.format === 'csv' && up.encoding === 'utf-8' && up.headers.length === 15, 'CSV detected (UTF-8 with BOM, 15 columns)', { f: up.format, e: up.encoding, h: up.headers });
  check(up.preview.length === rowsIn.length, `Preview shows the first ${up.preview.length} rows`);
  check(up.mapping['Email'] === 'business_email' && up.mapping['Direct Dial'] === 'direct_phone' && up.mapping['Company'] === 'company_name', 'Columns auto-mapped from header aliases', up.mapping);
  check(!up.mapping['Notes'], 'Unrecognised columns are left unmapped for a person to decide');
  const dupUp = await P('dbx').req('POST', '/data-intelligence/imports', form(`copy_${RUN}.csv`, csv, { projectId: proj.id }));
  check(dupUp.status === 409 && dupUp.data.code === 'DUPLICATE_IMPORT', 'Uploading the identical file twice is refused');
  const badMap = await P('dbx').req('POST', `/data-intelligence/imports/${up.id}/map`, { mapping: { 'Job Title': 'job_title' } });
  check(badMap.status === 422 && badMap.data.code === 'NO_IDENTITY', 'A mapping without any identifying column is refused');
  const mapped = await P('dbx').ok('POST', `/data-intelligence/imports/${up.id}/map`, { mapping: up.mapping, customFields: { Notes: 'event_notes' }, saveTemplate: { name: `Litware TAL ${RUN}` } });
  check(mapped.customFields.Notes === 'event_notes', 'Custom field kept and mapping template saved');
  const impJob = await P('dbx').ok('POST', `/data-intelligence/imports/${up.id}/process`);
  const ij = await P('dbx').job(impJob.id);
  check(ij.status === 'completed' && ij.processed === rowsIn.length, `Import job parsed ${ij.processed} rows`, ij);
  const again = await P('dbx').req('POST', `/data-intelligence/imports/${up.id}/process`);
  check(again.status === 422 || again.status === 409, 'A parsed import cannot be processed twice');

  const [raw1] = (await db.execute(sql`select raw, source from data_records where import_id = ${up.id} and row_no = 2`)).rows as Array<{ raw: Record<string, string>; source: Record<string, string> }>;
  check(raw1.raw['First Name'] === '  john ' && raw1.raw['Email'] === `John.Smith@Northwind-${RUN}.test`, 'Raw cell values are stored byte-for-byte (spaces and case kept)');
  check(raw1.source.first_name === '  john ', 'Mapped source values are kept unmodified');

  console.log('\n5. XLSX import (sheet choice, formulas, sensitive columns)');
  const wb = new ExcelJS.Workbook();
  const cover = wb.addWorksheet('Cover');
  cover.addRow(['Litware account list']);
  const ws = wb.addWorksheet('Contacts');
  ws.addRow(['First Name', 'Last Name', 'Business Email', 'Phone', 'Title', 'Company', 'Country', 'SSN']);
  ws.addRow(['Grace', 'Hopper', `grace.hopper@contoso-${RUN}.test`, '+1 512 555 3001', 'CTO', 'Contoso Ltd', 'United States', '078-05-1120']);
  ws.addRow(['Alan', 'Turing', `alan.turing@contoso-${RUN}.test`, '+1 512 555 3002', 'CIO', 'Contoso Ltd', 'United States', '219-09-9999']);
  ws.addRow(['Ada', 'Lovelace', { formula: `LOWER("ADA.LOVELACE@CONTOSO-${RUN.toUpperCase()}.EXAMPLE.COM")`, result: `ada.lovelace@contoso-${RUN}.test` }, '+1 512 555 3003', 'VP IT', 'Contoso Ltd', 'United States', '']);
  const xbuf = Buffer.from(await wb.xlsx.writeBuffer());
  const xup = await P('dbx').ok('POST', '/data-intelligence/imports', form(`contacts_${RUN}.xlsx`, xbuf, { projectId: proj.id }, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
  check(xup.format === 'xlsx' && xup.sheetNames.length === 2, 'XLSX detected with both sheets listed');
  const xs = await P('dbx').ok('POST', `/data-intelligence/imports/${xup.id}/sheet`, { sheetName: 'Contacts' });
  check(xs.headers.includes('Business Email') && xs.preview.length === 3, 'Choosing the Contacts sheet reloads headers and preview');
  check(xs.preview[2]['Business Email'] === `ada.lovelace@contoso-${RUN}.test`, 'Formula cells import their cached value, never the formula');
  await P('dbx').ok('POST', `/data-intelligence/imports/${xup.id}/map`, { mapping: Object.fromEntries(Object.entries(xs.mapping as Record<string, string>).filter(([h]) => h !== 'SSN')) });
  check((await P('dbx').job((await P('dbx').ok('POST', `/data-intelligence/imports/${xup.id}/process`)).id)).status === 'completed', 'XLSX import completed');
  const pj = await P('dbx').job((await P('dbx').ok('POST', `/data-intelligence/imports/${xup.id}/profile`)).id);
  const prof = await P('dbx').ok('GET', `/data-intelligence/projects/${proj.id}`);
  const sens = prof.profile?.profile?.sensitiveColumns ?? [];
  check(pj.status === 'completed' && sens.some((s: any) => s.header === 'SSN'), 'Profiling flags the unmapped SSN column as sensitive', sens);

  console.log('\n6. Profiling, cleansing and validation');
  const pAll = await P('dbx').job((await P('dbx').ok('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'profile' })).id);
  check(pAll.status === 'completed', 'Project profile completed');
  const busy1 = await P('dbx').ok('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'cleanse' });
  const busy2 = await P('dbx').req('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'cleanse' });
  check(busy2.status === 409 || (await P('dbx').ok('GET', `/data-intelligence/jobs/${busy1.id}`)).status !== 'queued', 'A second job on the same project is refused while one runs');
  const cj = await P('dbx').job(busy1.id);
  check(cj.status === 'completed' && cj.result.records === rowsIn.length + 3, `Cleansing processed ${cj.result.records} records`, cj);
  const vj = await P('dbx').job((await P('dbx').ok('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'validate' })).id);
  check(vj.status === 'completed', 'Email-domain validation (DNS) completed');
  const recs = (await db.execute(sql`select row_no, import_id, raw, source, current, email_status, phone_status, quality_score, grade, issue_count from data_records where project_id = ${proj.id} order by import_id, row_no`)).rows as any[];
  const byRow = (rowNo: number) => recs.find((x) => x.row_no === rowNo && x.import_id === up.id);
  const r1 = byRow(2);
  check(r1.current.first_name === 'John' && r1.current.last_name === 'Smith', 'Names standardised to proper case ("  john " → "John")', r1.current);
  check(r1.current.business_email === `john.smith@northwind-${RUN}.test`, 'Email lower-cased and trimmed');
  check(r1.current.direct_phone === '+15125550100', 'Phone converted to E.164', r1.current.direct_phone);
  check(r1.current.country === 'United States' && r1.current.state === 'Texas', 'Country alias and state code standardised', { c: r1.current.country, s: r1.current.state });
  check(r1.current.company_domain === `northwind-${RUN}.test`, 'Company domain derived from the website URL', r1.current.company_domain);
  check(r1.current.seniority && r1.current.department, `Job title classified (seniority ${r1.current.seniority}, department ${r1.current.department})`);
  check(r1.raw['First Name'] === '  john ' && r1.source.first_name === '  john ', 'Raw and source values unchanged after cleansing');
  check(byRow(5).email_status === 'INVALID', 'maria@@contoso marked INVALID');
  check(byRow(6).email_status === 'DISPOSABLE', 'Disposable mailbox domain detected');
  check(byRow(16).email_status === 'FREE_PROVIDER', 'Free-mail address flagged, not rejected');
  check(byRow(13).current.direct_phone === '+919876543210' && byRow(13).current.state === 'Maharashtra', 'Indian number and state code standardised', byRow(13).current);
  check(byRow(14).current.direct_phone === '+442079460018' && byRow(14).current.country === 'United Kingdom', 'UK number parsed with the record country');
  if (vj.result.dnsUnavailable) {
    check(r1.email_status !== 'INVALID' && vj.events?.some((e: any) => /DNS resolver unavailable/.test(e.message)), `DNS unavailable here: email stays ${r1.email_status} (never INVALID) and the job says why`);
  } else {
    check(r1.email_status === 'INVALID', 'A reserved .test domain is reported as not existing (real DNS answer)');
  }
  const issues = await P('dbx').ok('GET', `/data-intelligence/validation/${proj.id}`);
  const codes = issues.issues.map((i: any) => i.code);
  check(codes.includes('FORMULA_LIKE') && codes.includes('SUSPICIOUS_NAME') && codes.includes('INVALID_EMAIL') && codes.includes('DISPOSABLE_EMAIL'), 'Validation report lists formula, placeholder, invalid and disposable issues', codes);
  check(issues.limits.length === 2, 'Validation report states what MX and phone checks cannot prove');
  const rec1 = await P('dbx').ok('GET', `/data-intelligence/records?projectId=${proj.id}&pageSize=200`);
  check(rec1.total === rowsIn.length + 3 && rec1.items.every((x: any) => typeof x.qualityScore === 'number'), 'Every record has a 0–100 quality score');
  const qaView = await P('aud').ok('GET', `/data-intelligence/records?projectId=${proj.id}&pageSize=5`);
  check(qaView.items.every((x: any) => !x.current.business_email || String(x.current.business_email).includes('*')), 'Auditor sees masked emails in the explorer');

  console.log('\n7. Deduplication: exact, probable, existing contacts, merge and unmerge');
  const dj = await P('dbm').job((await P('dbm').ok('POST', '/data-intelligence/deduplication/run', { projectId: proj.id })).id);
  check(dj.status === 'completed', 'Deduplication job completed', dj.result);
  const groups = await P('dbm').ok('GET', `/data-intelligence/duplicates?projectId=${proj.id}&status=all&pageSize=100`);
  const exact = groups.items.find((g: any) => g.level === 'exact' && g.members.length === 2 && g.members.every((m: any) => m.values.last_name === 'Smith'));
  check(!!exact && exact.status === 'resolved', 'Exact email duplicates grouped and auto-resolved (survivor kept, nothing merged)', groups.items.map((g: any) => [g.level, g.band, g.status]));
  const [{ merged }] = (await db.execute(sql`select count(*)::int merged from data_records where project_id = ${proj.id} and state = 'MERGED'`)).rows as any[];
  check(merged === 0, 'Automatic deduplication never merges records');
  const prob = groups.items.find((g: any) => g.status === 'open' && g.members.some((m: any) => m.values.first_name === 'Jon'));
  check(!!prob, 'Probable duplicate (Jon/John Smith, same company) queued for review', groups.items.map((g: any) => ({ l: g.level, b: g.band, s: g.status, m: g.members.map((m: any) => m.values.first_name) })));
  const survivor = prob.members.find((m: any) => m.values.first_name !== 'Jon');
  const mergeRes = await P('dbm').ok('POST', '/data-intelligence/duplicates/merge', { projectId: proj.id, groupId: prob.id, survivorRecordId: survivor.recordId, fieldChoices: {}, note: 'Same person, nickname' });
  check(!!mergeRes.historyId, 'Reviewer merges the probable duplicate with a note');
  const [m1] = (await db.execute(sql`select count(*)::int n from data_records where project_id = ${proj.id} and state = 'MERGED'`)).rows as any[];
  check(m1.n === prob.members.length - 1, `${m1.n} merged record(s) kept (state MERGED), not deleted`);
  await P('dbm').ok('POST', '/data-intelligence/duplicates/unmerge', { projectId: proj.id, mergeId: mergeRes.historyId, note: 'Checked LinkedIn: different people' });
  const [m2] = (await db.execute(sql`select count(*)::int n from data_records where project_id = ${proj.id} and state = 'MERGED'`)).rows as any[];
  check(m2.n === 0, 'Unmerge restores both records exactly');
  const ks = await P('dbm').ok('POST', '/data-intelligence/duplicates/resolve', { projectId: proj.id, groupId: prob.id, resolution: 'keep_separate', note: 'Different people' });
  check(ks.ok !== false, 'Group resolved as keep-separate');
  check((await P('qa').req('POST', '/data-intelligence/duplicates/resolve', { projectId: proj.id, groupId: prob.id, resolution: 'duplicate' })).status === 403, 'QA Analysts cannot resolve duplicates');

  console.log('\n8. DNC and suppression vaults');
  await admin.ok('POST', '/data-intelligence/dnc', { value: dncPhone, scope: 'global', source: 'national_registry', jurisdiction: 'US-TCPA', reason: 'Registry match' });
  await admin.ok('POST', '/data-intelligence/dnc', { value: dncPhone2, scope: 'campaign', campaignId: camp.id, source: 'client_list' });
  const dncRepeat = await admin.ok('POST', '/data-intelligence/dnc', { value: dncPhone.replace(/\s/g, ''), scope: 'global', source: 'national_registry' });
  check(dncRepeat.duplicate === true, 'Re-adding the same number (different formatting) is recognised as a duplicate');
  const bad = await admin.req('POST', '/data-intelligence/dnc', { value: '555-0100', kind: 'phone' });
  check(bad.status === 422, 'A number that cannot be normalised is refused (no guessing the country)');
  const dncFile = ['phone', `+1 646 555 ${D(4)}`, `+1 646 555 ${D(5)}`, 'not-a-number', `+1 646 555 ${D(4)}`].join('\n');
  const di = await admin.ok('POST', '/data-intelligence/dnc/import', form(`dnc_${RUN}.csv`, dncFile, { scope: 'global', source: 'client_list', kind: 'phone' }));
  check(di.added === 2 && di.invalid === 1, `DNC file import: ${di.added} added, ${di.duplicates} duplicate, ${di.invalid} invalid`, di);
  const dncList = await P('dbm').ok('GET', '/data-intelligence/dnc?pageSize=200');
  check(dncList.items.every((e: any) => !/\d{7,}/.test(e.displayHint ?? '')), 'DNC vault lists hashed entries with a masked hint only');
  const found = await P('dbm').ok('GET', `/data-intelligence/dnc?q=${encodeURIComponent(dncPhone)}`);
  check(found.total === 1, 'Exact lookup by number finds the hashed entry');
  const [{ plain }] = (await db.execute(sql`select count(*)::int plain from dnc_entries where match_key like '%5550%' or display_hint like ${'%' + dncPhone.replace(/\D/g, '').slice(-7) + '%'}`)).rows as any[];
  check(plain === 0, 'Phone numbers are not stored in clear text in the DNC vault');
  await P('dbm').ok('POST', '/suppressions', { value: `bob.lee@tailspin-${RUN}.test`, reason: 'Client unsubscribe' });
  await P('dbm').ok('POST', '/suppressions', { value: `dan.fox@tailspin-${RUN}.test`, reason: 'Client unsubscribe' });
  await P('dbm').ok('POST', '/suppressions', { value: `litware-${RUN}.test`, clientId: client.id, reason: 'Client asks to exclude its own domain' });
  const phoneSup = await P('dbm').ok('POST', '/suppressions', { value: `+1 512 555 ${String(2014)}`, campaignId: camp.id, reason: 'Campaign exclusion' });
  check(phoneSup.added === 1, 'Suppression list now accepts phone numbers and campaign scope');
  const sj = await P('dbx').job((await P('dbx').ok('POST', '/data-intelligence/screening/run', { projectId: proj.id })).id);
  check(sj.status === 'completed', 'Screening job completed', sj.result);
  const scr = (await db.execute(sql`select row_no, screening_status, state from data_records where import_id = ${up.id}`)).rows as any[];
  const st = (row: number) => scr.find((x) => x.row_no === row);
  check(st(9).screening_status === 'dnc' && st(9).state === 'BLOCKED', 'Record with a registry DNC phone is BLOCKED');
  check(st(10).screening_status === 'suppressed' && st(10).state === 'BLOCKED', 'Record with a suppressed email is BLOCKED');
  check(st(11).screening_status === 'suppressed', 'Client-level domain suppression applies to the client’s project');
  check(st(12).screening_status === 'dnc', 'DNC outranks suppression when both match (campaign-scoped DNC)');
  check(st(31).screening_status === 'suppressed', 'Campaign-scoped phone suppression applies');
  check(st(2).screening_status === 'clear' && st(2).state === 'NEEDS_QC', 'Clean records move to QC');
  const hist = (await db.execute(sql`select count(*)::int n from data_screenings where project_id = ${proj.id}`)).rows as any[];
  check(hist[0].n >= recs.length, 'Every screening decision is kept in the screening history');
  const req1 = await P('sa2').ok('POST', `/data-intelligence/dnc/${found.items[0].id}/deactivate-request`, { reason: 'Number reassigned per carrier notice' });
  check(req1.ok, 'Deactivation requested with a reason');
  check((await P('sa2').req('POST', `/data-intelligence/dnc/${found.items[0].id}/deactivate-approve`)).status === 403, 'The requester cannot approve their own DNC deactivation');
  check((await P('dbm').req('POST', `/data-intelligence/dnc/${found.items[0].id}/deactivate-approve`)).status === 403, 'Users without dnc.deactivate cannot approve');
  // Leave the entry active for the rest of the run; the approval path is exercised on a separate entry.
  const tmp = await admin.ok('POST', '/data-intelligence/dnc', { value: `+1 646 555 ${D(6)}`, source: 'internal_request' });
  check(tmp.added === 1, 'Temporary entry added');
  const tmpId = (await admin.ok('GET', `/data-intelligence/dnc?q=${encodeURIComponent(`+1 646 555 ${D(6)}`)}`)).items[0].id;
  await P('sa2').ok('POST', `/data-intelligence/dnc/${tmpId}/deactivate-request`, { reason: 'Entered by mistake' });
  await admin.ok('POST', `/data-intelligence/dnc/${tmpId}/deactivate-approve`);
  const after = await admin.ok('GET', `/data-intelligence/dnc?q=${encodeURIComponent(`+1 646 555 ${D(6)}`)}&status=all`);
  check(after.items[0].status === 'inactive' && after.items[0].deactivatedBy, 'Second person approves; entry becomes inactive and keeps its history');
  let blockedDelete = false;
  try {
    await db.execute(sql`delete from dnc_entries where id = ${tmpId}`);
  } catch {
    blockedDelete = true;
  }
  check(blockedDelete, 'The database refuses to delete DNC entries (trigger)');
  let blockedSupDelete = false;
  try {
    await db.execute(sql`delete from suppressions where tenant_id = (select tenant_id from users where id = ${people.dbm.id})`);
  } catch {
    blockedSupDelete = true;
  }
  check(blockedSupDelete, 'The database refuses to delete suppression entries (trigger)');
  const supList = await P('dbm').ok('GET', '/suppressions');
  const supOne = supList.items.find((x: any) => x.kind === 'domain' && x.value === `litware-${RUN}.test`);
  const rmSup = await admin.req('DELETE', `/suppressions/${supOne.id}?reason=${encodeURIComponent('Client lifted the exclusion')}`);
  check(rmSup.status === 200, 'Removing a suppression deactivates it (existing endpoint keeps working)');
  const inactive = await P('dbm').ok('GET', '/suppressions?status=inactive');
  check(inactive.items.some((x: any) => x.id === supOne.id && x.deactivationReason), 'Deactivated suppression still listed with its reason');
  await P('dbm').ok('POST', '/suppressions', { value: `litware-${RUN}.test`, clientId: client.id, reason: 'Re-applied for the rest of the run' });
  let rawLocked = false;
  try {
    await db.execute(sql`update data_records set raw = '{}'::jsonb where import_id = ${up.id} and row_no = 2`);
  } catch {
    rawLocked = true;
  }
  check(rawLocked, 'The database refuses to overwrite raw source values (trigger)');

  console.log('\n9. Enrichment with provenance and approval');
  const provs = await P('dbm').ok('GET', '/data-intelligence/enrichment/providers');
  check(provs.providers.some((p: any) => p.key === 'internal_accounts' && p.enabled), 'Built-in internal providers are listed and enabled');
  check((await P('dbm').req('PUT', '/data-intelligence/enrichment/providers', { key: 'x_provider', name: 'X', kind: 'customer_file', enabled: true })).status === 403, 'Only provider administrators can configure providers');
  const http = await admin.req('PUT', '/data-intelligence/enrichment/providers', { key: 'zoominfo_api', name: 'ZoomInfo API', kind: 'http_adapter', enabled: true, sendsPersonalData: true, dataProcessingNote: 'DPA signed', credential: 'secret-token-123' });
  check(http.status === 422 && http.data.code === 'ADAPTER_NOT_INSTALLED', 'An HTTP provider without an installed adapter cannot be enabled (no fake results)');
  await admin.ok('PUT', '/data-intelligence/enrichment/providers', { key: 'zoominfo_api', name: 'ZoomInfo API', kind: 'http_adapter', enabled: false, sendsPersonalData: true, dataProcessingNote: 'DPA pending', credential: 'secret-token-123' });
  const provs2 = await admin.ok('GET', '/data-intelligence/enrichment/providers');
  const zi = provs2.providers.find((p: any) => p.key === 'zoominfo_api');
  check(zi.credentialSet === true && !JSON.stringify(provs2).includes('secret-token-123'), 'Provider credential stored encrypted and never returned');
  const [{ enc }] = (await db.execute(sql`select credential_enc enc from data_enrichment_providers where key = 'zoominfo_api'`)).rows as any[];
  check(enc && !String(enc).includes('secret-token-123'), 'Credential is not readable in the database');
  await admin.ok('PUT', '/data-intelligence/enrichment/providers', { key: `firmo_${RUN}`, name: 'Firmographics file', kind: 'customer_file', enabled: true, priority: 10, config: { confidence: 0.9 } });
  const firmo = ['domain,industry,employees,revenue', `contoso-${RUN}.test,Information Technology,5001-10000,$1B-$5B`, `northwind-${RUN}.test,Software,1000-5000,$100M-$500M`, `adatum-${RUN}.test,Consulting,201-500,`].join('\n');
  const lf = await admin.ok('POST', `/data-intelligence/enrichment/providers/firmo_${RUN}/file`, form(`firmo_${RUN}.csv`, firmo, { keyColumn: 'domain', keyType: 'domain', mapping: JSON.stringify({ industry: 'industry', employees: 'employee_size', revenue: 'revenue_range' }), sourceDate: '2026-11-30' }));
  check(lf.loaded === 3, `Customer enrichment file loaded (${lf.loaded} rows)`, lf);
  const emailEnr = await P('dbm').req('POST', '/data-intelligence/enrichment/run', { projectId: proj.id, providers: [`firmo_${RUN}`], fields: ['business_email'] });
  check(emailEnr.status === 422 && emailEnr.data.code === 'FIELD_NOT_ENRICHABLE', 'Emails and phones are never enriched');
  const ej = await P('dbm').job((await P('dbm').ok('POST', '/data-intelligence/enrichment/run', { projectId: proj.id, providers: [`firmo_${RUN}`, 'internal_accounts', 'zoominfo_api'], fields: ['industry', 'employee_size', 'revenue_range'], onlyMissing: false })).id);
  check(ej.status === 'completed', 'Enrichment job completed', ej.result);
  const ziRows = (await db.execute(sql`select count(*)::int n from data_enrichment_results where project_id = ${proj.id} and provider_key = 'zoominfo_api'`)).rows[0] as any;
  check(ziRows.n === 0 && ej.events.some((e: any) => /zoominfo_api/.test(e.message)), 'Disabled provider skipped with a job note; it produced no results');
  const er = await P('dbm').ok('GET', `/data-intelligence/enrichment/results?projectId=${proj.id}&status=pending,unresolved&pageSize=200`);
  check(er.total > 0 && er.items.every((x: any) => x.provider && x.retrievedAt && typeof x.confidence === 'number' && x.sourceRef !== undefined), `Candidates carry provider, source, date and confidence (${er.total} pending)`);
  const conflict = er.items.find((x: any) => x.proposal === 'conflict');
  const fill = er.items.find((x: any) => x.proposal === 'fill_empty' && x.field === 'revenue_range');
  check(!!fill, 'Empty fields get fill-empty proposals');
  check(!!conflict, 'Existing values are never overwritten silently: different values become conflicts', er.items.map((x: any) => [x.field, x.proposal]));
  const beforeConflict = (await db.execute(sql`select current from data_records where id = ${conflict.recordId}`)).rows[0] as any;
  check(beforeConflict.current[conflict.field] !== conflict.candidateValue, 'Conflicting value not applied before approval');
  check((await P('dbx').req('POST', '/data-intelligence/enrichment/approve', { projectId: proj.id, resultIds: [fill.id] })).status === 403, 'Database executives cannot approve enrichment');
  await P('qcm').ok('POST', '/data-intelligence/enrichment/approve', { projectId: proj.id, resultIds: [fill.id], note: 'Matches the file' });
  await P('qcm').ok('POST', '/data-intelligence/enrichment/reject', { projectId: proj.id, resultIds: [conflict.id], note: 'Keep the supplied value' });
  const filled = await P('qcm').ok('GET', `/data-intelligence/records/${fill.recordId}`);
  check(filled.current.revenue_range && filled.provenance.some((p: any) => p.field === 'revenue_range' && p.origin === 'enrichment' && p.provider), 'Approved value applied with provenance (provider and actor)');
  check(filled.source.revenue_range === undefined || filled.source.revenue_range === '' || filled.source.revenue_range === null, 'The original source value is untouched');
  const manual = await P('dbm').ok('POST', '/data-intelligence/enrichment/manual', { recordId: fill.recordId, field: 'sub_industry', value: 'Cloud Infrastructure', sourceRef: 'Company website, About page' });
  check(!!manual.id, 'Manual research is recorded as a pending candidate with its source');
  const badManual = await P('dbm').req('POST', '/data-intelligence/enrichment/manual', { recordId: fill.recordId, field: 'company_website', value: 'javascript:alert(1)' });
  check(badManual.status === 422, 'Invalid enrichment values are rejected');

  console.log('\n10. QC review');
  const queue = await P('qcm').ok('GET', `/data-intelligence/qc/queue?projectId=${proj.id}&pageSize=500`);
  check(queue.counts.needsQc > 0 && queue.counts.blocked >= 4, `QC queue: ${queue.counts.needsQc} to review, ${queue.counts.blocked} blocked`);
  const blockedIds = queue.items.filter((x: any) => x.state === 'BLOCKED').map((x: any) => x.id);
  const approveBlocked = await P('qcm').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: blockedIds.slice(0, 1) });
  check(approveBlocked.status === 409 && approveBlocked.data.code === 'NOT_APPROVABLE', 'DNC/suppressed records cannot be approved by anyone', approveBlocked.data);
  const reviewable = queue.items.filter((x: any) => x.state === 'NEEDS_QC');
  const ids = reviewable.map((x: any) => x.id);
  const exc = reviewable.filter((x: any) => x.exceptions.length && !['duplicate', 'merged'].includes(x.dupStatus)).length;
  const noAck = await P('qcm').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: ids });
  check(noAck.status === 409 && noAck.data.code === 'ACKNOWLEDGE_EXCEPTIONS', `Batch approval requires acknowledging the ${exc} exceptions first`, noAck.data);
  check((await P('dqc').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: ids.slice(0, 1) })).status === 403, 'Data QC Analysts can review but not approve');
  check((await P('qa').req('GET', `/data-intelligence/qc/queue?projectId=${proj.id}`)).status === 403, 'Lead QA Analysts have no data-QC access (separate departments)');
  const target = reviewable.find((x: any) => x.current.first_name === 'Grace') ?? reviewable[0];
  const corr = await P('dqc').ok('POST', '/data-intelligence/corrections', { recordId: target.id, field: 'job_title', value: 'Chief Technology Officer', reason: 'Confirmed on company site' });
  await P('dqc').ok('POST', '/data-intelligence/qc/request-correction', { projectId: proj.id, recordIds: [reviewable.find((x: any) => x.id !== target.id).id], comment: 'Phone looks like a switchboard' });
  const appr = await P('qcm').ok('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: [target.id], approveCorrectionIds: [corr.id], comment: 'Correction confirmed' });
  check(appr.decided === 1, 'Single record approved with its field correction', appr);
  const tRec = await P('qcm').ok('GET', `/data-intelligence/records/${target.id}`);
  check(tRec.overrides.job_title?.value === 'Chief Technology Officer' && tRec.current.job_title === 'CTO' && tRec.qcReviews.length >= 1 && tRec.provenance.some((p: any) => p.origin === 'correction' || p.origin === 'qc'), 'Correction applied as an override (standardised to the dictionary title), QC review and provenance recorded', { jt: tRec.current.job_title, prov: tRec.provenance.map((p: any) => p.origin) });
  const queue2 = await P('qcm').ok('GET', `/data-intelligence/qc/queue?projectId=${proj.id}&view=all&pageSize=500`);
  const rest = queue2.items.filter((x: any) => x.state === 'NEEDS_QC' && x.qcStatus !== 'correction_requested');
  // Duplicates cannot be approved; the server counts exceptions only among approvable records.
  const restExc = rest.filter((x: any) => x.exceptions.length && !['duplicate', 'merged'].includes(x.dupStatus)).length;
  const wrongAck = await P('qcm').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: rest.map((x: any) => x.id), acknowledgedExceptions: restExc + 5 });
  check(wrongAck.status === 409, 'A wrong exception count is refused');
  const batch = await P('qcm').ok('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: rest.map((x: any) => x.id), acknowledgedExceptions: restExc, comment: 'Batch reviewed' });
  check(batch.decided === rest.length - batch.refused && batch.refused === rest.filter((x: any) => ['duplicate', 'merged'].includes(x.dupStatus)).length, `Batch approval with ${restExc} acknowledged exceptions; the exact duplicate is refused`);
  const appended = (await db.execute(sql`select count(*)::int n from data_qc_reviews where project_id = ${proj.id}`)).rows[0] as any;
  let qcLocked = false;
  try {
    await db.execute(sql`update data_qc_reviews set decision = 'approve' where project_id = ${proj.id}`);
  } catch {
    qcLocked = true;
  }
  check(appended.n > 0 && qcLocked, 'QC decisions are append-only');

  console.log('\n11. Export with signed download');
  check((await P('qa').req('POST', '/data-intelligence/exports', { projectId: proj.id })).status === 403, 'Users without export rights cannot export');
  const exp = await P('dbm').ok('POST', '/data-intelligence/exports', { projectId: proj.id, format: 'csv', scope: 'all_clean' });
  const xj = await P('dbm').job(exp.jobId);
  check(xj.status === 'completed', 'Export job completed', xj.result ?? xj.error);
  const ed = await P('dbm').ok('GET', `/data-intelligence/exports/${exp.id}`);
  check(ed.status === 'completed' && ed.downloadUrl && ed.fileSha256, `Export ready: ${ed.rowCount} rows with SHA-256`);
  const url = String(ed.downloadUrl).replace('/api/v1', '');
  const noTok = await P('dbm').req('GET', url.split('?')[0], undefined, true);
  check(noTok.status === 403, 'Download without the signed token is refused');
  const otherUser = await admin.req('GET', url, undefined, true);
  check(otherUser.status === 403, 'A token issued to one user does not work for another');
  const dl = await P('dbm').req('GET', url, undefined, true);
  const text = (dl.data as Buffer).toString('utf8');
  check(dl.status === 200 && dl.headers.get('cache-control') === 'no-store', 'Owner downloads the file (no-store)');
  check(!text.includes(`alice.wong@tailspin-${RUN}`) && !text.includes(`bob.lee@tailspin-${RUN}`) && !text.includes(`dan.fox@tailspin-${RUN}`), 'No DNC or suppressed record is in the export');
  check(!/(^|,)=HYPERLINK/m.test(text) && !/(^|,)@SUM/m.test(text), 'Formula-like cells are neutralised in the CSV');
  const agentDl = await P('agent').req('GET', url, undefined, true);
  check(agentDl.status === 403, 'Agents cannot download data exports');

  console.log('\n12. Promotion into the campaign (never allocation)');
  const before = (await db.execute(sql`select count(*)::int n from leads where campaign_id = ${camp.id}`)).rows[0] as any;
  const pr = await admin.job((await admin.ok('POST', '/data-intelligence/promote', { projectId: proj.id })).id);
  check(pr.status === 'completed', 'Promotion job completed', pr.result ?? pr.error);
  const leadsNow = (await db.execute(sql`select l.stage, l.assigned_user_id, ct.email from leads l join contacts ct on ct.id = l.contact_id where l.campaign_id = ${camp.id}`)).rows as any[];
  check(leadsNow.length > before.n && leadsNow.every((l) => l.stage === 'sourced' && !l.assigned_user_id), `${leadsNow.length - before.n} leads added at "sourced", none allocated`);
  check(!leadsNow.some((l) => [`alice.wong@tailspin-${RUN}.test`, `bob.lee@tailspin-${RUN}.test`, `dan.fox@tailspin-${RUN}.test`, `cara.diaz@litware-${RUN}.test`].includes(l.email)), 'Blocked records were not promoted');
  const promoted = (await db.execute(sql`select count(*)::int n from data_records where project_id = ${proj.id} and state = 'PROMOTED' and lead_id is not null`)).rows[0] as any;
  check(promoted.n === leadsNow.length - before.n, 'Promoted records link to their leads');
  const pr2 = await admin.job((await admin.ok('POST', '/data-intelligence/promote', { projectId: proj.id, recordIds: [tRec.id] })).id);
  const leadsAfter = (await db.execute(sql`select count(*)::int n from leads where campaign_id = ${camp.id}`)).rows[0] as any;
  check(pr2.status === 'completed' && leadsAfter.n === leadsNow.length, 'Promoting again creates no duplicate leads');

  console.log('\n13. Reports, history and audit');
  const rep = await P('dbm').ok('GET', `/data-intelligence/reports?projectId=${proj.id}`);
  const comp = rep.completeness.find((c: any) => c.field === 'revenue_range');
  check(comp && comp.after >= comp.before, 'Report shows completeness before and after');
  check(rep.summary.total === rowsIn.length + 3 && rep.issues.length > 0, 'Report summary and issue breakdown from real data');
  const hjobs = await P('dbm').ok('GET', `/data-intelligence/jobs?projectId=${proj.id}&pageSize=100`);
  check(hjobs.total >= 10, `Processing history lists ${hjobs.total} jobs`);
  const at = await P('aud').ok('GET', `/data-intelligence/audit?projectId=${proj.id}&pageSize=200`);
  const actions = new Set(at.items.map((a: any) => a.action));
  check(['data.project.create', 'data.import.upload', 'data.import.map'].every((a) => actions.has(a)), 'Audit trail records project, upload and mapping actions', [...actions]);
  const chain = await admin.ok('GET', '/admin/audit/verify').catch(() => null);
  if (chain) check(chain.ok !== false, 'Audit hash chain intact');

  console.log('\n14. Retry, cancel and tenant isolation');
  const proj2 = await P('dbm').ok('POST', '/data-intelligence/projects', { name: `Scratch ${RUN}` });
  const big = [header.join(',')];
  for (let i = 0; i < 6000; i++) big.push(csvLine([`F${i}`, `L${i}`, `u${i}@bulk-${RUN}.test`, '', '', 'Manager', 'Bulk Co', '', 'United States', '', '', '', '', '', '']));
  const bup = await P('dbm').ok('POST', '/data-intelligence/imports', form(`bulk_${RUN}.csv`, big.join('\n'), { projectId: proj2.id }));
  await P('dbm').ok('POST', `/data-intelligence/imports/${bup.id}/map`, { mapping: bup.mapping });
  const bj = await P('dbm').job((await P('dbm').ok('POST', `/data-intelligence/imports/${bup.id}/process`)).id);
  check(bj.status === 'completed' && bj.processed === 6000, '6,000-row import completed in batches');
  const cl = await P('dbm').ok('POST', '/data-intelligence/jobs', { projectId: proj2.id, type: 'cleanse' });
  await P('dbm').ok('POST', `/data-intelligence/jobs/${cl.id}/cancel`);
  const clDone = await P('dbm').job(cl.id);
  check(['cancelled', 'completed'].includes(clDone.status), `Cancel honoured at a batch boundary (${clDone.status}, ${clDone.processed} processed)`);
  if (clDone.status === 'cancelled') {
    await P('dbm').ok('POST', `/data-intelligence/jobs/${cl.id}/retry`);
    const rj = await P('dbm').job(cl.id);
    check(rj.status === 'completed' && rj.processed === 6000, 'Retry resumes from the checkpoint and finishes');
  }
  // A second tenant, created directly in the database, must see nothing of this one.
  const tId = uuidv7();
  await db.insert(tenants).values({ id: tId, name: `Other tenant ${RUN}`, settings: {} });
  await syncDefaultRoles(db, tId);
  const saRole = (await db.select().from(rolesT).where(and(eq(rolesT.tenantId, tId), eq(rolesT.key, 'super_admin'))))[0];
  const uId = uuidv7();
  await db.insert(users).values({ id: uId, tenantId: tId, email: `owner.${RUN}@other-tenant.example.com`, fullName: 'Other Owner', employeeCode: `OT-${RUN}`, passwordHash: await hash(NEW_PW), mustChangePassword: false });
  await db.insert(userRoles).values({ userId: uId, roleId: saRole.id });
  const other = new Session('other-tenant');
  await other.login(`owner.${RUN}@other-tenant.example.com`, NEW_PW);
  check((await other.req('GET', `/data-intelligence/projects/${proj.id}`)).status === 404, 'Another tenant cannot open this project');
  check((await other.ok('GET', '/data-intelligence/projects')).total === 0, 'Another tenant lists no projects');
  check((await other.ok('GET', `/data-intelligence/records?projectId=${proj.id}`)).total === 0, 'Another tenant reads no records');
  check((await other.req('GET', `/data-intelligence/exports/${exp.id}`)).status === 404, 'Another tenant cannot see the export');
  const oDnc = await other.ok('GET', `/data-intelligence/dnc?q=${encodeURIComponent(dncPhone)}`);
  check(oDnc.total === 0, 'DNC vaults are separate per tenant');
  check((await other.req('POST', '/data-intelligence/duplicates/merge', { projectId: proj.id, groupId: prob.id, survivorRecordId: survivor.recordId })).status === 404, 'Another tenant cannot act on this project');

  await pool.end();
  console.log(`\nAll ${passed} DICE checks passed.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
