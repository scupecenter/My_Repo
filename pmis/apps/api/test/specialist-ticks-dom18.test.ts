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
