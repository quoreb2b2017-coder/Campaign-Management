import { createDb, migrationUrl } from './client';
import { seedTenant } from './seed-core';

async function main() {
  const password = process.env.SEED_ADMIN_PASSWORD;
  // The admin can change it later in Profile > Change password.
  if (!password || password.length < 8) {
    throw new Error('Set SEED_ADMIN_PASSWORD (8+ characters) before seeding');
  }
  const { db, pool } = createDb(migrationUrl(), 1);
  const r = await seedTenant(db, {
    tenantName: process.env.SEED_TENANT_NAME ?? 'Quore B2B Marketing LLC',
    adminEmail: process.env.SEED_ADMIN_EMAIL ?? 'admin@quoreb2b.com',
    adminPassword: password,
  });
  await pool.end();
  console.log(`Seed complete for tenant ${r.tenantId}. Sign in as ${process.env.SEED_ADMIN_EMAIL ?? 'admin@quoreb2b.com'}; you will be asked to change the password.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
