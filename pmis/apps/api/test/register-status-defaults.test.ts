import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/**
 * Migration 4220: the status-like fields carry a seeded default_value, and every
 * seeded value is an ACTIVE code of the field's own list catalogue.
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

const EXPECTED: Array<[string, string, string]> = [
  ['procurement', 'order_status', 'Active'],
  ['issues', 'issue_status', 'Open'],
  ['permits_hse', 'status', 'Applied'],
  ['risks', 'status', 'Open'],
  ['quality', 'result', 'Pending'],
  ['contractors', 'company_status', 'Active'],
  ['contractors', 'team_status', 'Active'],
  ['contractors', 'contract_status', 'Active'],
  ['hlc', 'fiber_status', 'Requested'],
  ['rf_design', 'tssr_status', 'Pending'],
  ['car_dispatcher', 'vehicle_status', 'available'],
  ['car_dispatcher', 'booking_state', 'requested'],
  ['financial_advances', 'advance_state', 'requested'],
  ['tools_equipment', 'equipment_status', 'InStore'],
  ['warranty_dlp', 'claim_status', 'None'],
];

describe('4220 register status defaults', () => {
  it('every seeded default is the expected value and an active code of its catalogue', async () => {
    const rows = (await db.query(
      `SELECT f.register_key, f.code, f.default_value #>> '{}' AS value, v.is_active AS value_active
         FROM register_fields f
         JOIN list_values v ON v.catalogue_code = f.list_catalogue AND v.code = f.default_value #>> '{}'
        WHERE (f.register_key, f.code) IN (${EXPECTED.map((_, i) => `($${2 * i + 1}, $${2 * i + 2})`).join(', ')})
        ORDER BY f.register_key, f.code`,
      EXPECTED.flatMap(([register_key, code]) => [register_key, code]),
    )).rows as Array<{ register_key: string; code: string; value: string; value_active: boolean }>;
    expect(rows.map((r) => [r.register_key, r.code, r.value] as [string, string, string]).sort()).toEqual(
      [...EXPECTED].sort(),
    );
    expect(rows.every((r) => r.value_active)).toBe(true);
  });

  it('no defaulted field lost its list catalogue', async () => {
    const rows = (await db.query(
      `SELECT count(*)::int AS n FROM register_fields
        WHERE default_value IS NOT NULL AND field_type = 'list_code' AND list_catalogue IS NULL`,
    )).rows as Array<{ n: number }>;
    expect(rows[0].n).toBe(0);
  });
});
