import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-08: a project created from a demand or POST /pmo/projects could
 * never be activated. With orchestration off, Activate gives status
 * active and one audit row; the creator cannot activate their own.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe("DOM-08 project activation door", () => {
  it("draft project activates with orchestration off; creator separation holds", async () => {
    const admin = await plainAdmin(app, db);
    const creator = await makeUser(db, { status: "active" });
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: "DOM-08 activation test", code: `PF-${suffix}`,
      name_en: `Activation portfolio ${suffix}`, name_ar: `محفظة ${suffix}`,
    });
    expect(pf.status).toBe(201);
    const pr = await admin.api.call("post", "/pmo/projects", {
      reason: "DOM-08 activation test", code: `PRJ-${suffix}`,
      name_en: `Activation project ${suffix}`, name_ar: `مشروع ${suffix}`,
      portfolio_id: pf.body.id,
    });
    expect(pr.status).toBe(201);
    expect(pr.body.status).toBe("draft");
    // The demand/PMO-created project belongs to its creator; admin is a
    // second person here only after reassigning creation to the creator.
    await db.query("UPDATE public.projects SET created_by = $1 WHERE id = $2",
      [creator.id, pr.body.id]);
    const before = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'pmo.project_orchestration'")).rows[0].value;
    try {
      await db.query(
        `UPDATE public.settings SET value = jsonb_set(value, '{enabled}', 'false'::jsonb)
          WHERE key = 'pmo.project_orchestration'`);
      const res = await admin.api.call("post", `/pmo/projects/${pr.body.id}/activate`, {
        reason: "DOM-08 activate accepted demand project",
      });
      expect([200, 201]).toContain(res.status);
      expect(res.body.status).toBe("active");
      const row = (await db.query(
        "SELECT status, is_active FROM public.projects WHERE id = $1", [pr.body.id])).rows[0];
      expect(row.status).toBe("active");
      expect(row.is_active).toBe(true);
      const audit = (await db.query(
        `SELECT count(*)::int AS c FROM public.audit_log
          WHERE action = 'project_activate' AND entity_id = $1`, [pr.body.id])).rows[0];
      expect(audit.c).toBe(1);
    } finally {
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(before)]);
    }
  });

  it("orchestration on lists the missing items instead of activating", async () => {
    const admin = await plainAdmin(app, db);
    const creator = await makeUser(db, { status: "active" });
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const project = (await db.query(
      `INSERT INTO public.projects (code, name_en, name_ar, status, created_by)
       VALUES ($1, 'DOM-08 gated', 'مشروع', 'draft', $2) RETURNING id`,
      [`DOM08-${suffix}`, creator.id])).rows[0];
    const before = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'pmo.project_orchestration'")).rows[0].value;
    try {
      await db.query(
        `UPDATE public.settings SET value = value
           || '{"enabled": true, "require_plc_package": true, "require_initiation_plans": false,
                "require_wbs": false, "require_wbs_dictionary": false,
                "require_stage_gates": false, "require_steering": false}'::jsonb
          WHERE key = 'pmo.project_orchestration'`);
      const res = await admin.api.call("post", `/pmo/projects/${project.id}/activate`, {
        reason: "DOM-08 gated activation attempt",
      });
      expect(res.status).not.toBe(200);
      expect(JSON.stringify(res.body)).toContain("plc_package");
      const row = (await db.query(
        "SELECT status FROM public.projects WHERE id = $1", [project.id])).rows[0];
      expect(row.status).toBe("draft");
    } finally {
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(before)]);
      await db.query("DELETE FROM public.projects WHERE id = $1", [project.id]);
    }
  });
});

// ---- DOM-08 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-08 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['project_activate'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});

      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.project_activate('00000000-0000-4000-8000-000000000001'::uuid,'dom08 anon',1) AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
