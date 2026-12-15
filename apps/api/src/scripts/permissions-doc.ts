/**
 * Writes docs/roles-and-permissions.md from the permission catalogue and default roles in
 * packages/contracts/src/permissions.ts, so the document always matches the code.  `npm run docs:permissions -w @leadsmatics/api`
 */
import { DEFAULT_ROLES, grantToTuple, PermissionDef, PERMISSIONS, SCOPE_LABELS, SCOPES, SOD_CONFLICTS, sodConflicts, mergeGrants } from '@leadsmatics/contracts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const all = PERMISSIONS as readonly PermissionDef[];
const out: string[] = [];
out.push('# Roles and permissions', '');
out.push('Generated from `packages/contracts/src/permissions.ts` by `npm run docs:permissions -w @leadsmatics/api`. Administrators clone and edit roles in **Administration → Roles & permissions** (which also shows the full matrix and a role comparison); the API enforces every permission.', '');
out.push(`Scopes for scoped permissions: ${SCOPES.map((s) => `\`${s}\` (${SCOPE_LABELS[s]})`).join(', ')}. "Own campaigns" includes campaigns the person is assigned to on the campaign's **Team & access** tab. When a person holds several roles, each permission takes the widest scope among them.`, '');
out.push('## Permission catalogue', '', '| Module | Key | What it allows | Scoped | Sensitive | Approval |', '|---|---|---|---|---|---|');
for (const p of all) out.push(`| ${p.module} | \`${p.key}\` | ${p.label} | ${p.scoped ? 'yes' : ''} | ${p.sensitive ? 'yes' : ''} | ${p.approval ? 'yes' : ''} |`);
out.push('', '## Default roles', '');
out.push('| Role | Key | Department | Default data scope | Permissions |', '|---|---|---|---|---|');
for (const r of DEFAULT_ROLES) out.push(`| ${r.name} | \`${r.key}\` | ${r.department} | ${r.dataScope} | ${r.grants.length} |`);
for (const r of DEFAULT_ROLES) {
  out.push('', `### ${r.name} (\`${r.key}\`)`, '', `${r.description} Department: ${r.department}. Data scope: ${r.dataScope}.`, '');
  out.push('**Grants:** ' + r.grants.map(grantToTuple).map(([k, s]) => (all.find((p) => p.key === k)?.scoped ? `\`${k}\` (${s})` : `\`${k}\``)).join(', '), '');
  out.push('**Cannot:**', ...r.restrictions.map((x) => `- ${x}`));
  const c = sodConflicts(mergeGrants(r.grants.map(grantToTuple)));
  if (c.length) out.push('', `**Built-in separation-of-duties overlaps** (accepted by design; record-level checks still apply): ${c.map((x) => x.label).join('; ')}`);
}
out.push('', '## Separation-of-duties conflicts', '', 'Assigning roles that together create one of these needs an explicit acknowledgement (`acknowledgeConflicts`), which is audited. Overlaps inside a single default role are listed with that role above.', '');
for (const c of SOD_CONFLICTS) out.push(`- ${c.label}: \`${c.keys[0]}\` + \`${c.keys[1]}\``);
out.push('');
const file = path.resolve(__dirname, '../../../../docs/roles-and-permissions.md');
writeFileSync(file, out.join('\n'));
console.log(`Wrote ${file}`);
