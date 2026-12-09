/**
 * Calls every API endpoint once against a running API on Supabase, creating one record wherever an endpoint
 * creates something, and checks the result. Unlike e2e.ts it does not stop at the first failure: it runs every
 * check and prints a pass/fail table at the end (exit code 1 if anything failed).
 *
 *   API_CHECK_ADMIN_PASSWORD=... npm run api-check -w @leadsmatics/api
 *
 * Leaves its test records behind (names end with the run code), like e2e.ts.
 */
export {};

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.API_CHECK_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL ?? 'admin@quoreb2b.com';
const ADMIN_PASSWORD = process.env.API_CHECK_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD ?? '';
const ADMIN_NEW = process.env.API_CHECK_ADMIN_NEW_PASSWORD ?? '';
const PW = 'Welcome#2026Quore';
const NEW_PW = 'Working#2026Quore';
const RUN = Date.now().toString(36).slice(-5).toUpperCase();

type Res = { status: number; data: any };
const results: Array<{ area: string; name: string; ok: boolean; detail: string }> = [];
let area = '';

class Session {
  cookie = '';
  constructor(public label: string) {}
  async req(method: string, path: string, body?: unknown, raw = false): Promise<Res> {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'leadsmatics', ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set?.includes('lm_session=')) this.cookie = set.split(';')[0];
    const data = raw ? Buffer.from(await res.arrayBuffer()) : res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
}

/** Runs one check. `expect` is the HTTP status wanted (default: any 2xx); `verify` can add a condition on the body. */
async function step<T = any>(s: Session, name: string, method: string, path: string, body?: unknown, opts: { expect?: number; verify?: (d: any) => boolean | string; raw?: boolean } = {}): Promise<T | null> {
  try {
    const r = await s.req(method, path, body, opts.raw);
    const statusOk = opts.expect ? r.status === opts.expect : r.status >= 200 && r.status < 300;
    let ok = statusOk;
    let detail = `${method} ${path} -> ${r.status}`;
    if (statusOk && opts.verify) {
      const v = opts.verify(r.data);
      if (v !== true) {
        ok = false;
        detail += ` (${typeof v === 'string' ? v : 'unexpected response'})`;
      }
    }
    if (!statusOk) detail += ` ${JSON.stringify(r.data instanceof Buffer ? '<binary>' : r.data).slice(0, 200)}`;
    results.push({ area, name, ok, detail });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        ${detail}`}`);
    return ok ? (r.data as T) : null;
  } catch (e) {
    results.push({ area, name, ok: false, detail: String((e as Error).message) });
    console.log(`  FAIL  ${name}\n        ${(e as Error).message}`);
    return null;
  }
}

function section(name: string) {
  area = name;
  console.log(`\n${name}`);
}

const file = (content: string, name: string, type: string, extra: Record<string, string> = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([content], { type }), name);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return fd;
};

async function login(s: Session, email: string, password: string, newPassword: string) {
  let r = await s.req('POST', '/auth/login', { email, password });
  if (r.status === 401 && newPassword) r = await s.req('POST', '/auth/login', { email, password: newPassword });
  if (r.status >= 300) throw new Error(`${s.label} cannot sign in: ${r.status} ${JSON.stringify(r.data)}`);
  if (r.data.mustChangePassword) {
    if (!newPassword) throw new Error(`${s.label} must change the password first: set API_CHECK_ADMIN_NEW_PASSWORD`);
    const c = await s.req('POST', '/auth/change-password', { currentPassword: password, newPassword });
    if (c.status >= 300) throw new Error(`${s.label} password change failed: ${JSON.stringify(c.data)}`);
  }
}

