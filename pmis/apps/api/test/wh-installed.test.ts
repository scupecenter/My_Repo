import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G-10 (migration 3900): warehouse_site_qty.installed follows the approved As-Built record of the site through the Warehouse link of the As-Built item. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const installed = async (site: string, code: string) =>
  Number((await db.query(`SELECT q.installed::float8 AS v FROM warehouse_site_qty q JOIN warehouse_items i ON i.id = q.item_id WHERE q.site_id = $1 AND i.item_code = $2`, [site, code])).rows[0]?.v ?? 0);

async function withSite(fn: (site: string) => Promise<void>) {
  await db.query('BEGIN');
  try {
    const s = (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
       SELECT 'ZZ-INST-1', 'installed qty test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`)).rows[0].id as string;
    await fn(s);
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('installed quantity of a site', () => {
  it('is set from the As-Built record through the item link, and follows its changes', async () => {
    await withSite(async (site) => {
      expect(await installed(site, 'CW-01')).toBe(0);
      await db.query(`INSERT INTO as_built_records (site_id, region_id, quantities) VALUES ($1, 1, '{"TOWER": 30, "MOUNTING_POLE": "4.5", "CONCRETE_PLAIN": 9}'::jsonb)`, [site]);
      expect(await installed(site, 'CW-01')).toBe(30);
      expect(await installed(site, 'CW-02')).toBe(4.5);
      // an As-Built item without a Warehouse link adds no row
      expect((await db.query(`SELECT count(*)::int AS n FROM warehouse_site_qty WHERE site_id = $1`, [site])).rows[0].n).toBe(2);
      await db.query(`UPDATE as_built_records SET quantities = '{"TOWER": 12}'::jsonb WHERE site_id = $1`, [site]);
      expect(await installed(site, 'CW-01')).toBe(12);
      expect(await installed(site, 'CW-02')).toBe(0);
      // the dispatched and required quantities of the same row are not touched
      await db.query(`UPDATE warehouse_site_qty q SET required = 40, dispatched = 25 FROM warehouse_items i WHERE i.id = q.item_id AND i.item_code = 'CW-01' AND q.site_id = $1`, [site]);
      await db.query(`UPDATE as_built_records SET quantities = '{"TOWER": 15}'::jsonb WHERE site_id = $1`, [site]);
      const r = (await db.query(`SELECT q.required::float8 AS req, q.dispatched::float8 AS disp, q.installed::float8 AS inst FROM warehouse_site_qty q JOIN warehouse_items i ON i.id = q.item_id WHERE i.item_code = 'CW-01' AND q.site_id = $1`, [site])).rows[0];
      expect(r).toEqual({ req: 40, disp: 25, inst: 15 });
      await db.query(`DELETE FROM as_built_records WHERE site_id = $1`, [site]);
      expect(await installed(site, 'CW-01')).toBe(0);
    });
  });

  it('follows the item link and the active flag', async () => {
    await withSite(async (site) => {
      await db.query(`INSERT INTO as_built_records (site_id, region_id, quantities) VALUES ($1, 1, '{"TOWER": 7}'::jsonb)`, [site]);
      expect(await installed(site, 'CW-01')).toBe(7);
      await db.query(`UPDATE as_built_items SET is_active = false WHERE code = 'TOWER'`);
      expect(await installed(site, 'CW-01')).toBe(0);
      await db.query(`UPDATE as_built_items SET is_active = true WHERE code = 'TOWER'`);
      expect(await installed(site, 'CW-01')).toBe(7);
      await db.query(`UPDATE as_built_items SET warehouse_item_id = NULL WHERE code = 'TOWER'`);
      expect(await installed(site, 'CW-01')).toBe(0);
    });
  });

  it('ignores a value that is not a plain non-negative number', async () => {
    await withSite(async (site) => {
      await db.query(`INSERT INTO as_built_records (site_id, region_id, quantities) VALUES ($1, 1, '{"TOWER": "n/a", "MOUNTING_POLE": -3}'::jsonb)`, [site]);
      expect(await installed(site, 'CW-01')).toBe(0);
      expect(await installed(site, 'CW-02')).toBe(0);
    });
  });

  it('sham_app cannot run the sync functions', async () => {
    const r = await db.query(`SELECT has_function_privilege('sham_app', 'wh_sync_site_installed(uuid)', 'EXECUTE') AS a, has_function_privilege('sham_app', 'wh_sync_all_installed()', 'EXECUTE') AS b`);
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });
});
