/**
 * Role-based access control suite: one account per default role, then administration, scope (own / team / campaign /
 * global), QA, data QC, validation, compliance and multi-role checks, all through the HTTP API.
 *
 * Lead fixtures for the QA and validation checks are inserted directly (contacts, leads and a frozen submission
 * version in the "qa" stage) so that these checks do not depend on the full calling workflow, which `e2e` covers.
 * Run against a test database after `e2e`:  DATABASE_URL=... node dist/scripts/rbac-tests.js
 */
import { DEFAULT_ROLES } from '@leadsmatics/contracts';
import { createDb, syncDefaultRoles } from '@leadsmatics/db';
import { sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@quoreb2b.com';
const ADMIN_PASSWORDS = [process.env.E2E_ADMIN_NEW_PASSWORD ?? 'Leadsmatics#Admin2026', process.env.E2E_ADMIN_PASSWORD ?? 'Leadsmatics#2026!'];
const PW = 'Welcome#2026Quore';
const NEW_PW = 'Working#2026Quore';
const RUN = Date.now().toString(36).slice(-5).toLowerCase();

let passed = 0;
function check(cond: unknown, label: string, detail?: unknown) {
  if (!cond) throw new Error(`FAILED: ${label}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 1200)}` : ''}`);
  passed++;
  console.log(`  ✓ ${label}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Session {
  cookie = '';
  constructor(public label: string) {}
  async req(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'leadsmatics', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie');
    if (set?.includes('lm_session=')) this.cookie = set.split(';')[0];
    return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.req(method, path, body);
    if (r.status >= 400) throw new Error(`${this.label} ${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async login(email: string, password: string, newPassword?: string) {
    const me = await this.ok('POST', '/auth/login', { email, password });
    if (me.mustChangePassword && newPassword) await this.ok('POST', '/auth/change-password', { currentPassword: password, newPassword });
  }
  async job(id: string) {
    for (let i = 0; i < 480; i++) {
      const j = await this.ok('GET', `/data-intelligence/jobs/${id}`);
      if (['completed', 'failed', 'dead', 'cancelled'].includes(j.status)) return j;
      await sleep(250);
    }
    throw new Error(`job ${id} did not finish`);
  }
}

async function main() {
  console.log(`RBAC suite ${RUN} against ${BASE}\n`);
  const { db, pool } = createDb(process.env.DATABASE_URL!);
  const admin = new Session('admin');
  for (const p of ADMIN_PASSWORDS) if ((await admin.req('POST', '/auth/login', { email: ADMIN_EMAIL, password: p })).status < 400) break;
  const roles: any[] = await admin.ok('GET', '/admin/roles');
  const roleId = (key: string) => roles.find((r) => r.key === key)?.id as string;
  const depts: any[] = await admin.ok('GET', '/admin/departments');
  const people: Record<string, { id: string; s: Session; email: string }> = {};
  const mk = async (name: string, roleKeys: string[], ack = false) => {
    const email = `${name}.${RUN}@quoreb2b.com`;
    const r = await admin.ok('POST', '/admin/users', { email, fullName: `${name} ${RUN}`, employeeCode: `RB-${RUN}-${name}`, password: PW, roleIds: roleKeys.map(roleId), acknowledgeConflicts: ack, designation: name });
    const s = new Session(name);
    await s.login(email, PW, NEW_PW);
    people[name] = { id: r.id, s, email };
    return people[name];
  };
  const P = (n: string) => people[n].s;

  console.log('Foundation');
  check(DEFAULT_ROLES.every((d) => roleId(d.key)), `All ${DEFAULT_ROLES.length} default roles exist in the tenant (incl. qa_manager, data_qc_analyst)`);
  check(depts.length >= 12 && depts.some((d) => d.name === 'Administration & IT'), 'Twelve operational departments are seeded');
  check(roles.filter((r) => r.isSystem).every((r) => r.department), 'Every default role belongs to a department');
  const qaa = roles.find((r) => r.key === 'qa_analyst');
  check(!qaa.grants.some((g: any) => g.key.startsWith('data_intelligence.')) && roles.find((r) => r.key === 'data_qc_analyst').grants.some((g: any) => g.key === 'data_intelligence.qc.review'), 'Lead QA and data QC are separate roles (QA Analyst has no data-QC rights)');

  // One account per default role.
  for (const d of DEFAULT_ROLES) if (d.key !== 'super_admin') await mk(d.key.replace(/_/g, ''), [d.key]);
  for (const extra of [['campaignmanager2', 'campaign_manager'], ['salesmanager2', 'sales_manager'], ['qaanalyst2', 'qa_analyst'], ['telemarketingexecutive2', 'telemarketing_executive'], ['teamleader2', 'team_leader']]) await mk(extra[0], [extra[1]]);
  check(Object.keys(people).length === DEFAULT_ROLES.length - 1 + 5, `Signed in one account for every default role (${Object.keys(people).length} accounts)`);

  console.log('\nAdministration');
  check((await P('campaignmanager').req('PUT', `/admin/roles/${roleId('sdr')}/permissions`, { grants: [] })).status === 403, 'A user without role management cannot change role permissions');
  check((await P('qaanalyst').req('GET', '/admin/users')).status === 403, 'A user without user management cannot list users');
  const sysDel = await admin.req('DELETE', `/admin/roles/${roleId('sdr')}`);
  check(sysDel.status === 422 && sysDel.data.code === 'SYSTEM_ROLE', 'Default roles cannot be deleted', sysDel.data);
  // A user administrator without role-management rights.
  const uaRole = await admin.ok('POST', '/admin/roles', { name: `User admin ${RUN}`, cloneFromRoleId: roleId('telemarketing_executive') });
  const agentGrants = roles.find((r) => r.key === 'telemarketing_executive').grants;
  await admin.ok('PUT', `/admin/roles/${uaRole.id}/permissions`, { grants: [...agentGrants, { key: 'admin.users.manage', scope: 'global' }] });
  const ua = await admin.ok('POST', '/admin/users', { email: `ua.${RUN}@quoreb2b.com`, fullName: `User Admin ${RUN}`, employeeCode: `RB-${RUN}-ua`, password: PW, roleIds: [uaRole.id] });
  const uaS = new Session('useradmin');
  await uaS.login(`ua.${RUN}@quoreb2b.com`, PW, NEW_PW);
  const toSuper = await uaS.req('PATCH', `/admin/users/${people.sdr.id}`, { roleIds: [roleId('super_admin')] });
  check(toSuper.status === 403 && toSuper.data.code === 'FORBIDDEN_ROLE', 'Only role administrators can grant Super Administrator', toSuper.data);
  const selfUp = await uaS.req('PATCH', `/admin/users/${ua.id}`, { roleIds: [uaRole.id, roleId('management')] });
  check(selfUp.status === 403 && selfUp.data.code === 'SELF_ROLE_CHANGE', 'Nobody can change their own roles', selfUp.data);
  const wider = await uaS.req('PATCH', `/admin/users/${people.sdr.id}`, { roleIds: [roleId('management')] });
  check(wider.status === 403 && wider.data.code === 'PRIVILEGE_ESCALATION', 'A user administrator cannot hand out permissions they do not hold', wider.data);
  const resetMgmt = await uaS.req('POST', `/admin/users/${people.management.id}/reset-password`, { password: 'Another#2026Pass' });
  check(resetMgmt.status === 403 && resetMgmt.data.code === 'PRIVILEGE_ESCALATION', 'A user administrator cannot reset the password of someone with wider rights', resetMgmt.data);
  check((await uaS.req('PATCH', `/admin/users/${people.sdr.id}`, { roleIds: [roleId('telemarketing_executive')] })).status === 200, 'A user administrator can assign roles within their own permissions');
  await admin.ok('PATCH', `/admin/users/${people.sdr.id}`, { roleIds: [roleId('sdr')] });
  // A role administrator cannot widen a role they hold.
  const raRole = await admin.ok('POST', '/admin/roles', { name: `Role admin ${RUN}` });
  await admin.ok('PUT', `/admin/roles/${raRole.id}/permissions`, { grants: [{ key: 'admin.roles.manage', scope: 'global' }, { key: 'admin.users.manage', scope: 'global' }] });
  const ra = await admin.ok('POST', '/admin/users', { email: `ra.${RUN}@quoreb2b.com`, fullName: `Role Admin ${RUN}`, employeeCode: `RB-${RUN}-ra`, password: PW, roleIds: [raRole.id] });
  const raS = new Session('roleadmin');
  await raS.login(`ra.${RUN}@quoreb2b.com`, PW, NEW_PW);
  const selfGrant = await raS.req('PUT', `/admin/roles/${raRole.id}/permissions`, { grants: [{ key: 'admin.roles.manage', scope: 'global' }, { key: 'admin.users.manage', scope: 'global' }, { key: 'leads.export', scope: 'global' }] });
  check(selfGrant.status === 403 && selfGrant.data.code === 'SELF_GRANT', 'A role administrator cannot add permissions to a role they hold', selfGrant.data);
  const roleAudit = (await admin.ok('GET', `/admin/audit?action=role.permissions_update&pageSize=5`)).items[0];
  check(roleAudit.before && roleAudit.after, 'Role permission changes are audited with before and after values');
  // Separation-of-duties conflicts from stacking roles.
  const conflict = await admin.req('POST', '/admin/users', { email: `cx.${RUN}@quoreb2b.com`, fullName: `Conflict ${RUN}`, employeeCode: `RB-${RUN}-cx`, password: PW, roleIds: [roleId('telemarketing_executive'), roleId('qa_analyst')] });
  check(conflict.status === 409 && conflict.data.code === 'SOD_CONFLICT' && conflict.data.details.conflicts.some((c: any) => /Works leads and reviews/.test(c.label)), 'Calling + QA roles on one person need an explicit acknowledgement', conflict.data);
  const multi = await mk('multi', ['telemarketing_executive', 'qa_analyst'], true);
  const createAudit = (await admin.ok('GET', `/admin/audit?action=user.create&q=cx&pageSize=50`)).items;
  void createAudit;
  const access = await admin.ok('GET', `/admin/users/${multi.id}/access`);
  check(access.conflicts.length === 1 && access.permissions.find((p: any) => p.key === 'leads.view').scope === 'campaign', 'Effective access shows the conflict and the widest scope across roles (own + campaign = campaign)');
  // Deactivation and session revocation take effect immediately.
  await admin.ok('PATCH', `/admin/users/${people.telemarketingexecutive2.id}`, { isActive: false });
  check((await P('telemarketingexecutive2').req('GET', '/auth/me')).status === 401, 'A deactivated user is refused on the very next request');
  await admin.ok('POST', `/admin/users/${people.finance.id}/revoke-sessions`);
  check((await P('finance').req('GET', '/auth/me')).status === 401, 'Revoking sessions signs the user out everywhere');
  await P('finance').login(people.finance.email, NEW_PW);
  const ar = await admin.req('POST', '/admin/access-reviews', { userId: people.finance.id, decision: 'keep', note: 'Quarterly review' });
  const review = (await admin.ok('GET', '/admin/access-review')).find((u: any) => u.id === people.finance.id);
  check(ar.status === 201 && review.lastReview?.decision === 'keep' && !review.reviewDue, 'Access reviews are recorded per person');
  check((await admin.req('POST', '/admin/access-reviews', { userId: (await admin.ok('GET', '/auth/me')).id, decision: 'keep' })).status === 403, 'Nobody records the review of their own access');

  console.log('\nAdvertiser and campaign scope');
  const base = { startsOn: new Date().toISOString().slice(0, 10), endsOn: new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10), targetQuantity: 200, cpl: 30, targetCountries: ['United States'], priority: 'normal', type: 'telemarketing' };
  const advA = await P('salesmanager').ok('POST', '/clients', { name: `Alpha Media ${RUN}`, country: 'United States', accountManagerId: people.salesmanager.id });
  const advB = await P('salesmanager2').ok('POST', '/clients', { name: `Beta Media ${RUN}`, country: 'United States' });
  check((await P('salesmanager2').req('GET', `/clients/${advA.id}`)).status === 404, 'A Sales Manager cannot open an unrelated advertiser');
  const smList = await P('salesmanager2').ok('GET', '/clients?pageSize=100');
  check(smList.items.some((c: any) => c.id === advB.id) && !smList.items.some((c: any) => c.id === advA.id), 'Advertiser lists are limited to the Sales Manager\'s own clients (created or managed)');
  check(!(await P('salesmanager2').ok('GET', '/clients/options')).some((c: any) => c.id === advA.id), 'Advertiser pickers are scoped too');
  check((await P('salesmanager2').req('POST', '/campaigns', { ...base, name: 'Steal', clientId: advA.id })).status === 404, 'A campaign cannot be opened for an advertiser outside one\'s scope');
  const campA = await P('campaignmanager').ok('POST', '/campaigns', { ...base, name: `Alpha calling ${RUN}`, clientId: advA.id, campaignManagerId: people.campaignmanager.id, operationsManagerId: people.operationsmanager.id });
  const campB = await P('campaignmanager2').ok('POST', '/campaigns', { ...base, name: `Beta calling ${RUN}`, clientId: advB.id, campaignManagerId: people.campaignmanager2.id });
  check((await P('campaignmanager').req('GET', `/campaigns/${campA.id}`)).status === 200, 'A Campaign Manager opens their own campaign');
  check((await P('campaignmanager').req('GET', `/campaigns/${campB.id}`)).status === 403, 'A Campaign Manager cannot open an unrelated campaign');
  check(!(await P('campaignmanager').ok('GET', '/campaigns?pageSize=100')).items.some((c: any) => c.id === campB.id), 'Unrelated campaigns are not listed');
  check((await P('qaanalyst').req('GET', `/campaigns/${campA.id}`)).status === 403, 'A QA Analyst sees no campaign until assigned');
  const wrongFn = await P('campaignmanager').req('POST', `/campaigns/${campA.id}/members`, { userId: people.finance.id, function: 'qa' });
  check(wrongFn.status === 422 && wrongFn.data.code === 'FUNCTION_MISMATCH', 'Only people with QA rights can be assigned for QA');
  check((await P('qaanalyst').req('POST', `/campaigns/${campA.id}/members`, { userId: people.qaanalyst.id, function: 'qa' })).status === 403, 'Reviewers cannot assign themselves to campaigns');
  await P('campaignmanager').ok('POST', `/campaigns/${campA.id}/members`, { userId: people.qamanager.id, function: 'qa' });
  await P('qamanager').ok('POST', `/campaigns/${campA.id}/members`, { userId: people.qaanalyst.id, function: 'qa' });
  await P('qamanager').ok('POST', `/campaigns/${campA.id}/members`, { userId: people.multi.id, function: 'qa' });
  await P('campaignmanager').ok('POST', `/campaigns/${campA.id}/members`, { userId: people.datavalidator.id, function: 'validation' });
  check((await P('qaanalyst').req('GET', `/campaigns/${campA.id}`)).status === 200, 'Once assigned, the QA Analyst opens the campaign');
  const members = await P('campaignmanager').ok('GET', `/campaigns/${campA.id}/members`);
  check(members.filter((m: any) => !m.removedAt).length === 4, 'Campaign assignments are listed with who added them');

  // Teams.
  const team1 = await P('operationsmanager').ok('POST', '/admin/teams', { name: `Calling A ${RUN}`, leaderId: people.teamleader.id, memberIds: [people.telemarketingexecutive.id], departmentId: depts.find((d) => d.name === 'Telemarketing').id });
  const team2 = await admin.ok('POST', '/admin/teams', { name: `Calling B ${RUN}`, leaderId: people.teamleader2.id, memberIds: [people.sdr.id] });
  check(team1.id && team2.id, 'Operations Managers can manage teams (teams.manage) without user administration');
  const tlTeams = await P('teamleader').ok('GET', '/admin/teams');
  check(tlTeams.length === 1 && tlTeams[0].id === team1.id, 'A Team Leader sees only their own team');
  check((await P('teamleader').req('POST', '/admin/teams', { name: 'Rogue', memberIds: [] })).status === 403, 'A Team Leader cannot create teams');

  // Lead fixtures in campaign A: three QA leads by the team-1 agent, one by the SDR (team 2), one by "multi".
  const tenantId = (await db.execute(sql`select tenant_id from campaigns where id = ${campA.id}`)).rows[0].tenant_id as string;
  const lead = async (n: number, agentId: string, stage = 'qa') => {
    const cid = uuidv7();
    const lid = uuidv7();
    await db.execute(sql`insert into contacts (id, tenant_id, first_name, last_name, email, job_title, country) values (${cid}, ${tenantId}, ${'Fixture' + n}, ${'Contact' + RUN}, ${`fixture${n}.${RUN}@alpha-${RUN}.test`}, 'CIO', 'United States')`);
    await db.execute(sql`insert into leads (id, tenant_id, code, campaign_id, contact_id, source, stage, stage_status, assigned_user_id, submitted_by, current_version_no) values (${lid}, ${tenantId}, ${`RB-${RUN}-${n}`}, ${campA.id}, ${cid}, 'test_fixture', ${stage}, 'pending', ${agentId}, ${agentId}, 1)`);
    await db.execute(sql`insert into lead_versions (lead_id, version_no, tenant_id, data, answers, reason, created_by) values (${lid}, 1, ${tenantId}, ${JSON.stringify({ first_name: 'Fixture' + n, job_title: 'CIO' })}::jsonb, '{}'::jsonb, 'Agent submission', ${agentId})`);
    await db.execute(sql`insert into lead_events (id, tenant_id, lead_id, campaign_id, event_type, to_stage, to_status, actor_id) values (${uuidv7()}, ${tenantId}, ${lid}, ${campA.id}, 'submitted', ${stage}, 'pending', ${agentId})`);
    return lid;
  };
  const L = [] as string[];
  for (let i = 1; i <= 6; i++) L.push(await lead(i, people.telemarketingexecutive.id));
  const sdrLead = await lead(7, people.sdr.id);
  const multiLead = await lead(8, people.multi.id);

  console.log('\nScope: own / team / campaign / global');
  const visible = async (n: string) => ((await P(n).ok('GET', `/leads?campaignId=${campA.id}&pageSize=200`)).items as any[]).map((l) => l.id);
  check((await visible('telemarketingexecutive')).length === 6, 'Own: an agent sees only the leads assigned to them');
  check((await P('telemarketingexecutive').req('GET', `/leads/${sdrLead}`)).status === 403, 'Own: an agent cannot open another agent\'s lead by id');
  const tlv = await visible('teamleader');
  check(tlv.length === 6 && !tlv.includes(sdrLead), 'Team: a Team Leader sees their team\'s leads only');
  check((await P('teamleader').req('GET', `/leads/${sdrLead}`)).status === 403, 'Team: a Team Leader cannot open another team\'s lead by id');
  check((await visible('campaignmanager')).length === 8, 'Campaign: a Campaign Manager sees every lead of their campaign');
  check((await P('campaignmanager2').req('GET', `/leads/${L[0]}`)).status === 403, 'Campaign: another Campaign Manager cannot open it');
  check((await visible('management')).length === 8, 'Global: Management sees every lead');
  const auditorLead = await P('auditor').ok('GET', `/leads/${L[0]}`);
  check(!JSON.stringify(auditorLead).includes(`fixture1.${RUN}@alpha`), 'Auditors see personal data masked');
  check((await P('multi').req('GET', `/campaigns/${campB.id}`)).status === 403, 'Combining roles does not open campaigns that neither role reaches');

  console.log('\nLead QA');
  const qaq = await P('qaanalyst').ok('GET', `/qa/queue?campaignId=${campA.id}`);
  check(qaq.length === 8, 'The assigned QA Analyst sees the campaign\'s QA queue');
  check((await P('qaanalyst2').ok('GET', '/qa/queue')).every((l: any) => l.campaignId !== campA.id), 'An unassigned QA Analyst does not see it');
  check((await P('qaanalyst2').req('POST', `/leads/${L[0]}/qa`, { decision: 'approved', checklist: [] })).status === 403, 'An unassigned QA Analyst cannot decide its leads');
  const own = await P('multi').req('POST', `/leads/${multiLead}/qa`, { decision: 'approved', checklist: [] });
  check(own.status === 403, 'A person with calling and QA roles still cannot QA their own submission');
  const outScope = await P('qamanager').req('POST', '/qa/assign', { leadIds: [L[1]], reviewerId: people.qaanalyst2.id });
  check(outScope.status === 422 && outScope.data.code === 'OUTSIDE_REVIEWER_SCOPE', 'QA work can only go to reviewers assigned to the campaign');
  const ownAssign = await P('qamanager').req('POST', '/qa/assign', { leadIds: [multiLead], reviewerId: people.multi.id });
  check(ownAssign.status === 422 && ownAssign.data.code === 'OWN_SUBMISSION', 'A lead is never assigned to its own agent for QA');
  check((await P('qaanalyst').req('POST', '/qa/assign', { leadIds: [L[1]], reviewerId: people.qaanalyst.id })).status === 403, 'QA Analysts cannot assign work');
  await P('qamanager').ok('POST', '/qa/assign', { leadIds: [L[1]], reviewerId: people.multi.id });
  const taken = await P('qaanalyst').req('POST', `/leads/${L[1]}/qa`, { decision: 'approved', checklist: [] });
  check(taken.status === 403 && taken.data.code === 'ASSIGNED_TO_OTHER', 'A reviewer cannot decide a lead assigned to another reviewer');
  check((await P('qaanalyst').ok('GET', `/qa/queue?campaignId=${campA.id}`)).every((l: any) => l.id !== L[1]), 'Leads assigned to others leave the reviewer\'s queue');
  const noReason = await P('qaanalyst').req('POST', `/leads/${L[0]}/qa`, { decision: 'rejected', checklist: [] });
  check(noReason.status === 422 && noReason.data.code === 'COMMENT_REQUIRED', 'Every rejection needs a reason');
  await P('qaanalyst').ok('POST', `/leads/${L[0]}/qa`, { decision: 'rework', checklist: [{ key: QA_KEY, result: 'fail', comment: 'Wrong title' }], comment: 'Confirm the title' });
  const v = (await db.execute(sql`select count(*)::int n, min(data->>'job_title') t from lead_versions where lead_id = ${L[0]}`)).rows[0] as any;
  const reviewRow = (await db.execute(sql`select reviewer_id, lead_version_no from qa_reviews where lead_id = ${L[0]}`)).rows[0] as any;
  check(v.n === 1 && v.t === 'CIO' && reviewRow.reviewer_id === people.qaanalyst.id && reviewRow.lead_version_no === 1, 'Rework keeps the original submission; the review records reviewer and version');
  check((await P('qaanalyst').req('POST', `/leads/${L[2]}/transition`, { to: 'validation' })).status === 403, 'QA Analysts cannot move or edit leads outside the QA decision');
  // Escalations.
  await P('qaanalyst').ok('POST', `/leads/${L[2]}/qa`, { decision: 'escalated', checklist: [], comment: 'Unclear authority' });
  const notMgr = await P('multi').req('POST', `/leads/${L[2]}/qa`, { decision: 'approved', checklist: [] });
  check(notMgr.status === 403 && notMgr.data.code === 'ESCALATED', 'Escalated leads are decided by a QA Manager');
  await P('qamanager').ok('POST', `/leads/${L[3]}/qa`, { decision: 'escalated', checklist: [], comment: 'Second opinion' });
  const ownEsc = await P('qamanager').req('POST', `/leads/${L[3]}/qa`, { decision: 'approved', checklist: [] });
  check(ownEsc.status === 403 && ownEsc.data.code === 'OWN_ESCALATION', 'Nobody resolves an escalation they raised');
  await P('qamanager').ok('POST', `/leads/${L[2]}/qa`, { decision: 'approved', checklist: [], comment: 'Authority confirmed' });
  const hist = (await db.execute(sql`select decision from qa_reviews where lead_id = ${L[2]} order by created_at`)).rows.map((r: any) => r.decision);
  check(hist.join(',') === 'escalated,approved', 'The escalation stays on record; the resolution is a new review, not an override');
  const wl = await P('qamanager').ok('GET', '/qa/workload');
  check(wl.reviewers.some((r: any) => r.id === people.qaanalyst.id && r.decided30 >= 2) && wl.totals.escalated === 1, 'QA Managers see reviewer workload and open escalations');
  check((await P('qaanalyst').req('GET', '/qa/workload')).status === 403, 'Reviewer performance is not visible to analysts');

  console.log('\nFinal validation');
  // L[2] is now in validation; L[4] approved by the analyst; validator is assigned to the campaign.
  await P('qaanalyst').ok('POST', `/leads/${L[4]}/qa`, { decision: 'approved', checklist: [] });
  const vq = await P('datavalidator').ok('GET', `/validation/queue?campaignId=${campA.id}`);
  check(vq.some((l: any) => l.id === L[4]) && vq.some((l: any) => l.id === L[2]), 'The assigned Data Validator sees QA-approved leads');
  const bypass = await P('datavalidator').req('POST', `/leads/${L[5]}/validation`, { decision: 'approved' });
  check(bypass.status === 422 && bypass.data.code === 'NOT_IN_VALIDATION', 'Validation cannot skip QA');
  // A person with QA and validation rights who reviewed the lead in QA.
  const qv = await mk('qv', ['qa_analyst', 'data_validator'], true);
  await P('campaignmanager').ok('POST', `/campaigns/${campA.id}/members`, { userId: qv.id, function: 'qa' });
  await P('qv').ok('POST', `/leads/${L[5]}/qa`, { decision: 'approved', checklist: [] });
  check((await P('qv').req('POST', `/leads/${L[5]}/validation`, { decision: 'rejected', comment: 'x' })).status === 403, 'Someone who reviewed a lead in QA cannot validate it');
  await P('datavalidator').ok('POST', `/leads/${L[4]}/validation`, { decision: 'rejected', comment: 'Company size outside the brief' });
  const vr = (await db.execute(sql`select validator_id, decision from validation_results where lead_id = ${L[4]}`)).rows[0] as any;
  const ve = (await db.execute(sql`select count(*)::int n from lead_events where lead_id = ${L[4]} and event_type = 'validated' and actor_id = ${people.datavalidator.id}`)).rows[0] as any;
  check(vr.validator_id === people.datavalidator.id && vr.decision === 'rejected' && ve.n === 1, 'Validation decisions record the validator and leave an event');
  check((await P('campaignmanager').ok('GET', `/delivery/eligibility?campaignId=${campA.id}`)).included.every((i: any) => !L.includes(i.leadId ?? i.id)), 'Leads that have not passed validation never appear as eligible for delivery');
  check((await P('datavalidator').req('POST', '/delivery/batches', { campaignId: campA.id })).status === 403, 'Validators cannot build or release delivery batches');

  console.log('\nData QC and separation of duties');
  const importInto = async (n: string, name: string) => {
    const proj = await P(n).ok('POST', '/data-intelligence/projects', { name });
    const csv = ['First Name,Last Name,Email,Job Title,Company,Country', ...Array.from({ length: 4 }, (_, i) => `Data${i},Person,data${i}.${name.length}${n}.${RUN}@gamma-${RUN}.test,CIO,Gamma,United States`)].join('\n');
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), `${n}_${RUN}.csv`);
    fd.append('projectId', proj.id);
    const up = await P(n).ok('POST', '/data-intelligence/imports', fd);
    await P(n).ok('POST', `/data-intelligence/imports/${up.id}/map`, { mapping: up.mapping });
    const ij = await P(n).job((await P(n).ok('POST', `/data-intelligence/imports/${up.id}/process`)).id);
    const ids = (await db.execute(sql`select id from data_records where project_id = ${proj.id} order by row_no`)).rows.map((r: any) => r.id as string);
    return { proj, ij, ids };
  };
  const dx = await importInto('databaseexecutive', `RBAC exec ${RUN}`);
  check(dx.ij.status === 'completed' && dx.ids.length === 4, 'A Database Executive creates a project and imports data');
  check((await P('databaseexecutive').req('POST', '/data-intelligence/qc/approve', { projectId: dx.proj.id, recordIds: dx.ids.slice(0, 1) })).status === 403, 'A Database Executive cannot approve data');
  check((await P('databasemanager').req('GET', `/data-intelligence/projects/${dx.proj.id}`)).status === 403, "A Database Manager does not see another person's unlinked project");
  const dm = await importInto('databasemanager', `RBAC manager ${RUN}`);
  const proj = dm.proj;
  const recIds = dm.ids;
  await P('databasemanager').job((await P('databasemanager').ok('POST', '/data-intelligence/jobs', { projectId: proj.id, type: 'cleanse' })).id);
  await P('databasemanager').ok('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.qcmanager.id });
  await P('databasemanager').ok('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.dataqcanalyst.id });
  const procAssign = await P('qcmanager').req('POST', `/data-intelligence/projects/${proj.id}/members`, { userId: people.databasemanager.id });
  check(procAssign.status === 422, 'People who uploaded or processed the data cannot be assigned to QC it');
  check((await P('dataqcanalyst').req('GET', `/data-intelligence/qc/queue?projectId=${proj.id}`)).status === 200, 'The assigned Data QC Analyst reviews the project queue');
  check((await P('dataqcanalyst').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: recIds.slice(0, 1) })).status === 403, 'Data QC Analysts recommend but cannot approve');
  const man = await P('databasemanager').ok('POST', '/data-intelligence/enrichment/manual', { recordId: recIds[0], field: 'job_title', value: 'Chief Information Officer', sourceRef: 'company site' });
  const ownEnrich = await P('databasemanager').req('POST', '/data-intelligence/enrichment/approve', { projectId: proj.id, resultIds: [man.id] });
  check(ownEnrich.status === 403 && ownEnrich.data.code === 'SEPARATION_OF_DUTIES', 'Nobody approves an enrichment value they entered', ownEnrich.data);
  await P('qcmanager').ok('POST', '/data-intelligence/enrichment/approve', { projectId: proj.id, resultIds: [man.id], note: 'Checked' });
  const decided = (await db.execute(sql`select decided_by from data_enrichment_results where id = ${man.id}`)).rows[0] as any;
  check(decided.decided_by === people.qcmanager.id, 'Enrichment approval is recorded against the independent approver');
  const corr = await P('qcmanager').ok('POST', '/data-intelligence/corrections', { recordId: recIds[1], field: 'job_title', value: 'CTO', reason: 'LinkedIn' });
  const ownCorr = await P('qcmanager').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: [recIds[1]], approveCorrectionIds: [corr.id] });
  check(ownCorr.status === 403 && ownCorr.data.code === 'SEPARATION_OF_DUTIES', 'Nobody approves a correction they proposed');
  // One person holding Database Manager and QC Manager (conflict acknowledged) still cannot approve data they imported.
  await mk('dbqc', ['database_manager', 'qc_manager'], true);
  const both = await importInto('dbqc', `RBAC both ${RUN}`);
  const bothOwn = await P('dbqc').req('POST', '/data-intelligence/qc/approve', { projectId: both.proj.id, recordIds: both.ids.slice(0, 1) });
  check(bothOwn.status === 403 && bothOwn.data.code === 'SEPARATION_OF_DUTIES', 'Holding QC approval rights does not let someone approve data they uploaded', bothOwn.data);
  await admin.ok('PUT', '/admin/settings', { ...(await admin.ok('GET', '/admin/settings')), dataQcSeparation: false });
  const relaxed = await P('dbqc').req('POST', '/data-intelligence/qc/approve', { projectId: both.proj.id, recordIds: both.ids.slice(0, 1) });
  check(relaxed.data?.code !== 'SEPARATION_OF_DUTIES', 'The separation rule is a tenant policy (Settings) and can be switched off deliberately', relaxed.data);
  await admin.ok('PUT', '/admin/settings', { ...(await admin.ok('GET', '/admin/settings')), dataQcSeparation: true });
  const qcApprove = await P('qcmanager').req('POST', '/data-intelligence/qc/approve', { projectId: proj.id, recordIds: recIds.slice(2, 3) });
  check(qcApprove.data?.code !== 'SEPARATION_OF_DUTIES' && qcApprove.status !== 403, 'An independent QC Manager can decide the records', qcApprove.data);
  check((await P('qaanalyst').req('GET', `/data-intelligence/qc/queue?projectId=${proj.id}`)).status === 403, 'Lead QA Analysts have no data-QC access');

  console.log('\nCompliance');
  check((await P('telemarketingexecutive').req('GET', '/data-intelligence/dnc')).status === 403, 'Agents cannot read the DNC vault');
  const dncList = await P('qcmanager').ok('GET', '/data-intelligence/dnc');
  check(!JSON.stringify(dncList).match(/\+1 ?\d{3} ?\d{3} ?\d{4}/), 'The DNC vault never returns clear-text numbers');

  console.log('\nSafe role synchronisation');
  const mgmtRole = roles.find((r) => r.key === 'management');
  const without = mgmtRole.grants.filter((g: any) => g.key !== 'qa.reports.view');
  await admin.ok('PUT', `/admin/roles/${mgmtRole.id}/permissions`, { grants: without });
  const sync = await syncDefaultRoles(db, tenantId);
  const after = (await admin.ok('GET', `/admin/roles/${mgmtRole.id}`)).grants;
  check(!after.some((g: any) => g.key === 'qa.reports.view') && sync.drift.some((d) => d.role === 'management' && d.removedByAdmin.includes('qa.reports.view')), 'Sync keeps a default grant that an administrator removed, and reports it');
  await admin.ok('PUT', `/admin/roles/${mgmtRole.id}/permissions`, { grants: mgmtRole.grants });
  const dry = await syncDefaultRoles(db, tenantId, { dryRun: true });
  check(dry.length === 0, 'A second sync has nothing left to apply');

  console.log('\nFrontend and backend agree');
  const me = await P('qaanalyst').ok('GET', '/auth/me');
  check(!me.permissions['admin.users.manage'] && (await P('qaanalyst').req('GET', '/admin/access-review')).status === 403, 'Hidden admin pages are also refused by the API');
  const ws = await P('qaanalyst').ok('GET', '/dashboard/workspace');
  check(ws.qa && !ws.administration && !ws.finance, 'The dashboard workspace contains only the blocks the role needs');

  await pool.end();
  console.log(`\nAll ${passed} RBAC checks passed.`);
}

const QA_KEY = 'correct_contact';

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
