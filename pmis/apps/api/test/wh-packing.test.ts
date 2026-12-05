import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Warehouse inbound P2 + P3 (migration 3250): defaults, closed variant table, SSCC check, retro rule, writer validation, the patched functions. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('warehouse packing, variants and shipments', () => {
  it('is on by default with retro serials allowed', async () => {
    const c = (await db.query(`SELECT wh_packing_cfg() AS c`)).rows[0].c;
    expect(c.enabled).toBe(true);
    expect(c.retro_serials).toBe(true);
    expect(c.pallet_types.length).toBeGreaterThan(0);
  });

  it('pmis_app cannot touch the variant table and can only read the packs', async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_app', 'warehouse_item_variants', 'SELECT') AS a, has_table_privilege('pmis_app', 'wh_line_packs', 'INSERT') AS b, has_table_privilege('pmis_app', 'wh_line_packs', 'SELECT') AS c`);
    expect(r.rows[0]).toEqual({ a: false, b: false, c: true });
  });

  it('checks the SSCC digit only for 18 digits', async () => {
    const r = await db.query(`SELECT wh_sscc_ok('003123450000000011') AS good, wh_sscc_ok('003123450000000012') AS bad, wh_sscc_ok('PAL-7') AS free, wh_sscc_ok(NULL) AS nul`);
    expect(r.rows[0]).toEqual({ good: true, bad: false, free: true, nul: true });
  });

  it('wh_create_movement and wh_on_state carry the packing patch', async () => {
    const r = await db.query(`SELECT pg_get_functiondef('wh_create_movement(text, uuid, jsonb, jsonb)'::regprocedure) AS a, pg_get_functiondef('wh_on_state()'::regprocedure) AS b`);
    expect(r.rows[0].a).toContain('wh_save_line_packing');
    expect(r.rows[0].a).toContain('wh_retro_ok');
    expect(r.rows[0].b).toContain('wh_serial_box');
  });

  it('the packing writer validates the body', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [`'{"enabled": true, "retro_serials": true}'`, `'{"enabled": 1, "retro_serials": true, "pallet_types": []}'`,
        `'{"enabled": true, "retro_serials": true, "pallet_types": ["A", "a"]}'`, `'{"enabled": true, "retro_serials": true, "pallet_types": [""]}'`, `'{"enabled": true, "retro_serials": true, "pallet_types": [], "x": 1}'`]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_set_wh_packing(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('one written code means one item', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      const items = (await db.query(`SELECT id FROM warehouse_items ORDER BY item_code LIMIT 2`)).rows;
      expect(items.length).toBe(2);
      await db.query(`INSERT INTO warehouse_item_variants (item_id, code, code_norm) VALUES ($1, 'KZ00-65F/35.L3A', alias_norm('KZ00-65F/35.L3A'))`, [items[0].id]);
      await db.query('SAVEPOINT s1');
      await expect(db.query(`INSERT INTO warehouse_item_variants (item_id, code, code_norm) VALUES ($1, 'kz00 65f 35 l3a', alias_norm('kz00 65f 35 l3a'))`, [items[1].id])).rejects.toThrow();
      await db.query('ROLLBACK TO s1');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the shipment view answers with an items list', async () => {
    const r = await db.query(`SELECT wh_shipments(NULL, NULL, NULL, 5) AS r`);
    expect(Array.isArray(r.rows[0].r.items)).toBe(true);
  });
});
