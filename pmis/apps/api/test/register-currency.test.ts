import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** G-C4 (4203): the finance API reads register_definitions.rules ->> 'currency' for invoices / financial_advances instead
 * of hardcoding LYD; the seeded default stays LYD, so nothing changes until an admin sets a different currency. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('register currency (G-C4)', () => {
  it('seeds currency LYD on both registers and honours an admin change', async () => {
    const r = await db.query(
      `SELECT register_key, rules ->> 'currency' AS c FROM register_definitions WHERE register_key = ANY (ARRAY['invoices', 'financial_advances']) ORDER BY register_key`,
    );
    expect(r.rows).toEqual([
      { register_key: 'financial_advances', c: 'LYD' },
      { register_key: 'invoices', c: 'LYD' },
    ]);
    await db.query(`UPDATE register_definitions SET rules = rules || '{"currency": "USD"}'::jsonb WHERE register_key = 'invoices'`);
    const c = await db.query(`SELECT rules ->> 'currency' AS c FROM register_definitions WHERE register_key = 'invoices'`);
    expect(c.rows[0].c).toBe('USD');
    await db.query(`UPDATE register_definitions SET rules = rules || '{"currency": "LYD"}'::jsonb WHERE register_key = 'invoices'`);
  });
});
