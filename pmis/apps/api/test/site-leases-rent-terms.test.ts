import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 27a (migration 4110): rent terms on a site lease. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 27a: lease rent terms', () => {
  it('seeds rent_amount, rent_frequency and escalation_pct on site_leases', async () => {
    const rows = await q<{ code: string; field_type: string }>(
      db,
      `SELECT code, field_type FROM register_fields WHERE register_key = 'site_leases' AND code IN ('rent_amount', 'rent_frequency', 'escalation_pct') AND is_active ORDER BY code`,
    );
    expect(rows).toEqual([
      { code: 'escalation_pct', field_type: 'number' },
      { code: 'rent_amount', field_type: 'number' },
      { code: 'rent_frequency', field_type: 'list_code' },
    ]);
  });

  it('seeds the RentFrequency catalogue', async () => {
    const rows = await q<{ code: string }>(
      db,
      `SELECT code FROM list_values WHERE catalogue_code = 'RentFrequency' ORDER BY sort_order`,
    );
    expect(rows.map((r) => r.code)).toEqual(['Monthly', 'Quarterly', 'Semiannual', 'Yearly']);
  });
});
