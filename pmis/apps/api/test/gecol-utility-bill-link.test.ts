import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 3b (migration 4112): a GECOL power bill can be marked and linked in Invoices. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 3b: GECOL utility bill kind and link', () => {
  it('adds the UtilityGECOL invoice kind', async () => {
    const rows = await q<{ code: string }>(
      db,
      `SELECT code FROM list_values WHERE catalogue_code = 'InvoiceKind' AND code = 'UtilityGECOL'`,
    );
    expect(rows).toEqual([{ code: 'UtilityGECOL' }]);
  });

  it('seeds invoices.gecol_record_id with a declared link to gecol, off by default', async () => {
    const fields = await q<{ code: string; is_active: boolean }>(
      db,
      `SELECT code, is_active FROM register_fields WHERE register_key = 'invoices' AND code = 'gecol_record_id'`,
    );
    expect(fields).toEqual([{ code: 'gecol_record_id', is_active: true }]);
    const links = await q<{ target_register: string; enforce: boolean; same_site: boolean }>(
      db,
      `SELECT target_register, enforce, same_site FROM register_links WHERE register_key = 'invoices' AND field_code = 'gecol_record_id'`,
    );
    expect(links).toEqual([{ target_register: 'gecol', enforce: false, same_site: true }]);
  });
});
