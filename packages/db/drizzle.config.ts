import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/schema.ts', './src/schema-dice.ts'],
  out: './migrations',
  // drizzle-kit needs a direct connection: on Supabase that is DATABASE_MIGRATION_URL, not the pooler.
  dbCredentials: { url: process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL || 'postgres://leadsmatics:leadsmatics@localhost:5432/leadsmatics' },
});
