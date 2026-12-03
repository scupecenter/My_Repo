import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 21a (migration 4107): cost and schedule impact on a change. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 21a: change cost and time impact', () => {
  it('seeds the two optional number fields on change_control', async () => {
    const rows = await q<{ code: string; field_type: string; section: string }>(
      db,
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'change_control' AND code IN ('cost_impact', 'time_impact_days') AND is_active ORDER BY code`,
    );
    expect(rows).toEqual([
      { code: 'cost_impact', field_type: 'number', section: 'Impact' },
      { code: 'time_impact_days', field_type: 'number', section: 'Impact' },
    ]);
  });
});
