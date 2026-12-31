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
