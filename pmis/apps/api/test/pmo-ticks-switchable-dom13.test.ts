import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-13 (depends DOM-12): telecom_metrics and delegation_expiry are
 * switchable through the table-validated door, enabling the first
 * tick activates the pmo_ticks job in the same transaction and says
 * so, control_tower_scan is no longer a tick, and an unknown code is
 * refused naming the table.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-13 ticks switchable", () => {
  it("enable telecom_metrics activates the job; control_tower_scan gone", async () => {
    await db.query("BEGIN");
    try {
      await db.query("UPDATE public.pmo_ticks SET enabled = false");
      await db.query("UPDATE public.job_registry SET is_active = false WHERE code = 'pmo_ticks'");
      await beginAs(db, adminId);
      const out = (await db.query(
        "SELECT pmo_tick_set_enabled('telecom_metrics', true, 'DOM-13 acceptance') AS j")).rows[0].j;
      expect(out.enabled).toBe(true);
      expect(out.job_active).toBe(true);
      expect(out.job_activated).toBe(true);
      const job = (await db.query(
        "SELECT is_active FROM public.job_registry WHERE code = 'pmo_ticks'")).rows[0];
      expect(job.is_active).toBe(true);
      const list = (await db.query("SELECT pmo_ticks_json() AS j")).rows[0].j;
      expect(list.job_active).toBe(true);
      const codes = list.ticks.map((t: { code: string }) => t.code);
      expect(codes).toContain("telecom_metrics");
      expect(codes).toContain("delegation_expiry");
      expect(codes).not.toContain("control_tower_scan");
      const second = (await db.query(
        "SELECT pmo_tick_set_enabled('delegation_expiry', true, 'DOM-13 acceptance') AS j")).rows[0].j;
      expect(second.job_activated).toBe(false);
      await db.query("SAVEPOINT unknown_tick");
      await expect(db.query(
        "SELECT pmo_tick_set_enabled('nope_tick', true, 'DOM-13 acceptance')"))
        .rejects.toThrow(/Unknown tick/);
      await db.query("ROLLBACK TO SAVEPOINT unknown_tick");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});

// ---- DOM-13 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-13 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['pmo_ticks_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.pmo_ticks_json() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.pmo_tick_run('dom13_no_such_tick') AS j"))).rejects.toThrow(/actor|privilege|job|admin|forbidden/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
