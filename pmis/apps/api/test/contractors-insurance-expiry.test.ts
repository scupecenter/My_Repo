import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 8a (migration 4105): the contractor's insurance expiry date and its expiry-radar entry (off). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 8a: contractor insurance expiry', () => {
  it('seeds the optional insurance_expiry date field on contractors', async () => {
    const rows = await q<{ field_type: string; section: string }>(
      db,
      `SELECT field_type, section FROM register_fields WHERE register_key = 'contractors' AND code = 'insurance_expiry' AND is_active`,
    );
    expect(rows).toEqual([{ field_type: 'date', section: 'Contract' }]);
  });

  it('adds an expiry-radar entry for it, disabled by default', async () => {
    const rows = await q<{ enabled: boolean }>(
      db,
      `SELECT (en.value ->> 'enabled')::boolean AS enabled FROM settings st, jsonb_each(st.value -> 'registers') en
        WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = 'contractors' AND en.value ->> 'field' = 'insurance_expiry'`,
    );
    expect(rows).toEqual([{ enabled: false }]);
  });
});
