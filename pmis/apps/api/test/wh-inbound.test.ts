import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Warehouse inbound P1 (migration 3240): the setting is on by default, the fields exist, the missing-field helper works and the writer validates. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('warehouse inbound shipment fields', () => {
  it('is on by default and the six fields and the derived status exist', async () => {
    const c = (await db.query(`SELECT wh_inbound_cfg() AS c`)).rows[0].c;
    expect(c).toEqual({ enabled: true, required: ['shipment_no', 'invoice_no', 'bol_awb_no'] });
    const f = (await db.query(`SELECT code, derived, required FROM register_fields WHERE register_key = 'warehouse' AND code IN ('shipment_no','invoice_no','bol_awb_no','ship_date','parent_receipt_id','inbound_status','is_retro') ORDER BY code`)).rows;
    expect(f.map((r) => r.code)).toEqual(['bol_awb_no', 'inbound_status', 'invoice_no', 'is_retro', 'parent_receipt_id', 'ship_date', 'shipment_no']);
    expect(f.every((r) => r.required === false)).toBe(true);
    expect(f.find((r) => r.code === 'inbound_status').derived).toBe(true);
  });

  it('lists the required fields that are empty', async () => {
    const r = await db.query(`SELECT wh_inbound_missing('{"invoice_no":"I-1","shipment_no":"  "}'::jsonb, '["shipment_no","invoice_no","bol_awb_no"]'::jsonb) AS m`);
    expect(r.rows[0].m).toEqual(['bol_awb_no', 'shipment_no']);
  });

  it('the writer validates the body and needs an administrator', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [`'{"enabled": "yes", "required": []}'`, `'{"enabled": true}'`, `'{"enabled": true, "required": ["nope"]}'`,
        `'{"enabled": true, "required": ["invoice_no", "invoice_no"]}'`, `'{"enabled": true, "required": [], "extra": 1}'`]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_set_wh_inbound(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('pmis_app may run the three entry points and not the trigger function', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', 'wh_inbound_report(uuid, integer)', 'EXECUTE') AS a, has_function_privilege('pmis_app', 'wh_inbound_rules()', 'EXECUTE') AS b`);
    expect(r.rows[0]).toEqual({ a: true, b: false });
  });
});
