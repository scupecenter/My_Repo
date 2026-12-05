import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** Automation review item 1 (migration 4282): the first proposed link-fill rule, seeded inactive. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('link-fill rule proposals (4282)', () => {
  it('seeds procurement.invoice_no as an optional field', async () => {
    const rows = await q<{ code: string; required: boolean; is_active: boolean }>(
      db,
      `SELECT code, required, is_active FROM register_fields WHERE register_key = 'procurement' AND code = 'invoice_no'`,
    );
    expect(rows).toEqual([{ code: 'invoice_no', required: false, is_active: true }]);
  });

  it('seeds the approved-invoice -> order invoice-number rule, inactive', async () => {
    const rows = await q<{ source_field: string; is_active: boolean }>(
      db,
      `SELECT source_field, is_active FROM register_link_fills WHERE register_key = 'invoices' AND link_field = 'procurement_record_id' AND target_field = 'invoice_no'`,
    );
    expect(rows).toEqual([{ source_field: 'invoice_no', is_active: false }]);
  });
});
