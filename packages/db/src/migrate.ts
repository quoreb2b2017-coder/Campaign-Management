import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, migrationUrl } from './client';

async function main() {
  const { db, pool } = createDb(migrationUrl(), 1);
  const migrationsFolder = path.resolve(__dirname, '..', 'migrations');
  await migrate(db, { migrationsFolder });
  // Supabase publishes the public schema through its Data API (anon / authenticated keys).
  // Leadsmatics never uses that API: every request goes through our own API, which connects as the table owner.
  // Turning on row level security with no policies makes those keys see nothing. Runs after every migration so
  // new tables are covered too.
  const r = await pool.query(`
    do $$
    declare t record;
    begin
      for t in select tablename from pg_tables where schemaname = 'public' and not rowsecurity loop
        execute format('alter table public.%I enable row level security', t.tablename);
      end loop;
    end $$;
    select count(*)::int as n from pg_tables where schemaname = 'public' and rowsecurity`);
  const locked = (r as unknown as Array<{ rows: Array<{ n: number }> }>)[1]?.rows[0]?.n ?? 0;
  await pool.end();
  console.log(`Migrations applied. Row level security is on for ${locked} public tables (Supabase Data API sees no rows).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
