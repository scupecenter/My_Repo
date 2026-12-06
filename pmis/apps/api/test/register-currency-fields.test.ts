import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/**
 * Migration 4223: the nine registers whose money field had no currency field
 * now carry one (list LYD/USD/EUR, default LYD), and the financial_advances
 * read projection keeps a stored currency instead of always forcing LYD.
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

const EXPECTED: Array<[string, string, number]> = [
  ['financial_advances', 'Advance', 85],
  ['gecol', 'Notice and works', 88],
  ['hlc', 'Installation and test', 78],
  ['quality', 'Result and closure', 116],
  ['risks', 'Response', 116],
  ['change_control', 'Values', 63],
  ['dismantle', 'Close', 77],
  ['car_dispatcher', 'Booking', 289],
  ['tools_equipment', 'Equipment', 37],
];

describe('4223 register currency fields', () => {
  it('the nine currency fields exist as LYD/USD/EUR lists defaulting to LYD', async () => {
    const rows = (await db.query(
      `SELECT register_key, section, sort_order, options, default_value #>> '{}' AS default_value
         FROM register_fields WHERE code = 'currency' AND field_type = 'list'
          AND register_key IN (${EXPECTED.map((_, i) => `$${i + 1}`).join(', ')})
        ORDER BY register_key`,
      EXPECTED.map(([register_key]) => register_key),
    )).rows as Array<{ register_key: string; section: string; sort_order: number; options: string[]; default_value: string }>;
    expect(rows.map((r) => [r.register_key, r.section, r.sort_order] as [string, string, number])).toEqual(
      [...EXPECTED].sort((a, b) => a[0].localeCompare(b[0])),
    );
    for (const r of rows) {
      expect(r.options).toEqual(['LYD', 'USD', 'EUR']);
      expect(r.default_value).toBe('LYD');
    }
  });

  it('reg_data_for keeps a stored currency and defaults to LYD when none is stored', async () => {
    const mk = async (data: Record<string, unknown>) =>
      (await db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, is_global, levels_required, data, custom, created_by, level_opened_at)
         VALUES (gen_random_uuid(), 'financial_advances', 'advance', true, 1, $1::jsonb, '{}'::jsonb, NULL, now())
         RETURNING id, entity_id, data`,
        [JSON.stringify(data)],
      )).rows[0] as { id: string; entity_id: string; data: Record<string, unknown> };
    const usd = await mk({ requested_amount: 100, currency: 'USD' });
    const plain = await mk({ requested_amount: 100 });
    const resolved = async (row: { id: string; entity_id: string; data: Record<string, unknown> }) =>
      (await db.query(`SELECT reg_data_for($1, 'financial_advances', 'advance', $2, $3::jsonb) ->> 'currency' AS currency`,
        [row.id, row.entity_id, JSON.stringify(row.data)])).rows[0].currency as string;
    expect(await resolved(usd)).toBe('USD');
    expect(await resolved(plain)).toBe('LYD');
  });
});
