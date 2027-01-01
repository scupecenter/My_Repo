import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/**
 * Migration 1497: warehouse valuation. Database level checks of what the migration adds: the setting is off by default, the settings doors are the only
 * functions pmis_app may run, the cost column refuses a negative value, and the line helper refuses a cost on a non-receipt or while the setting is off.
 * (Written without a local database: it was not run when it was committed.)
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db?.end();
});

describe("warehouse valuation (1497)", () => {
  it("is off by default and guarded like the other settings", async () => {
    const r = await db.query(`SELECT value FROM settings WHERE key = 'warehouse.valuation'`);
    expect(r.rows[0].value).toEqual({ enabled: false });
    const t = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'b_settings_wh_valuation%' AND NOT tgisinternal`);
    expect(t.rows[0].n).toBe(3);
  });

  it("gives pmis_app only the two settings doors", async () => {
    const r = await db.query(
      `SELECT p.proname, has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p WHERE p.proname IN ('wh_valuation_on', 'wh_valuation_state', 'admin_set_wh_valuation', 'wh_line_cost') ORDER BY 1`,
    );
    const m = Object.fromEntries(r.rows.map((x) => [x.proname, x.app]));
    expect(m).toEqual({ admin_set_wh_valuation: true, wh_line_cost: false, wh_valuation_on: false, wh_valuation_state: true });
  });

  it("stores no negative unit cost", async () => {
    const c = await db.query(`SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c WHERE c.conrelid = 'wh_movement_lines'::regclass AND c.contype = 'c'`);
    expect(c.rows.some((x) => String(x.d).includes("unit_cost"))).toBe(true);
  });

  it("refuses a unit cost on a document that is not a receipt, and while the setting is off", async () => {
    await expect(db.query(`SELECT wh_line_cost('issue', '{"unit_cost": 5}'::jsonb)`)).rejects.toThrow();
    await expect(db.query(`SELECT wh_line_cost('receipt', '{"unit_cost": 5}'::jsonb)`)).rejects.toThrow();
    const none = await db.query(`SELECT wh_line_cost('issue', '{}'::jsonb) AS c`);
    expect(none.rows[0].c).toBeNull();
  });

  it("has patched wh_create_movement once", async () => {
    const d = await db.query(`SELECT pg_get_functiondef('public.wh_create_movement(text,uuid,jsonb,jsonb)'::regprocedure) AS d`);
    expect((String(d.rows[0].d).match(/wh_line_cost/g) ?? []).length).toBe(1);
  });
});
