import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-18: switch off, one job pass writes no plc15 event (the tick
 * returns skipped); the ai48/plc15/plc22/plc28 ticks all call
 * specialist_tick_allowed. An unregistered controller fails CI through
 * controller-registration.mjs (wired in ci.yml).
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-18 switches gate ticks", () => {
  it("all four ticks are gated and plc15 writes nothing while off", async () => {
    await db.query("BEGIN");
    try {
      const defs = (await db.query(
        `SELECT proname, pg_get_functiondef(oid) AS def FROM pg_proc
          WHERE pronamespace = 'public'::regnamespace
            AND proname IN ('ai48_trigger_tick','plc15_trigger_tick',
                            'plc22_trigger_tick','plc28_trigger_tick')`)).rows;
      expect(defs).toHaveLength(4);
      for (const d of defs) expect(d.def).toContain("specialist_tick_allowed");
      await db.query(
        `INSERT INTO public.settings (key, value) VALUES
           ('system.specialist_surfaces', '{"enabled":false}'::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await beginAs(db, adminId);
      const before = (await db.query(
        "SELECT count(*)::int AS n FROM public.plc15_events")).rows[0].n;
      const out = (await db.query("SELECT plc15_trigger_tick() AS j")).rows[0].j;
      expect(out.skipped).toBe(true);
      const after = (await db.query(
        "SELECT count(*)::int AS n FROM public.plc15_events")).rows[0].n;
      expect(after).toBe(before);
    } finally { await db.query("ROLLBACK"); }
  });
});

// ---- DOM-18 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-18 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['specialist_tick_allowed'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.specialist_tick_allowed('dom18_no_such_surface') AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.specialist_tick_allowed('dom18_no_such_surface') AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