async function main() {
  console.log(`Leadsmatics API check ${RUN} against ${BASE}`);
  if (!ADMIN_PASSWORD) throw new Error('Set API_CHECK_ADMIN_PASSWORD (or SEED_ADMIN_PASSWORD) to the admin password');
  const anon = new Session('anon');
  const admin = new Session('admin');
  const today = new Date().toISOString().slice(0, 10);
  const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  section('1. Health and sign-in (Supabase connection)');
  await step(anon, 'Health: Supabase database and storage', 'GET', '/health', undefined, { verify: (d) => d.status === 'ok' || `database=${d.supabase?.database} storage=${d.supabase?.storage}` });
  await step(anon, 'Wrong password is refused', 'POST', '/auth/login', { email: ADMIN_EMAIL, password: 'definitely-wrong-pw' }, { expect: 401 });
  await login(admin, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NEW);
  results.push({ area, name: 'Admin signs in', ok: true, detail: '' });
  console.log('  PASS  Admin signs in');
  await step(admin, 'Current user', 'GET', '/auth/me', undefined, { verify: (d) => d.email === ADMIN_EMAIL.toLowerCase() || 'wrong user' });
  await step(admin, 'My permissions', 'GET', '/auth/permissions');
  await step(anon, 'SSO config (Keycloak off)', 'GET', '/auth/oidc/config', undefined, { verify: (d) => d.enabled === false || 'expected disabled' });
  await step(anon, 'Protected route needs sign-in', 'GET', '/campaigns', undefined, { expect: 401 });

  section('2. Admin: departments, users, roles, teams, settings, audit');
  const dept = await step<{ id: string }>(admin, 'Create department', 'POST', '/admin/departments', { name: `QA Check ${RUN}` });
  await step(admin, 'List departments', 'GET', '/admin/departments', undefined, { verify: (d) => d.some((x: any) => x.id === dept?.id) || 'new department missing' });
  const roles = (await step<Array<{ id: string; key: string }>>(admin, 'List roles', 'GET', '/admin/roles')) ?? [];
  const role = (k: string) => roles.find((r) => r.key === k)?.id ?? '';
  await step(admin, 'Permission catalogue', 'GET', '/admin/permissions');
  const mk = async (label: string, roleKey: string) => {
    const email = `${label}.${RUN.toLowerCase()}@quoreb2b.com`;
    const u = await step<{ id: string }>(admin, `Create user (${roleKey})`, 'POST', '/admin/users', { email, fullName: `Check ${label} ${RUN}`, employeeCode: `CHK-${RUN}-${label}`, password: PW, departmentId: dept?.id ?? null, roleIds: [role(roleKey)] });
    const s = new Session(label);
    if (u) await login(s, email, PW, NEW_PW);
    return { id: u?.id ?? '', s };
  };
  const agent1 = await mk('agent1', 'telemarketing_executive');
  const agent2 = await mk('agent2', 'telemarketing_executive');
  const mgmt = await mk('mgmt', 'management');
  await step(admin, 'List users', 'GET', '/admin/users?q=' + RUN, undefined, { verify: (d) => (d.items ?? d).length >= 3 || 'new users missing' });
  await step(admin, 'User directory', 'GET', '/admin/directory');
  await step(admin, 'Get user', 'GET', `/admin/users/${agent1.id}`);
  await step(admin, 'Update user', 'PATCH', `/admin/users/${agent1.id}`, { fullName: `Check agent1 ${RUN} edited` });
  await step(admin, 'Reset user password', 'POST', `/admin/users/${agent2.id}/reset-password`, { password: PW });
  await login(agent2.s, `agent2.${RUN.toLowerCase()}@quoreb2b.com`, PW, NEW_PW + '2');
  await step(admin, 'Unlock user', 'POST', `/admin/users/${agent1.id}/unlock`);
  const newRole = await step<{ id: string }>(admin, 'Create role (cloned)', 'POST', '/admin/roles', { name: `Check role ${RUN}`, description: 'api-check', cloneFromRoleId: role('auditor') });
  const roleDetail = newRole ? await step<any>(admin, 'Get role', 'GET', `/admin/roles/${newRole.id}`) : null;
  if (newRole) await step(admin, 'Set role permissions', 'PUT', `/admin/roles/${newRole.id}/permissions`, { grants: (roleDetail?.grants ?? []).slice(0, 3) });
  if (newRole) await step(admin, 'Delete role', 'DELETE', `/admin/roles/${newRole.id}`);
  const team = await step<{ id: string }>(admin, 'Create team', 'POST', '/admin/teams', { name: `Check team ${RUN}`, departmentId: dept?.id ?? null, leaderId: null, memberIds: [agent1.id, agent2.id] });
  await step(admin, 'List teams', 'GET', '/admin/teams');
  if (team) await step(admin, 'Update team', 'PATCH', `/admin/teams/${team.id}`, { name: `Check team ${RUN} B` });
  const settings = await step<any>(admin, 'Get settings', 'GET', '/admin/settings');
  if (settings) await step(admin, 'Save settings', 'PUT', '/admin/settings', settings);
  await step(admin, 'Audit log', 'GET', '/admin/audit?pageSize=5');
  await step(admin, 'Audit chain verify', 'GET', '/admin/audit/verify', undefined, { verify: (d) => d.valid === true || 'chain broken' });
  await step(admin, 'System info', 'GET', '/admin/system');

  section('2b. Administrators: an admin can create another admin, with safety rules');
  await step(admin, 'Role options for the user form', 'GET', '/admin/role-options', undefined, { verify: (d) => d.some((r: any) => r.key === 'super_admin') || 'Super Administrator missing' });
  const admin2 = await mk('admin2', 'super_admin');
  await step(admin2.s, 'New admin can open Users', 'GET', '/admin/users?q=' + RUN);
  await step(admin2.s, 'New admin can open Roles', 'GET', '/admin/roles');
  const admin3 = await step<{ id: string }>(admin2.s, 'New admin creates another admin', 'POST', '/admin/users', { email: `admin3.${RUN.toLowerCase()}@quoreb2b.com`, fullName: `Check admin3 ${RUN}`, employeeCode: `CHK-${RUN}-admin3`, password: PW, roleIds: [role('super_admin')] });
  if (admin3) await step(admin2.s, 'Admin removes admin access from another admin', 'PATCH', `/admin/users/${admin3.id}`, { roleIds: [role('auditor')] });
  // A user manager without role rights must not be able to create or take over administrators.
  const umRole = await step<{ id: string }>(admin, 'Create "user manager" role', 'POST', '/admin/roles', { name: `Check user manager ${RUN}`, description: 'api-check' });
  if (umRole) await step(admin, 'Give it only "Manage users"', 'PUT', `/admin/roles/${umRole.id}/permissions`, { grants: [{ key: 'admin.users.manage', scope: 'global' }] });
  const umEmail = `usermgr.${RUN.toLowerCase()}@quoreb2b.com`;
  const um = umRole ? await step<{ id: string }>(admin, 'Create user manager', 'POST', '/admin/users', { email: umEmail, fullName: `Check usermgr ${RUN}`, employeeCode: `CHK-${RUN}-um`, password: PW, roleIds: [umRole.id] }) : null;
  if (um) {
    const umS = new Session('usermgr');
    await login(umS, umEmail, PW, NEW_PW);
    await step(umS, 'User manager loads role options', 'GET', '/admin/role-options');
    await step(umS, 'User manager can add a normal user', 'POST', '/admin/users', { email: `plain.${RUN.toLowerCase()}@quoreb2b.com`, fullName: `Check plain ${RUN}`, employeeCode: `CHK-${RUN}-plain`, password: PW, roleIds: [role('sdr')] });
    await step(umS, 'User manager cannot create an admin', 'POST', '/admin/users', { email: `bad.${RUN.toLowerCase()}@quoreb2b.com`, fullName: `Check bad ${RUN}`, employeeCode: `CHK-${RUN}-bad`, password: PW, roleIds: [role('super_admin')] }, { expect: 403 });
    await step(umS, "User manager cannot reset an admin's password", 'POST', `/admin/users/${admin2.id}/reset-password`, { password: PW + 'x' }, { expect: 403 });
    await step(umS, 'User manager cannot demote an admin', 'PATCH', `/admin/users/${admin2.id}`, { roleIds: [role('sdr')] }, { expect: 403 });
    await step(umS, 'User manager cannot deactivate an admin', 'PATCH', `/admin/users/${admin2.id}`, { isActive: false }, { expect: 403 });
  }
  await step(admin, 'Deactivate the extra admin', 'PATCH', `/admin/users/${admin2.id}`, { isActive: false });
  const activeAdmins = await step<any>(admin, 'List active admins', 'GET', `/admin/users?roleId=${role('super_admin')}&active=true&pageSize=100`);
  const me0 = (await admin.req('GET', '/auth/me')).data;
  if (activeAdmins?.total === 1) {
    await step(admin, 'The last admin cannot remove their own admin access', 'PATCH', `/admin/users/${me0.id}`, { roleIds: [role('auditor')] }, { expect: 409 });
  } else {
    console.log(`  SKIP  Last-admin rule (${activeAdmins?.total} active admins in this database)`);
  }

  section('3. Clients and insertion orders');
  const client = await step<{ id: string }>(admin, 'Create client', 'POST', '/clients', { name: `Check Client ${RUN}`, website: 'check.example', industry: 'Software', country: 'United States' });
  await step(admin, 'List clients', 'GET', `/clients?q=${RUN}`);
  await step(admin, 'Client options', 'GET', '/clients/options');
  if (client) await step(admin, 'Get client', 'GET', `/clients/${client.id}`);
  if (client) await step(admin, 'Update client', 'PATCH', `/clients/${client.id}`, { notes: 'Updated by api-check' });
  const io = client ? await step<{ id: string }>(admin, 'Create insertion order', 'POST', `/clients/${client.id}/insertion-orders`, { ioNumber: `IO-CHK-${RUN}`, contractedQuantity: 100, cpl: 40, currency: 'USD' }) : null;

  section('4. Campaigns: create, edit, spec, assets, questions, clone');
  const camp = client
    ? await step<{ id: string; code: string }>(admin, 'Create campaign', 'POST', '/campaigns', {
        name: `Check Campaign ${RUN}`, clientId: client.id, insertionOrderId: io?.id ?? null, type: 'telemarketing', priority: 'normal',
        campaignManagerId: null, operationsManagerId: null, startsOn: inDays(-1), endsOn: inDays(30),
        targetCountries: ['United States'], targetJobTitles: ['CISO'], targetQuantity: 20, cpl: 40, dailyCap: 20,
      })
    : null;
  const C = camp?.id ?? '00000000-0000-0000-0000-000000000000';
  await step(admin, 'List campaigns', 'GET', `/campaigns?q=${RUN}`);
  await step(admin, 'Get campaign', 'GET', `/campaigns/${C}`);
  await step(admin, 'Update campaign', 'PATCH', `/campaigns/${C}`, { description: 'Updated by api-check' });
  const spec = await step<any>(admin, 'Get spec', 'GET', `/campaigns/${C}/spec`);
  if (spec?.current) await step(admin, 'Save new spec version', 'POST', `/campaigns/${C}/spec`, { leadFields: spec.current.leadFields, qualification: spec.current.qualification, validation: { ...spec.current.validation, geographyValidation: true }, operational: spec.current.operational, changeNote: 'api-check' });
  await step(admin, 'Campaign events', 'GET', `/campaigns/${C}/events`);
  const asset = await step<{ id: string }>(admin, 'Add asset', 'POST', `/campaigns/${C}/assets`, { name: `Whitepaper ${RUN}`, type: 'whitepaper', url: 'https://check.example/wp.pdf' });
  await step(admin, 'List assets', 'GET', `/campaigns/${C}/assets`);
  if (asset) await step(admin, 'Update asset', 'PATCH', `/campaigns/${C}/assets/${asset.id}`, { title: 'Edited title' });
  if (asset) await step(admin, 'Delete asset', 'DELETE', `/campaigns/${C}/assets/${asset.id}`);
  const q = await step<{ id: string }>(admin, 'Add question', 'POST', `/campaigns/${C}/questions`, { text: 'Are you the decision maker?', type: 'yes_no', options: [], mandatory: false });
  const q2 = await step<{ id: string }>(admin, 'Add second question', 'POST', `/campaigns/${C}/questions`, { text: 'Temporary question', type: 'free_text', options: [] });
  await step(admin, 'List questions', 'GET', `/campaigns/${C}/questions`);
  if (q) await step(admin, 'Update question', 'PATCH', `/campaigns/${C}/questions/${q.id}`, { weight: 10 });
  if (q2) await step(admin, 'Delete question', 'DELETE', `/campaigns/${C}/questions/${q2.id}`);
  const clone = await step<{ id: string }>(admin, 'Clone campaign', 'POST', `/campaigns/${C}/clone`);

  section('5. Delivery formats');
  await step(admin, 'System fields', 'GET', '/fields');
  const schemas = (await step<Array<{ id: string; name: string }>>(admin, 'List delivery formats', 'GET', '/delivery-schemas')) ?? [];
  const tpl = schemas.find((s) => s.name === 'Telemarketing Qualified Leads') ?? schemas[0];
  const fmt = tpl && client ? await step<{ id: string }>(admin, 'Create delivery format (from template)', 'POST', '/delivery-schemas', { name: `Check format ${RUN}`, clientId: client.id, fromSchemaId: tpl.id }) : null;
  const fmtDetail = fmt ? await step<any>(admin, 'Get delivery format', 'GET', `/delivery-schemas/${fmt.id}`) : null;
  const ver = fmtDetail ? await step<{ id: string }>(admin, 'Add format version', 'POST', `/delivery-schemas/${fmt!.id}/versions`, { fileFormat: 'csv', fileNamePattern: '{client}_{campaign}_{date}_{batch}', mappings: fmtDetail.versions[0].mappings }) : null;
  if (ver) await step(admin, 'Activate format version', 'POST', `/delivery-schema-versions/${ver.id}/activate`);
  if (ver) await step(admin, 'Format sample file', 'GET', `/delivery-schema-versions/${ver.id}/sample`, undefined, { raw: true, verify: (d: Buffer) => d.length > 10 || 'empty sample' });
  if (ver) await step(admin, 'Attach format to campaign', 'PUT', `/campaigns/${C}/delivery-schema`, { schemaVersionId: ver.id });

  section('6. Documents (Supabase Storage upload / download)');
  const docText = `Leadsmatics api-check ${RUN}\nThis file round-trips through Supabase Storage.\n`;
  const doc = await step<{ id: string }>(admin, 'Upload document', 'POST', '/documents', file(docText, `brief-${RUN}.txt`, 'text/plain', { campaignId: C, category: 'campaign_brief', title: `Brief ${RUN}` }));
  await step(admin, 'List documents', 'GET', `/documents?campaignId=${C}`);
  if (doc) await step(admin, 'Get document', 'GET', `/documents/${doc.id}`);
  if (doc) await step(admin, 'Download document v1 (same bytes back)', 'GET', `/documents/${doc.id}/versions/1/download`, undefined, { raw: true, verify: (d: Buffer) => d.toString('utf8') === docText || 'content differs' });
  if (doc) await step(admin, 'Upload document v2', 'POST', `/documents/${doc.id}/versions`, file(docText + 'v2\n', `brief-${RUN}-v2.txt`, 'text/plain'), { verify: (d) => d.versionNo === 2 || 'expected version 2' });
  if (doc) await step(admin, 'Approve document v2', 'POST', `/documents/${doc.id}/versions/2/approve`);
  if (doc) await step(admin, 'Download document v2', 'GET', `/documents/${doc.id}/versions/2/download`, undefined, { raw: true, verify: (d: Buffer) => d.toString('utf8').endsWith('v2\n') || 'content differs' });

  section('7. Suppressions');
  await step(admin, 'Add suppression (domain)', 'POST', '/suppressions', { value: `blocked-${RUN.toLowerCase()}.example`, reason: 'api-check' });
  await step(admin, 'Import suppressions file', 'POST', '/suppressions/import', file(`email\nnobody.${RUN.toLowerCase()}@blocked.example\n`, 'suppress.csv', 'text/csv', { reason: 'api-check' }));
  const sup = await step<any>(admin, 'List suppressions', 'GET', '/suppressions');
  const supId = sup?.items?.find((x: any) => String(x.value).includes(RUN.toLowerCase()))?.id;
  if (supId) await step(admin, 'Delete suppression', 'DELETE', `/suppressions/${supId}`);

  section('8. Lead import (Supabase Storage + database job queue)');
  const rowsCsv = ['First Name,Last Name,Email,Job Title,Company,Website,Direct Dial,Country,Industry,Employees'];
  for (let i = 0; i < 6; i++) rowsCsv.push(`Test${i},Lead${RUN},test${i}.${RUN.toLowerCase()}@check${i}.example.com,CISO,Check${i} Inc,check${i}.example.com,+1 512 555 ${2000 + i},United States,Software,1000-5000`);
  const csv = rowsCsv.join('\n');
  await step(admin, 'Preview import file', 'POST', '/imports/preview', file(csv, 'leads.csv', 'text/csv'), { verify: (d) => d.totalRows === 6 || `rows=${d.totalRows}` });
  const imp = await step<{ id: string }>(admin, 'Queue lead import', 'POST', `/campaigns/${C}/imports`, file(csv, 'leads.csv', 'text/csv', { source: 'quore_database' }));
  if (imp) {
    let job: any = null;
    for (let i = 0; i < 120; i++) {
      job = (await admin.req('GET', `/imports/${imp.id}`)).data;
      if (['completed', 'failed'].includes(job?.status)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const ok = job?.status === 'completed' && job.createdCount === 6;
    results.push({ area, name: 'Import job processed by the queue', ok, detail: `status=${job?.status} created=${job?.createdCount} errors=${JSON.stringify(job?.errors ?? []).slice(0, 200)}` });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  Import job processed by the queue (${job?.status}, ${job?.createdCount} created)`);
  }
  await step(admin, 'List imports', 'GET', `/imports?campaignId=${C}`);
  const leadList = await step<any>(admin, 'List leads', 'GET', `/leads?campaignId=${C}`, undefined, { verify: (d) => d.items?.length === 6 || `found ${d.items?.length}` });
  await step(admin, 'Lead stage counts', 'GET', `/leads/stage-counts?campaignId=${C}`);
  const firstLead = leadList?.items?.[0]?.id;
  if (firstLead) await step(admin, 'Get lead', 'GET', `/leads/${firstLead}`);
  if (firstLead) await step(admin, 'Close a lead (transition)', 'POST', `/leads/${firstLead}/transition`, { to: 'closed', reason: 'other', note: 'api-check' });

  section('9. Approval, distribution, assignment');
  await step(admin, 'Submit campaign', 'POST', `/campaigns/${C}/actions/submit`, {});
  await step(mgmt.s, 'Approve campaign (management)', 'POST', `/campaigns/${C}/actions/approve`, {});
  await step(admin, 'Distribution overview', 'GET', '/distribution/overview');
  await step(admin, 'Preview allocation', 'POST', `/campaigns/${C}/allocations/preview`, { model: 'quantity', total: 10, targets: [{ userId: agent1.id, quantity: 10 }] });
  await step(admin, 'Create allocation', 'POST', `/campaigns/${C}/allocations`, { model: 'quantity', total: 10, targets: [{ userId: agent1.id, quantity: 10 }] });
  await step(admin, 'Allocation for agent 2', 'POST', `/campaigns/${C}/allocations`, { model: 'quantity', total: 5, targets: [{ userId: agent2.id, quantity: 5 }] });
  const allocs = await step<any>(admin, 'List allocations', 'GET', `/campaigns/${C}/allocations`);
  const allocId = (allocs?.items ?? allocs?.allocations ?? allocs)?.[0]?.id;
  if (allocId) await step(admin, 'Update allocation', 'PATCH', `/allocations/${allocId}`, { dailyLimit: 15 });
  const ex = await step<{ id: string }>(admin, 'Request allocation exception', 'POST', `/campaigns/${C}/allocation-exceptions`, { extraQuantity: 2, reason: 'api-check replacement buffer' });
  await step(admin, 'List allocation exceptions', 'GET', '/allocation-exceptions');
  if (ex) await step(admin, 'Requester cannot approve own exception', 'POST', `/allocation-exceptions/${ex.id}/decide`, { approve: true }, { expect: 422 });
  if (ex) await step(mgmt.s, 'Management decides exception', 'POST', `/allocation-exceptions/${ex.id}/decide`, { approve: false });
  await step(admin, 'Go live', 'POST', `/campaigns/${C}/actions/go_live`, {}, { verify: (d) => d.status === 'live' || `status=${d.status}` });
  await step(admin, 'Verify imported leads', 'POST', `/campaigns/${C}/leads/verify`);
  await step(admin, 'Assign leads to agent 1', 'POST', `/campaigns/${C}/assign`, { userId: agent1.id, count: 3 }, { verify: (d) => d.assigned > 0 || 'nothing assigned' });
  await step(admin, 'Reassign agent 1 -> agent 2', 'POST', `/campaigns/${C}/reassign`, { fromUserId: agent1.id, toUserId: agent2.id }, { verify: (d) => d.moved > 0 || 'nothing moved' });

  section('10. Work queues (calling, QA, validation)');
  await step(agent2.s, 'Agent calling queue', 'GET', '/calling/queue', undefined, { verify: (d) => d.length > 0 || 'queue empty' });
  await step(agent2.s, 'Agent calling stats', 'GET', '/calling/stats');
  await step(admin, 'QA queue', 'GET', '/qa/queue');
  await step(admin, 'Validation queue', 'GET', '/validation/queue');

  section('11. Delivery batches');
  await step(admin, 'Delivery eligibility', 'GET', `/delivery/eligibility?campaignId=${C}`);
  await step(admin, 'List delivery batches', 'GET', '/delivery/batches');

  section('12. Dashboards, reports, search, notifications');
  await step(admin, 'Dashboard summary', 'GET', '/dashboard/summary');
  await step(admin, 'Finance', 'GET', '/finance/campaigns');
  await step(admin, 'Productivity report', 'GET', '/reports/productivity');
  await step(admin, 'Quality report', 'GET', '/reports/quality');
  await step(admin, 'Search', 'GET', `/search?q=${RUN}`, undefined, { verify: (d) => d.campaigns.length > 0 || 'campaign not found' });
  const notes = await step<any>(agent2.s, 'Notifications', 'GET', '/notifications', undefined, { verify: (d) => d.items.length > 0 || 'no notification for reassignment' });
  if (notes?.items?.[0]) await step(agent2.s, 'Mark notification read', 'POST', `/notifications/${notes.items[0].id}/read`);
  await step(agent2.s, 'Mark all notifications read', 'POST', '/notifications/read-all');

  section('13. Clean-up actions and sign-out');
  if (clone) await step(admin, 'Cancel the cloned campaign', 'POST', `/campaigns/${clone.id}/actions/cancel`, { reason: 'api-check clone' });
  await step(admin, 'Deactivate a test user', 'PATCH', `/admin/users/${mgmt.id}`, { isActive: false });
  await step(admin, 'Sign out', 'POST', '/auth/logout');
  await step(admin, 'Signed-out session is refused', 'GET', '/auth/me', undefined, { expect: 401 });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed (run ${RUN}, today ${today}).`);
  if (failed.length) {
    console.log('\nFailed:');
    for (const f of failed) console.log(`  [${f.area}] ${f.name}\n      ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('\n' + (e as Error).message);
  process.exit(1);
});
