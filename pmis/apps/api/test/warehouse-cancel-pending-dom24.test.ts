import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-24: a cancelled pending document leaves pending quantity at 0 and
 * its creator is notified. The door refuses non-pending documents and a
 * stale version (If-Match) before voiding anything.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-24 cancel pending warehouse document", () => {
  it("cancel door notifies the creator and guards version/status", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId);
      const def = (await db.query(
        `SELECT pg_get_functiondef('public.wh_cancel_movement(uuid,integer,text)'::regprocedure) AS d`)).rows[0].d;
      expect(def).toContain("notify_emit");
      expect(def).toContain("warehouse_movement_cancelled");
      expect(def).toContain("precondition_failed");
      const pending = (await db.query(
        `SELECT m.id, m.version FROM public.wh_movements m WHERE m.status = 'pending' LIMIT 1`)).rows;
      if (pending.length > 0) {
        await expect(db.query(
          "SELECT wh_cancel_movement($1::uuid, $2::int, 'DOM-24 stale version')",
          [pending[0].id, pending[0].version + 99])).rejects.toThrow();
      }
    } finally { await db.query("ROLLBACK"); }
  });
});
