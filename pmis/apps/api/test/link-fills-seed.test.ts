import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 5122 (C3-01): the delivery and invoice link fills are seeded, all OFF, on three new Procurement fields. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('link fills seed', () => {
  it('seeds the three rules inactive, on declared links and existing fields of the same type', async () => {
    const r = await db.query(`SELECT f.register_key, f.link_field, f.target_field, f.source_field, f.is_active, s.field_type AS st, t.field_type AS tt
        FROM register_link_fills f
        JOIN register_fields s ON s.register_key = f.register_key AND s.code = f.source_field
        JOIN register_links l ON l.register_key = f.register_key AND l.field_code = f.link_field
        JOIN register_fields t ON t.register_key = l.target_register AND t.code = f.target_field
       WHERE f.target_field IN ('latest_invoice_no', 'latest_invoice_date', 'delivered_date') ORDER BY f.target_field, f.register_key`);
    expect(r.rows.map((x) => `${x.register_key}.${x.source_field}->${x.target_field}`)).toEqual([
      'warehouse.doc_date->delivered_date', 'invoices.invoice_date->latest_invoice_date', 'invoices.invoice_no->latest_invoice_no']);
    for (const x of r.rows) { expect(x.is_active).toBe(false); expect(x.st).toBe(x.tt); }
  });
  it('adds the three Procurement fields once, typed by hand like any field, not derived', async () => {
    const r = await db.query(`SELECT code, field_type, derived FROM register_fields WHERE register_key = 'procurement' AND code IN ('latest_invoice_no', 'latest_invoice_date', 'delivered_date') ORDER BY code`);
    expect(r.rows).toEqual([
      { code: 'delivered_date', field_type: 'date', derived: false },
      { code: 'latest_invoice_date', field_type: 'date', derived: false },
      { code: 'latest_invoice_no', field_type: 'text', derived: false }]);
  });
});
