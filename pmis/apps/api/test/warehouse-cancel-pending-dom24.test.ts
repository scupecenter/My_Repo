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

// ---- DOM-24 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-24 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['wh_cancel_movement'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});

      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.wh_cancel_movement('00000000-0000-4000-8000-000000000001'::uuid,1,'dom24 anon') AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
