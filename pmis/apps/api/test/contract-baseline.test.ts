import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';

/** B1 (migration 3270): the BOQ register is the contract baseline; the typed item quantity is the fallback and is never changed. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const qty = async (item: string): Promise<{ qty: string | null; source: string | null }> =>
  (await db.query(`SELECT qty::text AS qty, source FROM wh_contract_qty($1::uuid)`, [item])).rows[0];

describe('contract baseline', () => {
  it('is on by default', async () => {
    const r = await db.query(`SELECT contract_baseline_cfg() ->> 'boq_wins' AS v`);
    expect(r.rows[0].v).toBe('true');
  });
  it('an item with an approved current BOQ line takes the BOQ total; the typed quantity stays', async () => {
    await db.query('BEGIN');
    try {
      const admin = await makeAdmin(db);
      await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '*', true)`, [admin.id]);
      const it = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name, unit, serialised, contract_qty, is_active) VALUES ('B1-TEST', 'test', 'B1 test', 'pcs', false, 10, true) RETURNING id`)).rows[0].id as string;
      expect(await qty(it)).toEqual({ qty: '10.000', source: 'item' });
      for (const [n, q] of [['L1', 30], ['L2', 20]] as const) {
        await db.query(`INSERT INTO register_records (entity_id, register_key, is_current, state, is_global, data) VALUES (gen_random_uuid(), 'contract_boq', true, 'approved', true, $1::jsonb)`,
          [JSON.stringify({ boq_no: n, warehouse_item_id: it, contract_qty: q })]);
      }
      expect((await qty(it)).source).toBe('boq');
      expect(Number((await qty(it)).qty)).toBe(50);
      await db.query(`UPDATE settings SET value = '{"boq_wins": false}'::jsonb WHERE key = 'warehouse.contract_baseline'`);
      expect((await qty(it)).source).toBe('item');
      expect((await db.query(`SELECT contract_qty::text AS c FROM warehouse_items WHERE id = $1::uuid`, [it])).rows[0].c).toBe('10.000');
    } finally { await db.query('ROLLBACK'); }
  });
});
