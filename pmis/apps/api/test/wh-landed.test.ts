import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Warehouse landed cost (migration 3580): off by default, closed table, writer validation, doors and grants. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('warehouse landed cost', () => {
  it('is off by default and allocates by value', async () => {
    const c = (await db.query(`SELECT wh_landed_cfg() AS c`)).rows[0].c;
    expect(c.enabled).toBe(false);
    expect(c.method).toBe('value');
    expect(c.kinds).toContain('customs');
    expect(c.currency).toBe('LYD');
    expect(c.post_valuation).toBe(false);
  });

  it('pmis_app can read the cost table but not write it, and the doors are granted', async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_app', 'wh_shipment_costs', 'SELECT') AS a, has_table_privilege('pmis_app', 'wh_shipment_costs', 'INSERT') AS b,
      has_function_privilege('pmis_app', 'admin_save_wh_shipment_costs(uuid, jsonb, text)', 'EXECUTE') AS c, has_function_privilege('pmis_app', 'wh_landed_apply(uuid)', 'EXECUTE') AS d`);
    expect(r.rows[0]).toEqual({ a: true, b: false, c: true, d: false });
  });

  it('the settings writer validates the body', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [`'{"enabled": true, "post_valuation": false, "method": "size", "kinds": ["a"], "currency": "LYD"}'`, `'{"enabled": 1, "post_valuation": false, "method": "qty", "kinds": ["a"], "currency": "LYD"}'`,
        `'{"enabled": true, "post_valuation": false, "method": "qty", "kinds": [], "currency": "LYD"}'`, `'{"enabled": true, "post_valuation": false, "method": "qty", "kinds": ["a", "A"], "currency": "LYD"}'`,
        `'{"enabled": true, "post_valuation": false, "method": "qty", "kinds": ["a"], "currency": "lyd"}'`, `'{"enabled": true, "post_valuation": false, "method": "qty", "kinds": ["a"], "currency": "LYD", "x": 1}'`, `'{"enabled": true, "method": "qty", "kinds": ["a"], "currency": "LYD"}'`]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_set_wh_landed(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('refuses cost lines while the switch is off', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      await expect(db.query(`SELECT admin_save_wh_shipment_costs('00000000-0000-0000-0000-000000000001'::uuid, '[]'::jsonb, 'switched off')`)).rejects.toThrow();
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('posting readers: valuation uses the order price while posting is off, finance lists nothing without costs', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      const v = (await db.query(`SELECT wh_stock_valuation(NULL) AS v`)).rows[0].v;
      expect(v.post_valuation).toBe(false);
      expect(Array.isArray(v.items)).toBe(true);
      const f = (await db.query(`SELECT wh_landed_finance(NULL, 50) AS f`)).rows[0].f;
      expect(f.orders).toEqual([]);
      expect(has(await db.query(`SELECT has_function_privilege('pmis_app', 'wh_stock_valuation(uuid)', 'EXECUTE') AS a`))).toBe(true);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
const has = (r: { rows: { a: boolean }[] }) => r.rows[0]!.a;
