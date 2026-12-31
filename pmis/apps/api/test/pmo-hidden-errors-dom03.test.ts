import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-03: automations no longer hide errors. The delegation-expiry tick
 * reads revoked_at (not a missing status column), the nightly
 * settings-health job is registered with the registry's real columns,
 * and the control-tower scan reports done/partial with an errors list
 * instead of silently swallowing a broken branch.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("DOM-03 hidden errors", () => {
  it("registers the nightly settings-health job", async () => {
    const r = await db.query(
      "SELECT code, label_en, cadence, is_active FROM public.job_registry WHERE code = 'settings_health_nightly'");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].cadence).toBe("daily");
    expect(r.rows[0].is_active).toBe(true);
  });

  it("delegation ending in 2 days produces one notice, not a skipped error", async () => {
    const admin = await plainAdmin(app, db);
    const suffix = Math.random().toString(36).slice(2, 8);
    await db.query(
      `INSERT INTO public.plc_delegations
         (delegator_id, delegate_id, scope_ref, valid_from, valid_to, reason, created_by)
       VALUES ($1, $2, $3, now() - interval '1 day', now() + interval '2 days', 'DOM-03 test', $4)`,
      [`delegator-${suffix}`, `delegate-${suffix}`, `scope-${suffix}`, admin.user.id]);
    const tick = await admin.api.call("post", "/pmo/ticks/delegation_expiry/run", {});
    expect(tick.status).toBe(200);
    const result = tick.body.result ?? tick.body;
    expect(result.status).toBe("done");
    expect(result.notified).toBeGreaterThanOrEqual(1);
  });

  it("control-tower scan returns a status with an errors list", async () => {
    const admin = await plainAdmin(app, db);
    const tick = await admin.api.call("post", "/pmo/ticks/control_tower_scan/run", {});
    expect(tick.status).toBe(200);
    const result = tick.body.result ?? tick.body;
    expect(["done", "partial", "skipped"]).toContain(result.status);
    if (result.status !== "skipped") expect(Array.isArray(result.errors)).toBe(true);
  });
});

// ---- DOM-03 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-03 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['pmo_control_tower_scan'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.pmo_control_tower_scan() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.pmo_delegation_expiry_tick() AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
