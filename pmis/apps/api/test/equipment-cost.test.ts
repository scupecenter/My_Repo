import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1055: equipment purchase cost fields and the invoice-to-equipment link. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('equipment cost (1055)', () => {
  it('has the purchase fields and the invoice field', async () => {
    const f = await db.query("SELECT register_key, code FROM register_fields WHERE (register_key = 'tools_equipment' AND code IN ('purchase_cost', 'purchase_currency', 'purchase_date')) OR (register_key = 'invoices' AND code = 'equipment_id')");
    expect(f.rows).toHaveLength(4);
  });
  it('declares the link once, not enforced', async () => {
    const l = await db.query("SELECT target_register, same_site, enforce FROM register_links WHERE register_key = 'invoices' AND field_code = 'equipment_id'");
    expect(l.rows).toEqual([{ target_register: 'tools_equipment', same_site: false, enforce: false }]);
  });
});
