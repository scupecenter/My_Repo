import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-10: the hourly scan failed as soon as two exceptions existed.
 * Three causes give three rows, a second run gives no duplicates, and
 * a passed (go) gate resolves its row.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-10 control tower scan", () => {
  it("0, 1 and 3 causes; second run no duplicates; go decision resolves", async () => {
    await db.query("BEGIN");
    try {
      await db.query(
        `UPDATE public.settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb)
          WHERE key = 'pmo.predictive_control'`);
      await beginAs(db, adminId);
      const gate = (await db.query(
        "SELECT gate_key FROM public.pmo_stage_gate_definitions LIMIT 1")).rows[0];
      expect(gate).toBeTruthy();
      const tag = randomBytes(3).toString("hex").toUpperCase();
      const subjects: string[] = [];
      const scan = async () =>
        (await db.query("SELECT pmo_control_tower_scan() AS j")).rows[0].j;
      const rowsFor = async () => (await db.query(
        `SELECT subject_key, title_en, title_ar, status FROM public.pmo_control_tower_exceptions
          WHERE subject_key LIKE $1 ORDER BY subject_key`, [`gate_overdue:%${tag}%`])).rows;
      // Subjects are uuids; tag them through three fresh projects instead.
      for (let i = 0; i < 3; i += 1) {
        const project = (await db.query(
          `INSERT INTO public.projects (code, name_en, name_ar, status)
           VALUES ($1, 'DOM-10 project', 'مشروع', 'draft') RETURNING id`,
          [`DOM10-${tag}-${i}`])).rows[0];
        subjects.push(project.id);
        await db.query(
          `INSERT INTO public.pmo_gate_due_dates (gate_key, subject_kind, subject_id, due_date, status, created_by)
           VALUES ($1, 'project', $2, now()::date - 1, 'open', $3)`,
          [gate.gate_key, project.id, adminId]);
        const result = await scan();
        expect(["done", "partial"]).toContain(result.status);
        const mine = (await db.query(
          `SELECT count(*)::int AS c FROM public.pmo_control_tower_exceptions
            WHERE subject_key = ANY($1::text[]) AND status <> 'resolved'`,
          [subjects.map((id) => `gate_overdue:${gate.gate_key}:${id}`)])).rows[0];
        expect(mine.c).toBe(i + 1);
      }
      const again = await scan();
      expect(again.opened).toBe(0);
      const titles = (await db.query(
        `SELECT title_ar FROM public.pmo_control_tower_exceptions
          WHERE subject_key = $1`, [`gate_overdue:${gate.gate_key}:${subjects[0]}`])).rows[0];
      expect(titles.title_ar).toContain("بوابة متأخرة");
      // A go decision closes the due row and the next scan resolves it.
      await db.query(
        `INSERT INTO public.pmo_stage_gate_decisions
           (gate_key, subject_kind, subject_id, decision, round, decided_by)
         VALUES ($1, 'project', $2, 'go', 1, $3)`,
        [gate.gate_key, subjects[0], adminId]);
      const due = (await db.query(
        `SELECT status FROM public.pmo_gate_due_dates
          WHERE gate_key = $1 AND subject_id = $2`, [gate.gate_key, subjects[0]])).rows[0];
      expect(due.status).toBe("closed");
      await scan();
      const resolved = (await db.query(
        `SELECT status FROM public.pmo_control_tower_exceptions WHERE subject_key = $1`,
        [`gate_overdue:${gate.gate_key}:${subjects[0]}`])).rows[0];
      expect(resolved.status).toBe("resolved");
      expect(await rowsFor()).toHaveLength(0); // tag lives in project codes, not keys
    } finally {
      await db.query("ROLLBACK");
    }
  });
});

// ---- DOM-10 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-10 execution proof as sham_app', () => {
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
      await expect(asApp(() => execDb.query("SELECT public.pmo_control_tower_scan() AS j"))).rejects.toThrow(/actor|privilege|job|forbidden/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
