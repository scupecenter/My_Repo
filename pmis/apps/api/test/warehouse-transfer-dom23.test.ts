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
