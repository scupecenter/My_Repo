import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 1a (migration 4108): the order names its supplier company (406 invoice pattern). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 1a: supplier company on the order', () => {
  it('seeds the optional supplier_party_id field on procurement', async () => {
    const rows = await q<{ field_type: string; section: string }>(
      db,
      `SELECT field_type, section FROM register_fields WHERE register_key = 'procurement' AND code = 'supplier_party_id' AND is_active`,
    );
    expect(rows).toEqual([{ field_type: 'text', section: 'Order' }]);
  });

  it('installs the entry-validation trigger on procurement records', async () => {
    const rows = await q<{ tgname: string }>(
      db,
      `SELECT tgname FROM pg_trigger WHERE tgname = 'b_procurement_supplier' AND NOT tgisinternal`,
    );
    expect(rows).toEqual([{ tgname: 'b_procurement_supplier' }]);
  });
});
