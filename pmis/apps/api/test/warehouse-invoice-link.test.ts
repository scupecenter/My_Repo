import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** R-3 5a (migration 4109): the receipt points at its invoice in the Invoices register. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('R-3 5a: warehouse invoice link', () => {
  it('seeds the optional invoice_record_id field on warehouse', async () => {
    const rows = await q<{ field_type: string }>(
      db,
      `SELECT field_type FROM register_fields WHERE register_key = 'warehouse' AND code = 'invoice_record_id' AND is_active`,
    );
    expect(rows).toEqual([{ field_type: 'text' }]);
  });

  it('declares the link to the invoices register, enforce off', async () => {
    const rows = await q<{ target_register: string; enforce: boolean }>(
      db,
      `SELECT target_register, enforce FROM register_links WHERE register_key = 'warehouse' AND field_code = 'invoice_record_id'`,
    );
    expect(rows).toEqual([{ target_register: 'invoices', enforce: false }]);
  });
});
