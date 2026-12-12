import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G-10 (migration 3900): warehouse_site_qty.installed follows the approved As-Built record of the site through the Warehouse link of the As-Built item. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const installed = async (site: string, code: string) =>
  Number((await db.query(`SELECT q.installed::float8 AS v FROM warehouse_site_qty q JOIN warehouse_items i ON i.id = q.item_id WHERE q.site_id = $1 AND i.item_code = $2`, [site, code])).rows[0]?.v ?? 0);

/** An As-Built register record of the site (3991: the register is the source; the typed as_built_records table is retired). The quantity keys are the q_ fields, upper-cased as As-Built item codes. */
const asBuilt = async (site: string, data: Record<string, unknown>, state = 'approved', type = 'cw_part', region = 1): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level)
     VALUES (gen_random_uuid(), 1, 'as_built', $1, $2, $3, $4, true, $5::jsonb, CASE WHEN $4 = 'approved' THEN now() END, 3) RETURNING id`,
    [type, site, region, state, JSON.stringify(data)])).rows[0].id as string;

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
      const rec = await asBuilt(site, { q_tower: 30, q_mounting_pole: '4.5', q_concrete_plain: 9 });
      expect(await installed(site, 'CW-01')).toBe(30);
      expect(await installed(site, 'CW-02')).toBe(4.5);
      // an As-Built item without a Warehouse link adds no row
      expect((await db.query(`SELECT count(*)::int AS n FROM warehouse_site_qty WHERE site_id = $1`, [site])).rows[0].n).toBe(2);
      await db.query(`UPDATE register_records SET data = '{"q_tower": 12}'::jsonb WHERE id = $1`, [rec]);
      expect(await installed(site, 'CW-01')).toBe(12);
      expect(await installed(site, 'CW-02')).toBe(0);
      // the dispatched and required quantities of the same row are not touched
      await db.query(`UPDATE warehouse_site_qty q SET required = 40, dispatched = 25 FROM warehouse_items i WHERE i.id = q.item_id AND i.item_code = 'CW-01' AND q.site_id = $1`, [site]);
      await db.query(`UPDATE register_records SET data = '{"q_tower": 15}'::jsonb WHERE id = $1`, [rec]);
      const r = (await db.query(`SELECT q.required::float8 AS req, q.dispatched::float8 AS disp, q.installed::float8 AS inst FROM warehouse_site_qty q JOIN warehouse_items i ON i.id = q.item_id WHERE i.item_code = 'CW-01' AND q.site_id = $1`, [site])).rows[0];
      expect(r).toEqual({ req: 40, disp: 25, inst: 15 });
      await db.query(`DELETE FROM register_records WHERE id = $1`, [rec]);
      expect(await installed(site, 'CW-01')).toBe(0);
    });
  });

  it('follows the item link and the active flag', async () => {
    await withSite(async (site) => {
      await asBuilt(site, { q_tower: 7 });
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
      await asBuilt(site, { q_tower: 'n/a', q_mounting_pole: -3 });
      expect(await installed(site, 'CW-01')).toBe(0);
      expect(await installed(site, 'CW-02')).toBe(0);
    });
  });

  it('is set when the As-Built record is approved, and again when it is voided or a new version becomes current', async () => {
    await withSite(async (site) => {
      const rec = await asBuilt(site, { q_tower: 30 }, 'in_review');
      expect(await installed(site, 'CW-01')).toBe(0);       // not approved: nothing counts
      await db.query(`UPDATE register_records SET state = 'approved', approved_at = now() WHERE id = $1`, [rec]);
      expect(await installed(site, 'CW-01')).toBe(30);
      // the TE part of the same site wins a shared key, a key only the CW part holds stays
      await asBuilt(site, { q_tower: 31, q_mounting_pole: 2 }, 'approved', 'te_part');
      expect(await installed(site, 'CW-01')).toBe(31);
      expect(await installed(site, 'CW-02')).toBe(2);
      await db.query(`UPDATE register_records SET is_current = false WHERE id = $1`, [rec]);
      expect(await installed(site, 'CW-01')).toBe(31);
      await db.query(`UPDATE register_records SET state = 'voided', voided_at = now() WHERE site_id = $1 AND register_key = 'as_built'`, [site]);
      expect(await installed(site, 'CW-01')).toBe(0);
      expect(await installed(site, 'CW-02')).toBe(0);
    });
  });

  it('the one-time recompute of 3991 and a record of another register do not mix', async () => {
    await withSite(async (site) => {
      await db.query(
        `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level)
         VALUES (gen_random_uuid(), 1, 'dismantle', 'cw', $1, 1, 'approved', true, '{"rfd_date": "2026-07-01", "q_tower": 99}'::jsonb, now(), 3)`, [site]);
      expect(await installed(site, 'CW-01')).toBe(0);
      await db.query('SELECT wh_sync_all_installed()');
      expect(await installed(site, 'CW-01')).toBe(0);
    });
  });

  it('sham_app cannot run the sync functions', async () => {
    const r = await db.query(`SELECT has_function_privilege('sham_app', 'wh_sync_site_installed(uuid)', 'EXECUTE') AS a, has_function_privilege('sham_app', 'wh_sync_all_installed()', 'EXECUTE') AS b`);
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });
});
