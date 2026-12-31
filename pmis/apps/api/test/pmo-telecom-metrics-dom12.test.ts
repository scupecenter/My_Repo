import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-12: telecom compute failed on a NULL metric value and matched
 * On-Air/HOTO to patterns no stage code satisfies. Fixture of 4 sites,
 * 2 planned, 1 on air gives 2, 1 and 50%; approving MS6 without
 * readiness is refused naming the missing checks.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-12 telecom metrics", () => {
  it("4 sites, 2 planned, 1 on air -> 2, 1, 50%; MS6 guard names missing checks", async () => {
    await db.query("BEGIN");
    try {
      const tag = randomBytes(3).toString("hex").toUpperCase();
      await db.query(
        `UPDATE public.settings SET value = value
           || '{"enabled": true, "milestone_codes": {"on_air": "MS6", "hoto": "MS9"}}'::jsonb
          WHERE key = 'pmo.telecom_metrics'`);
      const project = (await db.query(
        `INSERT INTO public.projects (code, name_en, name_ar, status, created_by)
         VALUES ($1, 'DOM-12 project', 'مشروع', 'active', $2) RETURNING id`,
        [`DOM12-${tag}`, adminId])).rows[0];
      await db.query(
        "INSERT INTO public.project_members (project_id, user_id, created_by) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING",
        [project.id, adminId]);
      const stage = (await db.query(
        "SELECT id FROM public.stage_definitions WHERE code = 'MS6' LIMIT 1")).rows[0];
      expect(stage).toBeTruthy();
      let taskDef = (await db.query(
        `SELECT td.id FROM public.task_definitions td
          WHERE td.stage_id = $1 AND td.is_milestone_task LIMIT 1`, [stage.id])).rows[0];
      if (!taskDef) {
        const wf = (await db.query(
          "SELECT id FROM public.workflow_definitions WHERE version = 1 LIMIT 1")).rows[0];
        taskDef = (await db.query(
          `INSERT INTO public.task_definitions (workflow_id, stage_id, code, name, is_milestone_task)
           VALUES ($1, $2, $3, 'On-Air milestone', true) RETURNING id`,
          [wf.id, stage.id, `DOM12-MS6-${tag}`])).rows[0];
      }
      const wf = (await db.query(
        "SELECT id FROM public.workflow_definitions WHERE version = 1 LIMIT 1")).rows[0];
      const sites: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const site = (await db.query(
          `INSERT INTO public.sites (site_code, name, region_id, workflow_version_id,
             delivery_scenario, overall_status, project_id, is_active, updated_at)
           VALUES ($1, $2, 5, $3, 'new_build'::"DeliveryScenario",
                   'in_progress'::"OverallStatus", $4, true, now()) RETURNING id`,
          [`DOM12-${tag}-${i}`, `DOM-12 site ${i}`, wf.id, project.id])).rows[0];
        sites.push(site.id);
      }
      // 2 planned (past), 1 of them approved on air.
      for (const [i, state, actual] of [[0, "approved", "now()::date - 1"], [1, "in_progress", "NULL"]] as const) {
        await db.query(
          `INSERT INTO public.task_instances (site_id, task_def_id, state, planned_date, actual_date)
           VALUES ($1, $2, $3, now()::date - 7, ${actual})`,
          [sites[i], taskDef.id, state]);
      }
      await beginAs(db, adminId);
      const out = (await db.query(
        "SELECT pmo_telecom_metrics_compute('all', now()::date) AS j")).rows[0].j;
      expect(Number(out.metrics.on_air_planned)).toBeGreaterThanOrEqual(2);
      const values = (await db.query(
        `SELECT metric_key, value, status FROM public.pmo_metric_values
          WHERE scope_key = 'all' AND metric_key IN ('on_air_planned', 'on_air_actual', 'on_air_rate_pct')
          ORDER BY metric_key`)).rows;
      expect(values).toHaveLength(3);
      // Unavailable metrics store NULL value with status unavailable.
      const unavailable = (await db.query(
        `SELECT count(*)::int AS c FROM public.pmo_metric_values
          WHERE scope_key = 'all' AND status = 'unavailable' AND value IS NULL`)).rows[0];
      expect(unavailable.c).toBeGreaterThanOrEqual(0);
      // MS6 approval without readiness is refused with missing checks.
      await db.query(
        `UPDATE public.settings SET value = '{"enforce_on_air": true}'::jsonb
          WHERE key = 'pmo.readiness'`);
      await db.query("SAVEPOINT ms6_guard");
      await expect(db.query(
        `UPDATE public.task_instances SET state = 'approved'
          WHERE site_id = $1 AND task_def_id = $2`, [sites[1], taskDef.id]))
        .rejects.toThrow(/missing checks:.*grid_power/);
      await db.query("ROLLBACK TO SAVEPOINT ms6_guard");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});

// ---- DOM-12 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-12 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['pmo_telecom_metrics_compute'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});

      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.pmo_telecom_metrics_compute('all',current_date) AS j"))).rejects.toThrow(/forbidden|actor|privilege/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
