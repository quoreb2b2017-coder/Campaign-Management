/**
 * End-to-end check of the full campaign lifecycle through the HTTP API, with real users in different roles.
 * Also leaves a realistic demo dataset behind. Run against a migrated, seeded database:
 *   E2E_ADMIN_PASSWORD=... node dist/scripts/e2e.js
 */
const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@quoreb2b.com';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'Leadsmatics#2026!';
const ADMIN_NEW = process.env.E2E_ADMIN_NEW_PASSWORD ?? 'Leadsmatics#Admin2026';
const PW = 'Welcome#2026Quore';
const NEW_PW = 'Working#2026Quore';
const RUN = Date.now().toString(36).slice(-4).toUpperCase();

let passed = 0;
function check(cond: unknown, label: string) {
  if (!cond) throw new Error(`FAILED: ${label}`);
  passed++;
  console.log(`  ✓ ${label}`);
}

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
    const data = raw ? await res.text() : res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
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
}

async function main() {
  console.log(`Leadsmatics end-to-end run ${RUN} against ${BASE}\n`);
  const admin = new Session('admin');
  let r = await admin.req('POST', '/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (r.status === 401) r = await admin.req('POST', '/auth/login', { email: ADMIN_EMAIL, password: ADMIN_NEW });
  if (r.data.mustChangePassword) {
    const blocked = await admin.req('GET', '/campaigns');
    check(blocked.status === 403 && blocked.data.code === 'PASSWORD_CHANGE_REQUIRED', 'First sign-in is forced to change the password');
    await admin.ok('POST', '/auth/change-password', { currentPassword: ADMIN_PASSWORD, newPassword: ADMIN_NEW });
  }
  const csrf = await fetch(BASE + '/clients', { method: 'POST', headers: { cookie: admin.cookie, 'content-type': 'application/json' }, body: '{}' });
  check(csrf.status === 403, 'State-changing request without the app header is refused (CSRF guard)');

  console.log('\n1. Admin panel: teams and users across 11 roles');
  const roles: Array<{ id: string; key: string }> = await admin.ok('GET', '/admin/roles');
  const role = (k: string) => roles.find((x) => x.key === k)!.id;
  check(roles.length >= 15, '15 default roles exist');
  const depts: Array<{ id: string; name: string }> = await admin.ok('GET', '/admin/departments');
  const dept = (n: string) => depts.find((d) => d.name.startsWith(n))?.id ?? null;
  const people: Record<string, { email: string; name: string; role: string; dept: string; id?: string; s?: Session }> = {
    mgmt: { email: `rohit.mgmt.${RUN}@quoreb2b.com`, name: 'Rohit Sawant', role: 'management', dept: 'Management' },
    am: { email: `priya.am.${RUN}@quoreb2b.com`, name: 'Priya Menon', role: 'account_manager', dept: 'Account' },
    cm: { email: `arjun.cm.${RUN}@quoreb2b.com`, name: 'Arjun Kulkarni', role: 'campaign_manager', dept: 'Campaign' },
    ops: { email: `neha.ops.${RUN}@quoreb2b.com`, name: 'Neha Joshi', role: 'operations_manager', dept: 'Campaign' },
    tl: { email: `sameer.tl.${RUN}@quoreb2b.com`, name: 'Sameer Patil', role: 'team_leader', dept: 'Telemarketing' },
    a1: { email: `anita.tm.${RUN}@quoreb2b.com`, name: 'Anita Deshmukh', role: 'telemarketing_executive', dept: 'Telemarketing' },
    a2: { email: `rahul.tm.${RUN}@quoreb2b.com`, name: 'Rahul Shinde', role: 'telemarketing_executive', dept: 'Telemarketing' },
    dbx: { email: `kavya.db.${RUN}@quoreb2b.com`, name: 'Kavya Rao', role: 'database_executive', dept: 'Database' },
    qa: { email: `vikram.qa.${RUN}@quoreb2b.com`, name: 'Vikram Bhosale', role: 'qa_analyst', dept: 'Quality' },
    val: { email: `meera.val.${RUN}@quoreb2b.com`, name: 'Meera Iyer', role: 'data_validator', dept: 'Data Validation' },
    fin: { email: `sunil.fin.${RUN}@quoreb2b.com`, name: 'Sunil Gaikwad', role: 'finance', dept: 'Reporting' },
    aud: { email: `audit.${RUN}@quoreb2b.com`, name: 'External Auditor', role: 'auditor', dept: 'Management' },
  };
  let n = 1;
  for (const [, p] of Object.entries(people)) {
    const created = await admin.ok('POST', '/admin/users', { email: p.email, fullName: p.name, employeeCode: `QB-${RUN}-${n++}`, password: PW, departmentId: dept(p.dept), roleIds: [role(p.role)] });
    p.id = created.id;
    p.s = new Session(p.role);
    await p.s.login(p.email, PW, NEW_PW);
  }
  check(true, `${Object.keys(people).length} users created and signed in`);
  const P = (k: keyof typeof people) => people[k].s!;
  const team = await admin.ok('POST', '/admin/teams', { name: `Telemarketing Pune ${RUN}`, departmentId: dept('Telemarketing'), leaderId: people.tl.id, memberIds: [people.a1.id, people.a2.id] });
  check(!!team.id, 'Team created with a leader and two agents');
  const denied = await P('cm').req('GET', '/admin/users');
  check(denied.status === 403, 'Campaign Manager cannot open user administration');

  console.log('\n2. Client, insertion order and campaign set-up');
  const client = await P('am').ok('POST', '/clients', { name: `Acme Cloud ${RUN}`, website: 'acmecloud.example', industry: 'Software', country: 'United States', accountManagerId: people.am.id });
  const io = await P('am').ok('POST', `/clients/${client.id}/insertion-orders`, { ioNumber: `IO-${RUN}`, contractedQuantity: 500, cpl: 45, currency: 'USD', paymentTerms: 'Net 30' });
  const camp = await P('am').ok('POST', '/campaigns', {
    name: `Acme Cloud Security Q4 — TM ${RUN}`, clientId: client.id, insertionOrderId: io.id, type: 'telemarketing', priority: 'high',
    campaignManagerId: people.cm.id, operationsManagerId: people.ops.id, accountManagerId: people.am.id,
    startsOn: new Date(Date.now() - 86400000).toISOString().slice(0, 10), endsOn: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    targetCountries: ['United States', 'Canada'], targetJobTitles: ['CISO', 'IT Director'], targetQuantity: 50, cpl: 45, dailyCap: 25,
  });
  check(/^LM-\d{4}-\d{5}$/.test(camp.code), `Campaign created with immutable code ${camp.code}`);
  const q1 = await P('cm').ok('POST', `/campaigns/${camp.id}/questions`, { text: 'Are you evaluating cloud security tools in the next 6 months?', type: 'yes_no', options: [], mandatory: true, weight: 50, disqualifyOn: ['no'] });
  const q2 = await P('cm').ok('POST', `/campaigns/${camp.id}/questions`, { text: 'Budget range', type: 'single_select', options: ['<$50k', '$50k-$250k', '>$250k'], mandatory: true, weight: 30 });
  const spec = (await P('cm').ok('GET', `/campaigns/${camp.id}/spec`)).current;
  await P('cm').ok('POST', `/campaigns/${camp.id}/spec`, { leadFields: { ...spec.leadFields, direct_phone: 'required' }, qualification: { ...spec.qualification, scoreThreshold: 50 }, validation: { ...spec.validation, geographyValidation: true }, operational: spec.operational, changeNote: 'Direct dial required; score threshold 50' });
  const schemas: Array<{ id: string; name: string }> = await P('cm').ok('GET', '/delivery-schemas');
  const tpl = schemas.find((s) => s.name === 'Telemarketing Qualified Leads')!;
  const fmt = await P('cm').ok('POST', '/delivery-schemas', { name: `Acme TM format ${RUN}`, clientId: client.id, fromSchemaId: tpl.id });
  const fmtDetail = await P('cm').ok('GET', `/delivery-schemas/${fmt.id}`);
  const draft = fmtDetail.versions[0];
  const badVersion = await P('cm').ok('POST', `/delivery-schemas/${fmt.id}/versions`, { fileFormat: 'csv', fileNamePattern: '{client}_{campaign}_{date}_{batch}', mappings: [...draft.mappings, { clientColumn: 'Budget', sourceFieldKey: null, staticValue: null, isMandatory: true }] });
  const act1 = await P('cm').req('POST', `/delivery-schema-versions/${badVersion.id}/activate`);
  check(act1.status === 422 && act1.data.code === 'UNMAPPED_MANDATORY', 'Delivery format with an unmapped mandatory column cannot be activated');
  const good = await P('cm').ok('POST', `/delivery-schemas/${fmt.id}/versions`, { fileFormat: 'csv', fileNamePattern: '{client}_{campaign}_{date}_{batch}', mappings: [...draft.mappings, { clientColumn: 'Opt-In Date', sourceFieldKey: 'lead_capture_date', transform: { dateFormat: 'MM/dd/yyyy' }, isMandatory: false }] });
  await P('cm').ok('POST', `/delivery-schema-versions/${good.id}/activate`);
  await P('cm').ok('PUT', `/campaigns/${camp.id}/delivery-schema`, { schemaVersionId: good.id });
  check(true, 'Template copied, edited as a new version, activated and attached');

  console.log('\n3. Approval, allocation and go-live');
  const early = await P('cm').req('POST', `/campaigns/${camp.id}/actions/go_live`, {});
  check(early.status === 422, 'A draft campaign cannot go live');
  await P('cm').ok('POST', `/campaigns/${camp.id}/actions/submit`, {});
  const selfApprove = await P('cm').req('POST', `/campaigns/${camp.id}/actions/approve`, {});
  check(selfApprove.status === 403, 'Campaign Manager cannot approve');
  const approved = await P('mgmt').ok('POST', `/campaigns/${camp.id}/actions/approve`, {});
  check(approved.status === 'approved', 'Management approves the campaign');
  const noAlloc = await P('cm').req('POST', `/campaigns/${camp.id}/actions/go_live`, {});
  check(noAlloc.status === 422 && noAlloc.data.code === 'GO_LIVE_BLOCKED', 'Go-live blocked until work is allocated');
  const over = await P('ops').req('POST', `/campaigns/${camp.id}/allocations`, { model: 'quantity', total: 60, targets: [{ userId: people.a1.id, quantity: 35 }, { userId: people.a2.id, quantity: 25 }] });
  check(over.status === 422 && over.data.code === 'ALLOCATION_EXCEEDS_TARGET', 'Allocation above target is blocked');
  const preview = await P('ops').ok('POST', `/campaigns/${camp.id}/allocations/preview`, { model: 'percentage', total: 40, targets: [{ userId: people.a1.id, percentage: 60 }, { userId: people.a2.id, percentage: 40 }] });
  check(preview.quantities[0].quantity === 24 && preview.quantities[1].quantity === 16, 'Percentage plan previews as 24 / 16');
  await P('ops').ok('POST', `/campaigns/${camp.id}/allocations`, { model: 'percentage', total: 40, targets: [{ userId: people.a1.id, percentage: 60 }, { userId: people.a2.id, percentage: 40 }] });
  await P('ops').ok('POST', `/campaigns/${camp.id}/allocations`, { model: 'quantity', total: 10, targets: [{ userId: people.dbx.id, quantity: 10 }] });
  check(true, 'Target of 50 split: telemarketing 40 (24 / 16), database team 10');
  const ex = await P('ops').ok('POST', `/campaigns/${camp.id}/allocation-exceptions`, { extraQuantity: 10, reason: 'Client asked for 10 replacement buffer leads' });
  const ownDecide = await P('ops').req('POST', `/allocation-exceptions/${ex.id}/decide`, { approve: true });
  check(ownDecide.status === 403, 'Requester cannot approve their own exception');
  await P('mgmt').ok('POST', `/allocation-exceptions/${ex.id}/decide`, { approve: true });
  await P('ops').ok('POST', `/campaigns/${camp.id}/allocations`, { model: 'quantity', total: 10, targets: [{ userId: people.a1.id, quantity: 10 }] });
  check(true, 'Exception approved by Management; extra 10 allocated');
  const live = await P('cm').ok('POST', `/campaigns/${camp.id}/actions/go_live`, {});
  check(live.status === 'live', 'Campaign is live after the checklist passes');

  console.log('\n4. Audience import and verification');
  const titles = ['CISO', 'IT Director', 'VP Security', 'Head of IT', 'Security Architect'];
  const firsts = ['James', 'Maria', 'David', 'Sarah', 'Michael', 'Laura', 'Daniel', 'Emily', 'Robert', 'Olivia', 'William', 'Sophia', 'Thomas', 'Grace', 'Henry'];
  const lasts = ['Carter', 'Nguyen', 'Brooks', 'Patel', 'Reed', 'Foster', 'Hayes', 'Kim', 'Ward', 'Price', 'Bennett', 'Coleman', 'Perry', 'Long', 'Hughes'];
  const lines = ['First Name,Last Name,Email,Job Title,Company,Website,Direct Dial,Country,Industry,Employees'];
  for (let i = 0; i < 36; i++) {
    const co = `Northwind${i % 12}`;
    const country = i % 9 === 0 ? 'Canada' : 'United States';
    lines.push(`${firsts[i % 15]},${lasts[(i * 7) % 15]},${firsts[i % 15].toLowerCase()}.${lasts[(i * 7) % 15].toLowerCase()}${i}.${RUN.toLowerCase()}@${co.toLowerCase()}.example.com,${titles[i % 5]},${co} Systems,${co.toLowerCase()}.example.com,+1 512 555 ${String(1000 + i)},${country},Software,1000-5000`);
  }
  lines.push(`Paul,Free,paul.free${RUN}@gmail.com,CISO,Gmail User Co,,+1 512 555 0001,United States,Software,10-50`);
  lines.push(`Hans,Berg,hans.berg${RUN}@contoso-de.example.com,CISO,Contoso GmbH,contoso-de.example.com,+49 30 5550 1,Germany,Software,500-1000`);
  lines.push(`No,Email,,CISO,Nowhere Inc,nowhere.example,,United States,Software,10-50`);
  lines.push(lines[1]);
  const fd = new FormData();
  fd.append('file', new Blob([lines.join('\n')], { type: 'text/csv' }), 'acme_tal_audience.csv');
  fd.append('source', 'quore_database');
  const imp = await P('dbx').ok('POST', `/campaigns/${camp.id}/imports`, fd);
  let job: any;
  for (let i = 0; i < 240; i++) {
    job = await P('dbx').ok('GET', `/imports/${imp.id}`);
    if (['completed', 'failed'].includes(job.status)) break;
    await new Promise((res) => setTimeout(res, 250));
  }
  check(job.status === 'completed' && job.createdCount === 38 && job.duplicateCount === 1 && job.errorCount === 1, `Import: ${job.createdCount} created, ${job.duplicateCount} duplicate, ${job.errorCount} rejected (missing email)`);
  const ver = await P('dbx').ok('POST', `/campaigns/${camp.id}/leads/verify`);
  check(ver.passed === 36 && ver.failed === 2, `Verification: ${ver.passed} passed, ${ver.failed} failed (free-mail, outside geography)`);

  console.log('\n5. Distribution to agents');
  const as1 = await P('ops').ok('POST', `/campaigns/${camp.id}/assign`, { userId: people.a1.id, count: 22 });
  const as2 = await P('tl').ok('POST', `/campaigns/${camp.id}/assign`, { userId: people.a2.id, count: 14 });
  check(as1.assigned === 22 && as2.assigned === 14, 'Ops and Team Leader assign verified leads within allocations');
  const tooMuch = await P('ops').req('POST', `/campaigns/${camp.id}/assign`, { userId: people.qa.id, count: 5 });
  check(tooMuch.status === 422 && tooMuch.data.code === 'NOT_ALLOCATED', 'Cannot assign leads to someone without an allocation');
  const tlOutside = await P('tl').req('POST', `/campaigns/${camp.id}/assign`, { userId: people.dbx.id, count: 1 });
  check(tlOutside.status === 403, 'Team Leader cannot assign outside their team');

  console.log('\n6. Telemarketing workspace');
  const queue1: any[] = await P('a1').ok('GET', '/calling/queue');
  check(queue1.length === 22, 'Agent 1 sees exactly their 22 leads');
  const queue2: any[] = await P('a2').ok('GET', '/calling/queue');
  const peek = await P('a2').req('GET', `/leads/${queue1[0].id}`);
  check(peek.status === 403, "Agent 2 cannot open Agent 1's lead");
  const campAsAgent = await P('a1').ok('GET', `/campaigns/${camp.id}`);
  check(campAsAgent.cpl === undefined && campAsAgent.campaignValue === undefined, 'Agents never see CPL or campaign value');
  const noAck = await P('a1').req('POST', `/leads/${queue1[0].id}/calls`, { disposition: 'no_answer' });
  check(noAck.status === 428 && noAck.data.code === 'SPEC_ACK_REQUIRED', 'Calls blocked until the agent acknowledges the spec');
  await P('a1').ok('POST', `/campaigns/${camp.id}/spec/acknowledge`);
  await P('a2').ok('POST', `/campaigns/${camp.id}/spec/acknowledge`);
  const answersYes = { [q1.id]: 'yes', [q2.id]: '$50k-$250k' };
  await P('a1').ok('POST', `/leads/${queue1[0].id}/calls`, { disposition: 'no_answer', durationSeconds: 25 });
  await P('a1').ok('POST', `/leads/${queue1[1].id}/calls`, { disposition: 'callback', followUpAt: new Date(Date.now() + 3600_000).toISOString(), notes: 'Asked to call after lunch' });
  const missing = await P('a1').req('POST', `/leads/${queue1[2].id}/calls`, { disposition: 'qualified', answers: {} });
  check(missing.status === 422 && missing.data.code === 'ANSWERS_MISSING', 'Qualified call needs the mandatory answers');
  const dq = await P('a1').ok('POST', `/leads/${queue1[2].id}/calls`, { disposition: 'qualified', answers: { [q1.id]: 'no', [q2.id]: '<$50k' } });
  check(dq.stage === 'closed', 'A disqualifying answer closes the lead');
  const qualified: string[] = [];
  for (const l of queue1.slice(3, 12)) {
    const res = await P('a1').ok('POST', `/leads/${l.id}/calls`, { disposition: 'qualified', answers: answersYes, durationSeconds: 340, recordingRef: `RC-${l.code}`, notes: 'Confirmed project and budget' });
    check(res.stage === 'qa' && res.versionNo === 1, `${l.code} qualified and frozen as version 1`);
    qualified.push(l.id);
  }
  for (const l of queue2.slice(0, 4)) {
    await P('a2').ok('POST', `/leads/${l.id}/calls`, { disposition: 'qualified', answers: answersYes, durationSeconds: 290, recordingRef: `RC-${l.code}` });
    qualified.push(l.id);
  }
  const dncLead = queue1[12];
  await P('a1').ok('POST', `/leads/${dncLead.id}/calls`, { disposition: 'do_not_contact', notes: 'Asked never to be called' });
  check(true, 'Do-not-contact recorded and added to the suppression vault');
  const optOuts = await admin.ok('GET', '/data-intelligence/dnc?source=call_opt_out&pageSize=200');
  check(optOuts.items.some((e: any) => String(e.reason).includes(dncLead.code) && e.kind === 'phone'), 'Call opt-out also written to the hashed DNC vault (phone and email)');
  // Pre-call compliance gate: a number added to the DNC vault after assignment can no longer be called.
  const gated = queue2[9];
  const gatedRecord = (await admin.ok('GET', `/leads/${gated.id}`)).record;
  await admin.ok('POST', '/data-intelligence/dnc', { value: gatedRecord.direct_phone, scope: 'global', source: 'national_registry', reason: 'Registry refresh' });
  const queue2b: any[] = await P('a2').ok('GET', '/calling/queue');
  check(!queue2b.some((l) => l.id === gated.id), 'A lead whose number joins the DNC vault disappears from the calling queue');
  const gateCheck = await P('a2').ok('POST', `/leads/${gated.id}/call-check`);
  check(gateCheck.allowed === false && gateCheck.code === 'DNC', 'Pre-call check refuses the DNC number and closes the lead');
  const gateCall = await P('a2').req('POST', `/leads/${gated.id}/calls`, { disposition: 'no_answer' });
  check(gateCall.status === 409 || gateCall.status === 422, 'Logging a call on it is refused');
  for (const l of queue2.slice(4, 8)) await P('a2').ok('POST', `/leads/${l.id}/calls`, { disposition: ['busy', 'voicemail', 'not_interested', 'interested'][queue2.indexOf(l) % 4] as string });

  console.log('\n7. QA review');
  // QA analysts and validators work assigned campaigns only (campaign scope); the campaign manager assigns them.
  const qaBefore = await P('qa').req('GET', `/campaigns/${camp.id}`);
  check(qaBefore.status === 403, 'QA analyst cannot open a campaign before being assigned to it');
  await P('cm').ok('POST', `/campaigns/${camp.id}/members`, { userId: people.qa.id, function: 'qa' });
  await P('cm').ok('POST', `/campaigns/${camp.id}/members`, { userId: people.val.id, function: 'validation' });
  const qaQueue: any[] = await P('qa').ok('GET', `/qa/queue?campaignId=${camp.id}`);
  check(qaQueue.length === 13, `QA queue holds ${qaQueue.length} submitted leads`);
  const pass = (keys: string[]) => keys.map((key) => ({ key, result: 'pass' }));
  const allPass = pass(['correct_contact', 'correct_company', 'valid_business_email', 'valid_job_title', 'valid_phone', 'qualification_met', 'survey_completed', 'recording_available']);
  const badApprove = await P('qa').req('POST', `/leads/${qualified[0]}/qa`, { decision: 'approved', checklist: [{ key: 'valid_job_title', result: 'fail' }] });
  check(badApprove.status === 422, 'QA cannot approve a lead with failed checklist items');
  for (const id of qualified.slice(0, 10)) await P('qa').ok('POST', `/leads/${id}/qa`, { decision: 'approved', checklist: allPass });
  await P('qa').ok('POST', `/leads/${qualified[10]}/qa`, { decision: 'rework', checklist: [{ key: 'valid_phone', result: 'fail', comment: 'Number goes to switchboard' }], comment: 'Get the direct dial' });
  await P('qa').ok('POST', `/leads/${qualified[11]}/qa`, { decision: 'rejected', checklist: [{ key: 'valid_job_title', result: 'fail' }], comment: 'Title is IT Support, not Director' });
  check(true, '10 approved, 1 sent for rework, 1 rejected');
  const reworkQueue: any[] = await P('a2').ok('GET', '/calling/queue');
  check(reworkQueue[0].id === qualified[10] && reworkQueue[0].stageStatus === 'rework', 'Rework lead returns to the top of the agent queue');
  const re = await P('a2').ok('POST', `/leads/${qualified[10]}/calls`, { disposition: 'qualified', answers: answersYes, corrections: { direct_phone: '+1 512 555 7788' }, recordingRef: 'RC-REWORK' });
  check(re.versionNo === 2, 'Corrected resubmission stored as version 2; version 1 kept');
  await P('qa').ok('POST', `/leads/${qualified[10]}/qa`, { decision: 'approved', checklist: allPass });

  console.log('\n8. Final validation');
  const vq: any[] = await P('val').ok('GET', `/validation/queue?campaignId=${camp.id}`);
  check(vq.length === 11, `Validation queue holds ${vq.length} leads`);
  const checks: any[] = await P('val').ok('GET', `/leads/${vq[0].id}/validation-checks`);
  check(checks.every((c) => c.passed), 'Automatic validation checks pass (fields, DNC, suppression, fatigue, geography)');
  for (const l of vq.slice(0, 10)) await P('val').ok('POST', `/leads/${l.id}/validation`, { decision: 'approved' });
  await P('val').ok('POST', `/leads/${vq[10].id}/validation`, { decision: 'send_back', comment: 'Recording reference does not open' });
  check(true, '10 approved for delivery, 1 sent back to QA');

  console.log('\n9. Client delivery');
  const elig = await P('cm').ok('GET', `/delivery/eligibility?campaignId=${camp.id}`);
  check(elig.included.length === 10, `${elig.included.length} leads eligible`);
  const batch = await P('cm').ok('POST', '/delivery/batches', { campaignId: camp.id, maxLeads: 8, deliveryMethod: 'download' });
  check(batch.included === 8, `Batch ${batch.code} built with 8 leads`);
  const cmRelease = await P('cm').req('POST', `/delivery/batches/${batch.id}/release`);
  check(cmRelease.status === 403, 'Campaign Manager cannot release to the client');
  const rel = await P('mgmt').ok('POST', `/delivery/batches/${batch.id}/release`);
  check(rel.released === 8, `Released ${rel.fileName}`);
  const file = await P('cm').req('GET', `/delivery/batches/${batch.id}/file`, undefined, true);
  const csvLines = String(file.data).trim().split(/\r\n/);
  check(csvLines.length === 9 && csvLines[0].startsWith('Lead ID,First Name,Last Name,Email Address'), 'Delivery file has the client column order and 8 rows');
  check(/,\+1512555\d{4},/.test(csvLines[1]) && !csvLines[1].includes(",'+"), 'Phone numbers reach the client file unaltered');
  const agentFile = await P('a1').req('GET', `/delivery/batches/${batch.id}/file`);
  check(agentFile.status === 403, 'Agents cannot download client files');
  const again = await P('cm').req('POST', '/delivery/batches', { campaignId: camp.id, maxLeads: 50 });
  check(again.status === 201 && again.data.included === 2, 'The next batch only contains the 2 undelivered leads');
  await P('cm').ok('POST', `/delivery/batches/${again.data.id}/void`);
  const detail = await P('am').ok('GET', `/delivery/batches/${batch.id}`);
  const items = detail.items.map((i: any, idx: number) => ({ leadId: i.leadId, decision: idx === 0 ? 'rejected' : 'accepted', reasonCode: idx === 0 ? 'wrong_title' : null }));
  const fb = await P('am').ok('POST', `/delivery/batches/${batch.id}/feedback`, { items });
  check(fb.accepted === 7 && fb.rejected === 1, 'Client feedback: 7 accepted, 1 rejected with reason');

  console.log('\n10. Dashboards, finance, audit');
  const dash = await P('mgmt').ok('GET', `/dashboard/summary?clientId=${client.id}`);
  check(dash.totals.accepted === 7 && dash.totals.delivered === 8 && dash.totals.revenue === 315, `Executive KPIs from records: delivered ${dash.totals.delivered}, accepted ${dash.totals.accepted}, revenue $${dash.totals.revenue}`);
  const agentDash = await P('a1').ok('GET', `/dashboard/summary`);
  check(agentDash.totals.revenue === null, 'Agent dashboard hides revenue');
  const finance = await P('fin').ok('GET', '/finance/campaigns');
  const fc = finance.items.find((x: any) => x.id === camp.id);
  check(fc && fc.acceptedValue === 315 && fc.campaignValue === 2250, 'Finance: campaign value $2,250, accepted value $315');
  const audLeads = await P('aud').ok('GET', `/leads?campaignId=${camp.id}`);
  check(audLeads.items.every((l: any) => !l.email || l.email.includes('***')), 'Auditor sees masked emails');
  const audWrite = await P('aud').req('POST', `/campaigns/${camp.id}/actions/pause`, { reason: 'test' });
  check(audWrite.status === 403, 'Auditor cannot change anything');
  const chain = await P('aud').ok('GET', '/admin/audit/verify');
  check(chain.valid, `Audit chain intact across ${chain.checked} entries`);
  await P('ops').ok('POST', `/campaigns/${camp.id}/actions/pause`, { reason: 'Client asked to hold calls this week' });
  const paused = await P('a1').req('POST', `/leads/${queue1[13].id}/calls`, { disposition: 'no_answer' });
  check(paused.status === 422 && paused.data.code === 'CAMPAIGN_NOT_LIVE', 'Paused campaign stops all calling');
  await P('ops').ok('POST', `/campaigns/${camp.id}/actions/resume`, {});

  console.log(`\nAll ${passed} checks passed. Demo campaign ${camp.code} left in place.`);
}

main().catch((e) => {
  console.error('\n' + (e as Error).message);
  process.exit(1);
});
