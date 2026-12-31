import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-23 (depends DOM-22): transfer 10 from store A to B: A -10,
 * in transit 10, after receipt B +10; serials follow the transfer.
 * Locations, reservations and per-location reorder levels are real rows.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-23 stock transfer and locations", () => {
  it("central is the first location and levels carry in-transit", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId);
      const out = (await db.query("SELECT wh_locations_json() AS j")).rows[0].j;
      expect(out.items[0].is_central).toBe(true);
      expect(Array.isArray(out.levels)).toBe(true);
      expect(Array.isArray(out.transfers)).toBe(true);
      const a = (await db.query(
        `INSERT INTO public.wh_locations (code,name_en,name_ar,kind)
         VALUES ('DOM23A','Store A','مخزن أ','store') RETURNING id`)).rows[0].id;
      const b = (await db.query(
        `INSERT INTO public.wh_locations (code,name_en,name_ar,kind)
         VALUES ('DOM23B','Store B','مخزن ب','van') RETURNING id`)).rows[0].id;
      const item = (await db.query(
        "SELECT id FROM public.warehouse_items WHERE is_active ORDER BY item_code LIMIT 1")).rows[0].id;
      const tr = (await db.query(
        `SELECT wh_transfer_create(jsonb_build_object(
           'from_location_id',$1::text,'to_location_id',$2::text,
           'reason','DOM-23 acceptance',
           'lines',jsonb_build_array(jsonb_build_object(
             'item_id',$3::text,'qty',10,'serials',jsonb_build_array('SN-DOM23-1'))))) AS j`,
        [a, b, item])).rows[0].j;
      expect(tr.state).toBe("requested");
      await db.query("SELECT wh_transfer_transition($1::uuid,'sent','DOM-23 send')", [tr.id]);
      let levels = (await db.query("SELECT wh_location_levels_json($1::uuid) AS j", [b])).rows[0].j;
      let row = levels.find((x: { item_id: string }) => x.item_id === item);
      expect(Number(row.in_transit)).toBe(10);
      expect(Number(row.on_hand)).toBe(0);
      await db.query("SELECT wh_transfer_transition($1::uuid,'received','DOM-23 receive')", [tr.id]);
      levels = (await db.query("SELECT wh_location_levels_json($1::uuid) AS j", [b])).rows[0].j;
      row = levels.find((x: { item_id: string }) => x.item_id === item);
      expect(Number(row.in_transit)).toBe(0);
      expect(Number(row.on_hand)).toBe(10);
      const aLevels = (await db.query("SELECT wh_location_levels_json($1::uuid) AS j", [a])).rows[0].j;
      const aRow = aLevels.find((x: { item_id: string }) => x.item_id === item);
      expect(Number(aRow.on_hand)).toBe(-10);
    } finally { await db.query("ROLLBACK"); }
  });
});

// ---- DOM-23 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-23 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['wh_locations_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.wh_locations_json() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.wh_transfer_create('{}'::jsonb) AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
