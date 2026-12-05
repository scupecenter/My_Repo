import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 3a (migration 8062): the GECOL billing account (customer) number. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 3a: GECOL billing account number', () => {
  it('seeds the optional billing_account_no field on the gecol register', async () => {
    const rows = await q<{ field_type: string; section: string; in_list: boolean }>(
      db,
      `SELECT field_type, section, in_list FROM register_fields WHERE register_key = 'gecol' AND code = 'billing_account_no' AND is_active`,
    );
    expect(rows).toEqual([{ field_type: 'text', section: 'Meter and power-on', in_list: true }]);
  });
});
