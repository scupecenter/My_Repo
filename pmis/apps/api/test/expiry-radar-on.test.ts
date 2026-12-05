import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4201 (records review 2026-12-05, G-C9): the five expiry-radar sources seeded OFF by 1450 are enabled, and
 * invoices.due_date joins the radar with [30,14,7] leads. */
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

const PAIRS: Array<[string, string]> = [
  ['contractors', 'contract_end'],
  ['car_dispatcher', 'insurance_expiry'],
  ['car_dispatcher', 'permit_expiry'],
  ['car_dispatcher', 'inspection_date'],
  ['acquisition', 'lease_termination_notice_date'],
  ['invoices', 'due_date'],
];

describe('expiry radar sources on (4201, G-C9)', () => {
  it('has all six sources present and enabled, due_date with [30,14,7]', async () => {
    const r = await db.query(
      `SELECT split_part(en.key, '#', 1) AS reg, en.value ->> 'field' AS field,
              coalesce((en.value ->> 'enabled')::boolean, false) AS enabled, en.value -> 'lead_days' AS leads
         FROM public.settings st, jsonb_each(st.value -> 'registers') en
        WHERE st.key = 'expiry.radar'`,
    );
    const byPair = new Map(r.rows.map((row) => [`${row.reg}|${row.field}`, row]));
    for (const [reg, field] of PAIRS) {
      const row = byPair.get(`${reg}|${field}`);
      expect(row, `${reg}.${field}`).toBeTruthy();
      expect(row.enabled, `${reg}.${field}`).toBe(true);
    }
    expect(byPair.get('invoices|due_date').leads).toEqual([30, 14, 7]);
  });
});
