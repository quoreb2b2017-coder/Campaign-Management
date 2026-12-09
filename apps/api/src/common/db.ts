import { Global, Inject, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createDb, Database } from '@leadsmatics/db';
import { sql } from 'drizzle-orm';
import { config } from '../config';

export const DB = Symbol('DB');
export const InjectDb = () => Inject(DB);

/** A transaction handle; services accept either the db or a tx. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Executor = Database | Tx;

const { db, pool } = createDb(config.databaseUrl);

@Global()
@Module({
  providers: [{ provide: DB, useValue: db }],
  exports: [DB],
})
export class DbModule implements OnModuleInit, OnModuleDestroy {
  onModuleInit() {
    // Open a few connections up front (in the background) so the first requests skip the TLS handshake.
    const warm = Math.min(3, pool.options.max ?? 3);
    Promise.all(Array.from({ length: warm }, () => pool.connect().then((c) => c)))
      .then((clients) => clients.forEach((c) => c.release()))
      .catch(() => undefined);
  }

  async onModuleDestroy() {
    await pool.end();
  }
}

export async function ping(): Promise<boolean> {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

/** Run a raw query and return typed rows. */
export async function rows<T = Record<string, unknown>>(ex: Executor, q: ReturnType<typeof sql>): Promise<T[]> {
  const r = (await ex.execute(q)) as unknown as { rows: T[] };
  return r.rows;
}

export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
