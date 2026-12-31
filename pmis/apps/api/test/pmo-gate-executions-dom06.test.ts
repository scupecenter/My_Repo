import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-06: the manual kill/hold execution list returned 500 because
 * pmo_gate_executions_json selected q.id from a queue keyed by
 * decision_id. Kill, list with subject name/code, execute, list empty.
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

describe("DOM-06 gate executions", () => {
  it("kill queues a pending execution with subject name; execute terminates the project", async () => {
    const admin = await plainAdmin(app, db);
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: "DOM-06 gate execution test", code: `PF-${suffix}`,
      name_en: `Gate portfolio ${suffix}`, name_ar: `محفظة ${suffix}`,
    });
    expect(pf.status).toBe(201);
    const pr = await admin.api.call("post", "/pmo/projects", {
      reason: "DOM-06 gate execution test", code: `PRJ-${suffix}`,
      name_en: `Gate project ${suffix}`, name_ar: `مشروع ${suffix}`,
      portfolio_id: pf.body.id,
    });
    expect(pr.status).toBe(201);

    const gates = await admin.api.call("get", "/pmo/stage-gates/settings");
    const gateKey = gates.body.definitions?.[0]?.gate_key ?? "initiate";
    const kill = await admin.api.call("post", "/pmo/stage-gates/decisions", {
      gate_key: gateKey, subject_kind: "project", subject_id: pr.body.id,
      decision: "kill", note: "DOM-06 kill decision",
    });
    expect(kill.status).toBe(200);
    const decisionId = kill.body.id ?? kill.body.decision_id;
    expect(decisionId).toBeTruthy();

    const pending = await admin.api.call("get", "/pmo/gate-executions?state=pending_manual");
    expect(pending.status).toBe(200);
    const row = pending.body.items.find(
      (r: { decision_id: string }) => r.decision_id === decisionId);
    expect(row).toBeTruthy();
    expect(row.id).toBe(decisionId);
    expect(row.subject_code).toBe(`PRJ-${suffix}`);
    expect(row.subject_name_en).toBe(`Gate project ${suffix}`);
    expect(row.subject_name_ar).toBe(`مشروع ${suffix}`);

    const done = await admin.api.call(
      "post", `/pmo/gate-decisions/${decisionId}/execution-complete`,
      { reason: "DOM-06 execute kill" });
    expect(done.status).toBe(200);

    const after = await admin.api.call("get", "/pmo/gate-executions?state=pending_manual");
    expect(after.body.items.some(
      (r: { decision_id: string }) => r.decision_id === decisionId)).toBe(false);

    const check = await db.query("SELECT status FROM public.projects WHERE id = $1", [pr.body.id]);
    expect(check.rows[0].status).toBe("terminated");
  });
});

// ---- DOM-06 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-06 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['pmo_gate_executions_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.pmo_gate_executions_json(NULL) AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.pmo_gate_executions_json(NULL) AS j"))).rejects.toThrow(/actor|privilege/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
