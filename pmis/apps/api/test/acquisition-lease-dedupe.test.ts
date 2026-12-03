import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 2a (migration 4111): the lease lifecycle lives in Site Leases; the duplicated acquisition fields hide. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 2a: acquisition lease fields hidden in favour of Site Leases', () => {
  it('hides ownership_type, lease_expiry_date and site_handback_date on acquisition', async () => {
    const rows = await q<{ code: string; is_active: boolean }>(
      db,
      `SELECT code, is_active FROM register_fields WHERE register_key = 'acquisition' AND code IN ('ownership_type', 'lease_expiry_date', 'site_handback_date') ORDER BY code`,
    );
    expect(rows).toEqual([
      { code: 'lease_expiry_date', is_active: false },
      { code: 'ownership_type', is_active: false },
      { code: 'site_handback_date', is_active: false },
    ]);
  });
});
