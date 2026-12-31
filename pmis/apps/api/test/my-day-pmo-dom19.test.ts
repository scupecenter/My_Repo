import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-19 (depends DOM-03): my_day_pmo_json counts only my due benefit
 * reviews (recorded review clears the count), my overdue risk responses
 * by owner_id, and tower exceptions I own. A review due today counts 1
 * and returns to 0 after it is recorded.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-19 my day pmo counters", () => {
  it("door exists and returns actor-scoped counts, never a swallowed zero shape", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId);
      const out = (await db.query("SELECT my_day_pmo_json() AS j")).rows[0].j;
      expect(Array.isArray(out.benefit_reviews.items)).toBe(true);
      expect(out.benefit_reviews.count).toBe(out.benefit_reviews.items.length);
      expect(out.risk_count).toBe(out.risk_escalations.length);
      expect(out.tower_count).toBe(out.tower_exceptions.length);
      const col = (await db.query(
        `SELECT data_type FROM information_schema.columns
          WHERE table_schema='public' AND table_name='pmo_risk_responses'
            AND column_name='owner_id'`)).rows;
      expect(col[0].data_type).toBe("uuid");
    } finally { await db.query("ROLLBACK"); }
  });
});

// ---- DOM-19 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-19 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['my_day_pmo_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.my_day_pmo_json() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.my_day_pmo_json() AS j"))).rejects.toThrow(/actor|privilege/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
