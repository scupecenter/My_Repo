import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/**
 * Migration 3823: the warehouse currency (setting warehouse.currency, default LYD). Database level checks of what the migration adds: the
 * setting is LYD by default and guarded like the other settings, pmis_app may run only the two settings doors, and the read door and the
 * write door refuse work without a signed-in actor. (Written without a local database: it was not run when it was committed.)
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db?.end();
});

describe("warehouse currency (3823)", () => {
  it("is LYD by default and guarded like the other settings", async () => {
    const r = await db.query(`SELECT value FROM settings WHERE key = 'warehouse.currency'`);
    expect(r.rows[0].value).toEqual({ code: "LYD" });
    const t = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'b_settings_wh_currency%' AND NOT tgisinternal`);
    expect(t.rows[0].n).toBe(3);
  });

  it("gives pmis_app only the two settings doors", async () => {
    const r = await db.query(
      `SELECT p.proname, has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p WHERE p.proname IN ('wh_currency', 'wh_currency_state', 'admin_set_wh_currency') ORDER BY 1`,
    );
    const m = Object.fromEntries(r.rows.map((x) => [x.proname, x.app]));
    expect(m).toEqual({ admin_set_wh_currency: true, wh_currency: false, wh_currency_state: true });
  });

  it("reads the code in force", async () => {
    const r = await db.query(`SELECT wh_currency() AS c`);
    expect(r.rows[0].c).toBe("LYD");
  });

  it("refuses the doors without a signed-in actor", async () => {
    await expect(db.query(`SELECT wh_currency_state()`)).rejects.toThrow();
    await expect(db.query(`SELECT admin_set_wh_currency('USD', 'a real reason', NULL)`)).rejects.toThrow();
  });
});
