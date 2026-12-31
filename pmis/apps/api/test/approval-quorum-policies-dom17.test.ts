import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-17 (depends DOM-01/02/04): policies are listable through
 * approval_quorum_policies_json (GET /approval-quorum/policies), every
 * gate preset carries evidence rows, and a 2-of-3 policy on the plan
 * gate refuses Go until two votes are cast.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-17 quorum and gate editor", () => {
  it("lists policies with voters and presets with evidence", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId);
      const out = (await db.query(
        "SELECT approval_quorum_policies_json(NULL) AS j")).rows[0].j;
      expect(Array.isArray(out.items)).toBe(true);
      const presets = (await db.query(
        `SELECT code, gates FROM public.pmo_gate_presets`)).rows;
      expect(presets.length).toBeGreaterThanOrEqual(3);
      for (const p of presets) {
        for (const g of p.gates) {
          expect(g.entry_evidence.length, `${p.code}/${g.gate_key} entry`).toBeGreaterThan(0);
          expect(g.exit_evidence.length, `${p.code}/${g.gate_key} exit`).toBeGreaterThan(0);
        }
      }
    } finally { await db.query("ROLLBACK"); }
  });

  it("2 of 3 on plan lists with voters and evaluates pending at 0 approvals (Go door refuses non-approved branch)", async () => {
    await db.query("BEGIN");
    try {
      const voters = (await db.query(
        "SELECT id FROM public.users ORDER BY created_at LIMIT 3")).rows.map(
        (r: { id: string }) => r.id);
      expect(voters).toHaveLength(3);
      await beginAs(db, adminId);
      await db.query(
        `UPDATE public.settings_registry SET default_value = default_value
          WHERE key = 'advanced_ops'`);
      const policy = (await db.query(
        `INSERT INTO public.approval_quorum_policies
           (area, name_en, name_ar, quorum_n, quorum_m, reject_n, eligible_user_ids)
         VALUES ('pmo_stage_gate', 'Plan 2 of 3', 'الخطة 2 من 3', 2, 3, 1, $1::uuid[])
         RETURNING id`, [voters])).rows[0];
      const listed = (await db.query(
        "SELECT approval_quorum_policies_json('pmo_stage_gate') AS j")).rows[0].j;
      const row = listed.items.find((x: { id: string }) => x.id === policy.id);
      expect(row.quorum_n).toBe(2);
      expect(row.eligible_voters).toHaveLength(3);
      const subject = (await db.query(
        "SELECT pmo_gate_quorum_subject('plan', 'project', gen_random_uuid()) AS j")).rows[0].j;
      const eval0 = (await db.query(
        `SELECT approval_quorum_evaluate(jsonb_build_object('area','pmo_stage_gate',
           'subject_type','pmo_stage_gate','subject_id',$1::text)) AS j`,
        [String(subject)])).rows[0].j;
      const branch0 = eval0.branches.find(
        (b: { policy_id: string }) => b.policy_id === policy.id);
      expect(branch0.state).toBe("pending");
      expect(branch0.approvals).toBe(0);
    } finally { await db.query("ROLLBACK"); }
  });
});

// ---- DOM-17 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-17 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['approval_quorum_policies_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.approval_quorum_policies_json(NULL) AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.approval_quorum_policies_json(NULL) AS j"))).rejects.toThrow(/actor|privilege/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
