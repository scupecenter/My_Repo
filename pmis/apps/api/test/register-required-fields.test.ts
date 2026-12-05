import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/**
 * Migration 4221: the five fields that must never be empty and are known (or
 * defaulted) at creation are required, and the kind-conditional validation
 * code that covers the mixed-kind registers is still in place.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL as string });
  db = await superDb();
  await db.query(`SELECT pg_advisory_lock(770101)`);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const EXPECTED: Array<[string, string]> = [
  ['rf_design', 'site_type'],
  ['rf_design', 'tssr_status'],
  ['hlc', 'fiber_status'],
  ['quality', 'result'],
  ['risks', 'status'],
];

describe('4221 register required fields', () => {
  it('the five mandatory fields are required', async () => {
    const rows = (await db.query(
      `SELECT register_key, code FROM register_fields WHERE required
        AND (register_key, code) IN (${EXPECTED.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ')})
        ORDER BY register_key, code`,
      EXPECTED.flat(),
    )).rows as Array<{ register_key: string; code: string }>;
    expect(rows.map((r) => [r.register_key, r.code] as [string, string])).toEqual([...EXPECTED].sort());
  });

  it('the kind-conditional validation of the mixed-kind registers is still in place', async () => {
    const fns = (await db.query(
      `SELECT proname FROM pg_proc WHERE proname IN ('reg_validate_catalog', 'reg_validate_contractors_p4b') ORDER BY proname`,
    )).rows as Array<{ proname: string }>;
    expect(fns.map((r) => r.proname)).toEqual(['reg_validate_catalog', 'reg_validate_contractors_p4b']);
    const triggers = (await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgname = 'b_fa_rules'`,
    )).rows as Array<{ tgname: string }>;
    expect(triggers.map((r) => r.tgname)).toEqual(['b_fa_rules']);
  });
});
