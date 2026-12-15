/**
 * Acceptance tests for the campaign-management redesign: advertisers, end clients (brands), configurable campaign
 * types and qualification models, campaign identity, and advertiser-scoped suppression with an always-on DNC.
 * Runs through the HTTP API against a running API + worker (after the e2e run or on a fresh seed):
 *   DATABASE_URL=... node dist/scripts/campaign-catalogue-tests.js
 */
import { createDb } from '@leadsmatics/db';
import { sql } from 'drizzle-orm';

const BASE = process.env.E2E_BASE ?? 'http://localhost:4000/api/v1';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@quoreb2b.com';
const ADMIN_PASSWORDS = [process.env.E2E_ADMIN_NEW_PASSWORD ?? 'Leadsmatics#Admin2026', process.env.E2E_ADMIN_PASSWORD ?? 'Leadsmatics#2026!'];
const PW = 'Welcome#2026Quore';
const NEW_PW = 'Working#2026Quore';
const RUN = Date.now().toString(36).slice(-5).toLowerCase();
const D4 = String(Date.now()).slice(-4);

let passed = 0;
function check(cond: unknown, label: string, detail?: unknown) {
  if (!cond) throw new Error(`FAILED: ${label}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 1500)}` : ''}`);
  passed++;
  console.log(`  ✓ ${label}`);
}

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
}

const today = () => new Date().toISOString().slice(0, 10);
const plus = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function main() {
  console.log(`Campaign catalogue acceptance run ${RUN} against ${BASE}\n`);
  const { db, pool } = createDb(process.env.DATABASE_URL!);
  const admin = new Session('admin');
  for (const p of ADMIN_PASSWORDS) if ((await admin.req('POST', '/auth/login', { email: ADMIN_EMAIL, password: p })).status < 400) break;
  const roles: Array<{ id: string; key: string }> = await admin.ok('GET', '/admin/roles');
  const role = (k: string) => roles.find((r) => r.key === k)!.id;
  const mk = async (key: string, roleKey: string) => {
    const email = `${key}.${RUN}@quoreb2b.com`;
    const u = await admin.ok('POST', '/admin/users', { email, fullName: `${key} ${RUN}`, employeeCode: `CC-${RUN}-${key}`, password: PW, roleIds: [role(roleKey)] });
    const s = new Session(key);
    await s.login(email, PW, NEW_PW);
    return { id: u.id as string, s };
  };
  const am = await mk('am', 'account_manager');
  const cm = await mk('cm', 'campaign_manager');
  const mgmt = await mk('mgmt', 'management');
  const dbx = await mk('dbx', 'database_executive');

  console.log('Catalogue');
  const types: any[] = await cm.s.ok('GET', '/campaign-catalogue/types');
  const models: any[] = await cm.s.ok('GET', '/campaign-catalogue/qualification-models');
  const T = (code: string) => types.find((t) => t.code === code);
  const M = (code: string) => models.find((m) => m.code === code);
  check(['mql', 'sql', 'sal', 'bant', 'bant_qualified', 'mql_bant', 'sql_bant', 'appointment_setting', 'content_syndication', 'lead_generation', 'telemarketing', 'abm', 'abx', 'intent_based', 'opportunity_generation', 'custom'].every((c) => T(c)), `Default campaign-type catalogue seeded (${types.length} types)`);
  check(['mql', 'sql', 'bant', 'bant_need', 'bant_authority', 'sal', 'appointment_qualified', 'custom'].every((c) => M(c)), `Default qualification models seeded (${models.length} models)`);
  check(M('bant').components.map((c: any) => `${c.key}:${c.requirement}`).join(',') === 'budget:mandatory,authority:mandatory,need:mandatory,timeline:mandatory', 'BANT model has Budget, Authority, Need and Timeline, all mandatory');
  check(M('bant_need').components.find((c: any) => c.key === 'need').requirement === 'mandatory' && M('bant_need').components.find((c: any) => c.key === 'budget').requirement === 'optional', 'BANT + Need: Need mandatory, other components optional');
  check(T('mql').defaultQualificationModelId === M('mql').id && T('bant').defaultQualificationModelId === M('bant').id, 'Campaign types carry a default qualification model');

  console.log('\n1. Advertiser');
  const adv = await am.s.ok('POST', '/clients', {
    name: `ABC Marketing Agency ${RUN}`, website: `abc-${RUN}.test`, industry: 'Marketing Services', country: 'United States', accountManagerId: am.id,
    primaryContactName: 'Jordan Lee', primaryContactEmail: `jordan@abc-${RUN}.test`, primaryContactPhone: '+1 212 555 0100',
    billingContactName: 'Pat Kim', billingEmail: `billing@abc-${RUN}.test`, billingContactPhone: '+1 212 555 0101', commercialTerms: 'Net 30, CPL billed monthly on accepted leads',
  });
  const advDetail = await am.s.ok('GET', `/clients/${adv.id}`);
  check(/^CL-\d{4}$/.test(adv.code) && advDetail.primaryContactName === 'Jordan Lee' && advDetail.billingContactName === 'Pat Kim' && advDetail.commercialTerms.startsWith('Net 30'), `Advertiser ${adv.code} created with primary contact, billing contact and commercial terms`);
  const io = await am.s.ok('POST', `/clients/${adv.id}/insertion-orders`, { ioNumber: `IO-ABC-${RUN}`, contractedQuantity: 3000, cpl: 45, currency: 'USD', paymentTerms: 'Net 30' });

  console.log('\n2. End clients');
  const dell = await am.s.ok('POST', '/end-clients', { name: `Dell Technologies ${RUN}`, website: `https://www.dell-${RUN}.test/en-us`, industry: 'Computer Hardware', headquartersCountry: 'United States', advertiserId: adv.id });
  const netapp = await am.s.ok('POST', '/end-clients', { name: `NetApp ${RUN}`, website: `netapp-${RUN}.test`, industry: 'Data Storage', headquartersCountry: 'United States' });
  const assocNet = await am.s.ok('POST', `/clients/${adv.id}/end-clients`, { endClientId: netapp.id });
  check(/^EC-\d{4}$/.test(dell.code) && assocNet.ok, 'Dell created directly under the advertiser; NetApp created, then associated');
  const dup = await am.s.req('POST', '/end-clients', { name: `DELL TECHNOLOGIES ${RUN}` });
  const dupDomain = await am.s.req('POST', '/end-clients', { name: 'Dell Inc.', website: `dell-${RUN}.test` });
  check(dup.status === 409 && dup.data.code === 'END_CLIENT_EXISTS' && dupDomain.status === 409 && dupDomain.data.details.endClientId === dell.id, 'A second record for the same brand (same name or root domain) is refused and points to the existing one');
  const ecList = await am.s.ok('GET', `/clients/${adv.id}/end-clients`);
  check(ecList.length === 2 && ecList.every((e: any) => e.status === 'active'), 'The advertiser lists both end clients');
  const dellRec = await am.s.ok('GET', `/end-clients/${dell.id}`);
  check(dellRec.rootDomain === `dell-${RUN}.test` && dellRec.website === `https://www.dell-${RUN}.test`, 'Website normalised and root domain derived');

  const base = { clientId: adv.id, insertionOrderId: io.id, startsOn: today(), endsOn: plus(45), targetQuantity: 500, cpl: 45, targetCountries: ['United States'], priority: 'normal', campaignManagerId: cm.id };
  console.log('\n3–5. Campaigns under ABC Marketing Agency');
  const dellMql = await cm.s.ok('POST', '/campaigns', { ...base, name: `Dell AI Infrastructure – MQL ${RUN}`, endClientId: dell.id, campaignTypeId: T('mql').id, externalCampaignId: 'ABC-DELL-0042', advertiserContactName: 'Jordan Lee', advertiserContactEmail: `jordan@abc-${RUN}.test` });
  const dm = await cm.s.ok('GET', `/campaigns/${dellMql.id}`);
  check(dm.campaignType.label === 'MQL Generation' && dm.qualificationModel?.code === 'mql' && dm.endClient.id === dell.id && dm.advertiser.id === adv.id, 'Dell MQL campaign: advertiser, end client, type and default model (MQL) recorded');
  check(dm.code !== dm.externalCampaignId && dm.externalCampaignId === 'ABC-DELL-0042' && /^LM-\d{4}-\d{5}$/.test(dm.code) && dm.id !== dm.code, 'Three distinct identifiers: UUID, internal ID (LM-…) and advertiser reference');
  const dmSpec = await cm.s.ok('GET', `/campaigns/${dellMql.id}/spec`);
  check(dmSpec.current.qualification.model.code === 'mql' && dmSpec.current.qualification.components.length === 3, 'Specification v1 carries the qualification model and its components');

  const dellBant = await cm.s.ok('POST', '/campaigns', { ...base, name: `Dell Storage – BANT ${RUN}`, endClientId: dell.id, campaignTypeId: T('bant').id });
  const db1 = await cm.s.ok('GET', `/campaigns/${dellBant.id}`);
  check(db1.qualificationModel.code === 'bant', 'Dell BANT campaign under the same advertiser uses the BANT model');
  const bantSpec = (await cm.s.ok('GET', `/campaigns/${dellBant.id}/spec`)).current;
  const tuned = { ...bantSpec.qualification, components: bantSpec.qualification.components.map((c: any) => (c.key === 'budget' ? { ...c, requirement: 'conditional', condition: 'Only for deals above $50k' } : c)) };
  await cm.s.ok('POST', `/campaigns/${dellBant.id}/spec`, { leadFields: bantSpec.leadFields, qualification: tuned, validation: bantSpec.validation, operational: bantSpec.operational, changeNote: 'Budget conditional for this programme' });
  const bantAfter = (await cm.s.ok('GET', `/campaigns/${dellBant.id}/spec`)).current;
  const modelAfter = (await cm.s.ok('GET', '/campaign-catalogue/qualification-models')).find((m: any) => m.code === 'bant');
  check(bantAfter.versionNo === 2 && bantAfter.qualification.components.find((c: any) => c.key === 'budget').requirement === 'conditional' && modelAfter.components.find((c: any) => c.key === 'budget').requirement === 'mandatory', 'A campaign tunes its BANT components in a new spec version; the catalogue model is unchanged');
  const noModel = await cm.s.req('POST', '/campaigns', { ...base, name: `Dell BANT without model ${RUN}`, endClientId: dell.id, campaignTypeId: T('bant').id, qualificationModelId: null });
  check(noModel.status === 422 && noModel.data.code === 'TYPE_REQUIREMENTS', 'A type that requires a qualification model refuses a campaign without one');

  const netSql = await cm.s.ok('POST', '/campaigns', { ...base, name: `NetApp Cloud Infrastructure – SQL ${RUN}`, endClientId: netapp.id, campaignTypeId: T('sql').id });
  check((await cm.s.ok('GET', `/campaigns/${netSql.id}`)).qualificationModel.code === 'sql', 'NetApp SQL campaign created under the same advertiser');
  const legacy = await cm.s.ok('POST', '/campaigns', { ...base, name: `Legacy client call ${RUN}`, type: 'telemarketing' });
  check((await cm.s.ok('GET', `/campaigns/${legacy.id}`)).campaignType.code === 'telemarketing', 'The historical `type` field is still accepted (maps to the catalogue)');
  const bogus = await cm.s.req('POST', '/campaigns', { ...base, name: `Unknown type ${RUN}`, type: 'not_a_type' });
  check(bogus.status === 422 && bogus.data.code === 'UNKNOWN_CAMPAIGN_TYPE', 'Unknown campaign types are refused');

  console.log('\n6. New campaign type through administration');
  const denied = await cm.s.req('POST', '/campaign-catalogue/types', { code: `pql_${RUN}`, label: 'PQL' });
  check(denied.status === 403, 'Campaign managers cannot change the catalogue');
  const pql = await mgmt.s.ok('POST', '/campaign-catalogue/types', { code: `pql_${RUN}`, label: 'PQL', description: 'Product-qualified leads', position: 15, defaultQualificationModelId: M('sql').id, workflow: ['verified', 'engaged', 'qa'], fieldRequirements: { endClient: 'required', advertiserReference: 'required' } });
  const pqlNoBrand = await cm.s.req('POST', '/campaigns', { ...base, name: `PQL without brand ${RUN}`, campaignTypeId: pql.id, externalCampaignId: 'X1' });
  check(pqlNoBrand.status === 422 && /end client/.test(pqlNoBrand.data.message), 'PQL requires an end client (its own field requirement)');
  const pqlCamp = await cm.s.ok('POST', '/campaigns', { ...base, name: `Dell – PQL ${RUN}`, campaignTypeId: pql.id, endClientId: dell.id, externalCampaignId: 'ABC-PQL-1' });
  const pc = await cm.s.ok('GET', `/campaigns/${pqlCamp.id}`);
  check(pc.campaignType.label === 'PQL' && pc.workflow.join(',') === 'sourced,verified,engaged,qualified,qa,delivery,client_review', 'PQL campaign created with the workflow configured on the type');
  await mgmt.s.ok('PATCH', `/campaign-catalogue/types/${pql.id}`, { label: 'PQL – Product Qualified' });
  const codeChange = await mgmt.s.req('PATCH', `/campaign-catalogue/types/${pql.id}`, { code: `pqlx_${RUN}` });
  check(codeChange.status === 409 && codeChange.data.code === 'CODE_IN_USE', 'A type code used by campaigns cannot change (labels can)');
  const current = (await mgmt.s.ok('GET', '/campaign-catalogue/types?includeInactive=true')).map((t: any) => t.id);
  await mgmt.s.ok('POST', '/campaign-catalogue/types/reorder', { ids: [pql.id, ...current.filter((i: string) => i !== pql.id)] });
  const reordered = await cm.s.ok('GET', '/campaign-catalogue/types');
  check(reordered[0].id === pql.id, 'Display order can be changed');

  console.log('\n7. New qualification model');
  const badModel = await mgmt.s.req('POST', '/campaign-catalogue/qualification-models', { code: `custom_enterprise_${RUN}`, label: 'Custom Enterprise Qualification', framework: 'custom', components: [{ key: 'security_review', label: 'Security review', requirement: 'conditional' }] });
  check(badModel.status === 400 && badModel.data.code === 'VALIDATION', 'A conditional component without its condition is refused');
  const cex = await mgmt.s.ok('POST', '/campaign-catalogue/qualification-models', {
    code: `custom_enterprise_${RUN}`, label: 'Custom Enterprise Qualification', framework: 'custom', description: 'Enterprise deals with procurement and security review',
    components: [
      { key: 'authority', label: 'Authority (VP+)', requirement: 'mandatory' },
      { key: 'procurement', label: 'Procurement process known', requirement: 'optional' },
      { key: 'security_review', label: 'Security review scheduled', requirement: 'conditional', condition: 'When the prospect is in a regulated industry' },
    ],
  });
  const cexCamp = await cm.s.ok('POST', '/campaigns', { ...base, name: `NetApp Enterprise ${RUN}`, endClientId: netapp.id, campaignTypeId: T('opportunity_generation').id, qualificationModelId: cex.id });
  const cexSpec = (await cm.s.ok('GET', `/campaigns/${cexCamp.id}/spec`)).current;
  check(cexSpec.qualification.model.code === `custom_enterprise_${RUN}` && cexSpec.qualification.components.length === 3, 'Custom Enterprise Qualification created and used by a campaign');
  await cm.s.ok('PATCH', `/campaigns/${cexCamp.id}`, { qualificationModelId: M('bant_authority').id });
  const switched = (await cm.s.ok('GET', `/campaigns/${cexCamp.id}/spec`)).current;
  check(switched.versionNo === 2 && switched.qualification.model.code === 'bant_authority', 'Changing a campaign\'s model starts a new spec version with that model');

  console.log('\n8. Same brand, another advertiser');
  const adv2 = await am.s.ok('POST', '/clients', { name: `XYZ Demand Partners ${RUN}`, country: 'United Kingdom', accountManagerId: am.id });
  const unconfirmed = await am.s.req('POST', `/clients/${adv2.id}/end-clients`, { endClientId: dell.id });
  check(unconfirmed.status === 409 && unconfirmed.data.code === 'CONFIRM_SHARED_BRAND' && unconfirmed.data.details.advertisers.some((a: any) => a.id === adv.id), 'Associating Dell with a second advertiser asks for confirmation and names the existing advertiser');
  await am.s.ok('POST', `/clients/${adv2.id}/end-clients`, { endClientId: dell.id, confirmSharedBrand: true, note: 'XYZ runs Dell EMEA programmes' });
  const [{ n: dellRecords }] = (await db.execute(sql`select count(*)::int n from end_clients where lower(name) like ${'dell technologies ' + RUN + '%'}`)).rows as any[];
  const dellShared = await am.s.ok('GET', `/end-clients/${dell.id}`);
  check(dellRecords === 1 && dellShared.advertisers.filter((a: any) => a.status === 'active').length === 2 && dellShared.advertisers.some((a: any) => a.sharedBrandConfirmedBy), 'One Dell record, two advertiser relationships, confirmation recorded');
  const notAssoc = await cm.s.req('POST', '/campaigns', { ...base, clientId: adv2.id, insertionOrderId: null, name: `XYZ NetApp ${RUN}`, endClientId: netapp.id, campaignTypeId: T('mql').id });
  check(notAssoc.status === 422 && notAssoc.data.code === 'END_CLIENT_NOT_ASSOCIATED', 'A campaign cannot use a brand that is not associated with its advertiser');
  const xyzDell = await cm.s.ok('POST', '/campaigns', { ...base, clientId: adv2.id, insertionOrderId: null, name: `XYZ Dell EMEA – MQL ${RUN}`, endClientId: dell.id, campaignTypeId: T('mql').id });
  const opts = await cm.s.ok('GET', `/end-clients/options?advertiserId=${adv2.id}`);
  check(opts.find((o: any) => o.id === dell.id)?.associated === true && opts.find((o: any) => o.id === netapp.id)?.associated === false && opts.find((o: any) => o.id === dell.id).advertisers.length === 2, 'Wizard options show which brands belong to the selected advertiser and every existing relationship');

  console.log('\n9–10. Advertiser-scoped suppression and the always-on DNC');
  const supEmail = `cio.${RUN}@target-${RUN}.test`;
  const dncPhone = `+1 646 555 ${D4}`;
  await admin.ok('POST', '/suppressions', { value: supEmail, clientId: adv.id, reason: 'ABC client-level opt-out' });
  await admin.ok('POST', '/data-intelligence/dnc', { value: dncPhone, scope: 'global', source: 'national_registry' });
  const importInto = async (campaignId: string, rows: string[][]) => {
    const fd = new FormData();
    const csv = ['First Name,Last Name,Email,Job Title,Company,Website,Direct Dial,Country', ...rows.map((r) => r.join(','))].join('\n');
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'audience.csv');
    const imp = await cm.s.ok('POST', `/campaigns/${campaignId}/imports`, fd);
    for (let i = 0; i < 480; i++) {
      const j = await cm.s.ok('GET', `/imports/${imp.id}`);
      if (['completed', 'failed'].includes(j.status)) return j;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('import did not finish');
  };
  const supRow = ['Casey', 'Morgan', supEmail, 'CIO', `Target ${RUN}`, `target-${RUN}.test`, '+1 512 555 7001', 'United States'];
  const dncRow = (n: number) => ['Robin', `Hale${n}`, `robin.hale${n}.${RUN}@other-${RUN}.test`, 'CTO', `Other ${RUN}`, `other-${RUN}.test`, dncPhone, 'United States'];
  const errs = (j: any) => JSON.stringify(j.errors ?? j.errorSample ?? j);
  const j1 = await importInto(dellMql.id, [supRow, dncRow(1)]);
  check(j1.createdCount === 0 && /suppression list/.test(errs(j1)) && /do-not-contact/.test(errs(j1)), 'ABC Dell campaign: the ABC-suppressed email and the DNC number are both rejected', j1);
  const j2 = await importInto(xyzDell.id, [supRow, dncRow(2)]);
  check(j2.createdCount === 1 && !/suppression list/.test(errs(j2)) && /do-not-contact/.test(errs(j2)), 'XYZ Dell campaign (same brand, other advertiser): ABC\'s suppression does not apply; DNC still does', j2);
  await cm.s.ok('PATCH', `/campaigns/${netSql.id}`, { suppressionGlobal: false, suppressionClient: false, suppressionCampaign: false });
  const ns = await cm.s.ok('GET', `/campaigns/${netSql.id}`);
  check(ns.screening.suppressionClient === false && ns.screening.globalDnc === true && ns.screening.globalDncLocked === true, 'Suppression switches turned off on one campaign; global DNC reported as on and locked');
  const j3 = await importInto(netSql.id, [supRow, dncRow(3)]);
  check(j3.createdCount === 1 && /do-not-contact/.test(errs(j3)), 'With every suppression switch off, the advertiser suppression no longer blocks but the DNC number is still rejected', j3);
  const events = await cm.s.ok('GET', `/campaigns/${netSql.id}/events`);
  check(events.some((e: any) => e.type === 'screening_config' && /Client suppression OFF/.test(e.note)), 'Changing the switches is recorded in the campaign history');

  console.log('\n11–12. Campaign identity');
  const codes = (await db.execute(sql`select code, count(*)::int n from campaigns group by code having count(*) > 1`)).rows;
  check(codes.length === 0, 'Internal campaign IDs are unique in the tenant');
  const tryCode = await cm.s.req('PATCH', `/campaigns/${dellMql.id}`, { code: 'LM-HACKED-1' });
  check(tryCode.status === 422 && tryCode.data.code === 'IMMUTABLE_CAMPAIGN_ID', 'Changing the internal ID through the API is refused');
  let dbRefused = false;
  try {
    await db.execute(sql`update campaigns set code = 'LM-HACKED-2' where id = ${dellMql.id}`);
  } catch {
    dbRefused = true;
  }
  check(dbRefused, 'The database refuses to change an internal campaign ID (trigger)');
  await cm.s.ok('PATCH', `/campaigns/${dellMql.id}/reference`, { externalCampaignId: 'ABC-DELL-0042-R2' });
  const afterRef = await cm.s.ok('GET', `/campaigns/${dellMql.id}`);
  check(afterRef.externalCampaignId === 'ABC-DELL-0042-R2' && afterRef.code === dm.code, 'Advertiser reference edited; internal ID unchanged');
  const advancedCamp = (await db.execute(sql`select id, code from campaigns where status in ('live','paused','delivery_complete','reconciled') order by created_at limit 1`)).rows[0] as any;
  if (advancedCamp) {
    await admin.ok('PATCH', `/campaigns/${advancedCamp.id}/reference`, { externalCampaignId: `PO-${RUN}` });
    const c = await admin.ok('GET', `/campaigns/${advancedCamp.id}`);
    check(c.externalCampaignId === `PO-${RUN}` && c.code === advancedCamp.code, `Reference also editable on a campaign past draft (${c.status})`);
  }

  console.log('\n13. Historical classifications');
  const legacyTypes = (await db.execute(sql`select c.id, c.type, t.label from campaigns c join campaign_types t on t.id = c.campaign_type_id where c.created_at < now() - interval '0 seconds' and c.type in ('telemarketing','content_syndication','mql')`)).rows as any[];
  check(legacyTypes.length > 0 && legacyTypes.every((r) => r.label === ({ telemarketing: 'Telemarketing', content_syndication: 'Content Syndication', mql: 'MQL Generation' } as Record<string, string>)[r.type]), 'Campaigns of historical types keep their original labels');
  await mgmt.s.ok('PATCH', `/campaign-catalogue/types/${T('lead_generation').id}`, { active: false });
  const inactiveUse = await cm.s.req('POST', '/campaigns', { ...base, name: `Inactive type ${RUN}`, campaignTypeId: T('lead_generation').id });
  check(inactiveUse.status === 422 && inactiveUse.data.code === 'CAMPAIGN_TYPE_INACTIVE', 'A deactivated type cannot be used for new campaigns');
  const allTypes = await cm.s.ok('GET', '/campaign-catalogue/types?includeInactive=true');
  check(allTypes.some((t: any) => t.code === 'lead_generation' && !t.active) && !(await cm.s.ok('GET', '/campaign-catalogue/types')).some((t: any) => t.code === 'lead_generation'), 'Deactivated types stay in the catalogue (hidden from pickers)');
  const del = await mgmt.s.req('DELETE', `/campaign-catalogue/types/${pql.id}`);
  let fkRefused = false;
  try {
    await db.execute(sql`delete from campaign_types where id = ${T('mql').id}`);
  } catch {
    fkRefused = true;
  }
  check(del.status === 404 && fkRefused, 'Types cannot be deleted: no delete endpoint, and the database keeps types used by campaigns');
  await mgmt.s.ok('PATCH', `/campaign-catalogue/types/${T('lead_generation').id}`, { active: true });

  console.log('\n14. Existing workflows');
  await cm.s.ok('POST', `/campaigns/${dellMql.id}/actions/submit`, {});
  await mgmt.s.ok('POST', `/campaigns/${dellMql.id}/actions/approve`, {});
  check((await cm.s.ok('GET', `/campaigns/${dellMql.id}`)).status === 'approved', 'Submission and four-eyes approval work for catalogue campaigns');

  console.log('\nLists and reports');
  const byAdv = await cm.s.ok('GET', `/campaigns?clientId=${adv.id}&pageSize=100`);
  check(byAdv.items.length === 6 && byAdv.items.every((c: any) => c.advertiserName === advDetail.name), 'Campaign list filters by advertiser', byAdv.items.map((c: any) => [c.name, c.advertiserName]));
  const byBrand = await cm.s.ok('GET', `/campaigns?endClientId=${dell.id}&pageSize=100`);
  check(byBrand.items.length === 4 && new Set(byBrand.items.map((c: any) => c.clientId)).size === 2, 'Filter by end client spans both advertisers');
  const byType = await cm.s.ok('GET', `/campaigns?campaignTypeId=${T('mql').id}&clientId=${adv.id}`);
  const byModel = await cm.s.ok('GET', `/campaigns?qualificationModelId=${M('bant').id}&clientId=${adv.id}`);
  const byCm = await cm.s.ok('GET', `/campaigns?campaignManagerId=${cm.id}`);
  const byCountry = await cm.s.ok('GET', `/campaigns?country=united states&clientId=${adv.id}`);
  const byDates = await cm.s.ok('GET', `/campaigns?dateFrom=${plus(400)}&clientId=${adv.id}`);
  check(byType.items.length === 1 && byModel.items.length === 1 && byCm.items.length === 7 && byCountry.items.length === 6 && byDates.items.length === 0, 'Filters by type, qualification model, campaign manager, country and date range');
  const grouped = await cm.s.ok('GET', `/campaigns?endClientId=${dell.id}&groupBy=advertiser&pageSize=100`);
  const advOrder = grouped.items.map((c: any) => c.advertiserName);
  check(JSON.stringify(advOrder) === JSON.stringify([...advOrder].sort()), 'Grouping by advertiser orders the list by advertiser');
  const row = byAdv.items.find((c: any) => c.id === dellMql.id);
  check(row.endClientName === dellRec.name && row.campaignTypeLabel === 'MQL Generation' && row.qualificationModel === 'MQL' && 'deliveredQuantity' in row, 'List rows carry advertiser, end client, type, model and delivered quantity');
  const advReport = await am.s.ok('GET', `/clients/${adv.id}/report`);
  check(advReport.totals.campaigns === 6 && advReport.totals.contractedLeads === 3000 && advReport.totals.totalSpend === advReport.campaigns.reduce((n: number, c: any) => n + c.campaignValue, 0) && advReport.byEndClient.length === 3, 'Advertiser report: campaigns, contracted leads, spend, breakdown by end client');
  const brandReport = await am.s.ok('GET', `/end-clients/${dell.id}/report`);
  check(brandReport.totals.advertisers === 2 && brandReport.byAdvertiser.length === 2 && brandReport.qualificationBreakdown.some((q: any) => q.label === 'MQL'), 'End-client report: advertisers, campaigns by advertiser, qualification breakdown');
  const noMoney = await dbx.s.req('GET', `/clients/${adv.id}/report`);
  check(noMoney.status === 403 || (noMoney.status === 200 && noMoney.data.totals.totalSpend === undefined), 'Commercial figures stay hidden from roles without commercial rights');

  await pool.end();
  console.log(`\nAll ${passed} campaign catalogue checks passed.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
