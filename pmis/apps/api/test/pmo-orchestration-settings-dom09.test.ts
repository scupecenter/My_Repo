import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-09: the orchestration form saved switches the engine never reads,
 * the assignment cards saved unregistered keys (422) and the board card
 * sent {enabled} objects to scalar keys. Each checkbox now changes the
 * matching readiness item and saving never returns 422.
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

describe("DOM-09 orchestration settings keys", () => {
  it("assignment keys are registered and save through the settings door", async () => {
    const admin = await plainAdmin(app, db);
    for (const [key, value] of [
      ["pmo.assignment.settings", { enabled: true, sla_hours: 12, escalation_hours: 24, inbox_limit: 25, work_types: [] }],
      ["pmo.assignment.hub.settings", { enabled: true, inbox_limit: 25, escalation_hours: 24 }],
    ] as const) {
      const res = await admin.api.call("put", "/settings/engine/value", {
        key, scope: "global", value, reason: "DOM-09 assignment save proof",
      });
      expect(res.status).not.toBe(422);
      expect([200, 201]).toContain(res.status);
      const row = (await db.query("SELECT value FROM public.settings WHERE key = $1", [key])).rows[0];
      expect(row.value.enabled).toBe(true);
    }
  });

  it("board scalar keys save as scalars, not {enabled} objects", async () => {
    const admin = await plainAdmin(app, db);
    const res = await admin.api.call("put", "/settings/engine/value", {
      key: "governance.project_board_enabled", scope: "global", value: true,
      reason: "DOM-09 board scalar proof",
    });
    expect([200, 201]).toContain(res.status);
    const row = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'governance.project_board_enabled'")).rows[0];
    expect(row.value).toBe(true);
    const policy = await admin.api.call("put", "/settings/engine/value", {
      key: "governance.project_board_default_escalation_policy", scope: "global",
      value: "pmo_then_parent", reason: "DOM-09 board policy proof",
    });
    expect([200, 201]).toContain(policy.status);
  });

  it("each require_* switch changes the matching readiness item; stray keys are rejected", async () => {
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const project = (await db.query(
      `INSERT INTO public.projects (code, name_en, name_ar, status)
       VALUES ($1, 'DOM-09 project', 'مشروع', 'draft') RETURNING id`,
      [`DOM09-${suffix}`])).rows[0];
    const before = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'pmo.project_orchestration'")).rows[0].value;
    try {
      const base = { ...before, enabled: true, require_plc_package: true,
        require_initiation_plans: false, require_wbs: false, require_wbs_dictionary: false,
        require_stage_gates: false, require_steering: false };
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(base)]);
      let ready = (await db.query("SELECT project_orchestration_readiness($1) AS j", [project.id])).rows[0].j;
      expect(ready.missing).toContain("plc_package");
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify({ ...base, require_plc_package: false })]);
      ready = (await db.query("SELECT project_orchestration_readiness($1) AS j", [project.id])).rows[0].j;
      expect(ready.missing).not.toContain("plc_package");
      expect(ready.ready).toBe(true);
      // Legacy form keys and unknown nested keys are refused by the guard.
      await expect(db.query(
        "UPDATE public.settings SET value = value || '{\"require_package\": true}'::jsonb WHERE key = 'pmo.project_orchestration'"))
        .rejects.toThrow(/unknown settings key/);
      await expect(db.query(
        `UPDATE public.settings SET value = jsonb_set(value, '{payment_milestone,pct}', '10'::jsonb)
          WHERE key = 'pmo.project_orchestration'`))
        .rejects.toThrow(/unknown settings key/);
    } finally {
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(before)]);
      await db.query("DELETE FROM public.projects WHERE id = $1", [project.id]);
    }
  });
});

// ---- DOM-09 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-09 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['settings_object_allowed_keys_guard'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(false);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT key FROM public.settings_registry WHERE key IN ('pmo.assignment.settings','pmo.assignment.hub.settings') ORDER BY key")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("INSERT INTO public.settings (key,value,updated_at) VALUES ('pmo.assignment.settings','{\"enabled\":true,\"bogus_key\":1}'::jsonb,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value"))).rejects.toThrow(/unknown settings key|privilege|policy|permission/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
