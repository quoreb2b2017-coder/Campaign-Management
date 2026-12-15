import { tenants } from './schema';
import { createDb, migrationUrl } from './client';
import { ensureCampaignCatalogue } from './catalogue-seed';
import { syncDefaultRoles } from './seed-core';

/**
 * Applies new default roles, newly introduced permissions and catalogue defaults to every tenant.
 * Safe to run repeatedly; never removes a grant or changes a scope.
 * `npm run db:sync-roles -- --report` prints what would change without writing.
 */
async function main() {
  const dryRun = process.argv.includes('--report');
  const { db, pool } = createDb(migrationUrl(), 1);
  for (const t of await db.select({ id: tenants.id, name: tenants.name }).from(tenants)) {
    const changes = await syncDefaultRoles(db, t.id, { dryRun });
    console.log(`${t.name}: ${changes.length ? changes.join('; ') : dryRun ? 'no role changes would be made' : 'roles already up to date'}`);
    for (const d of changes.drift) {
      const parts = [
        d.missing.length && `not granted: ${d.missing.join(', ')}`,
        d.removedByAdmin.length && `removed by an administrator (kept removed): ${d.removedByAdmin.join(', ')}`,
        d.scopeDiffers.length && `scope differs: ${d.scopeDiffers.join(', ')}`,
        d.extra.length && `extra grants: ${d.extra.join(', ')}`,
      ].filter(Boolean);
      if (parts.length) console.log(`  ${d.role} differs from the default — ${parts.join(' | ')}`);
    }
    if (!dryRun) {
      const added = await ensureCampaignCatalogue(db, t.id);
      console.log(`${t.name}: ${added ? `${added} campaign catalogue record(s) added` : 'campaign catalogue up to date'}`);
    }
  }
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
