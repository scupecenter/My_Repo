import { randomBytes } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-22: stocktake could never post because the free-text reason hit the
 * ReturnReason list. adj/open now carry adjust_reason from AdjustmentReason,
 * free text goes to remark, and a wh_counts session (frozen book, blind,
 * recount above tolerance) creates ONE pending adjustment on approval:
 * counted 95 against book 100, reason "count difference" -> pending -5.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
beforeAll(async () => { app = await startApp(); db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); await app.close(); });

const suffix = () => randomBytes(3).toString("hex").toUpperCase();

describe("DOM-22 stocktake adjust reason", () => {
  it("page body: adj with adjust_reason and free-text remark is accepted, not 422", async () => {
    const admin = await plainAdmin(app, db);
    const code = `DOM22-${suffix()}`;
    const item = (await db.query(
      `INSERT INTO public.warehouse_items (item_code, name, unit, is_active)
       VALUES ($1, 'DOM-22 item', 'pcs', true) RETURNING id`, [code])).rows[0];
    const r = await admin.api.call("post", "/warehouse/movements", {
      record_type: "adj", adjust_reason: "count difference", remark: "Annual count",
      lines: [{ item_id: item.id, qty: 5 }],
    });
    expect(r.status).toBe(201);
    const rec = (await db.query(
      `SELECT data FROM public.register_records WHERE register_key = 'warehouse'
        AND data ->> 'adjust_reason' = 'count difference' ORDER BY created_at DESC LIMIT 1`)).rows[0];
    expect(rec.data.remark).toContain("Annual count");
    expect(rec.data.reason).toBeUndefined();
  });

  it("count 95 against book 100 gives one pending adjustment of -5", async () => {
    await db.query("BEGIN");
    try {
      const code = `DOM22B-${suffix()}`;
      const item = (await db.query(
        `INSERT INTO public.warehouse_items (item_code, name, unit, is_active)
         VALUES ($1, 'DOM-22 count item', 'pcs', true) RETURNING id`, [code])).rows[0];
      await beginAs(db, adminId);
      const session = (await db.query(
        `SELECT wh_count_start(NULL, true, 0, 'count difference', 'Annual count', 'DOM-22 session') AS j`)).rows[0].j;
      expect(session.state).toBe("counting");
      // Frozen book quantity for the acceptance case.
      await db.query(
        `INSERT INTO public.wh_count_lines (count_id, item_id, book_qty) VALUES ($1, $2, 100)
         ON CONFLICT (count_id, item_id) DO UPDATE SET book_qty = 100`, [session.id, item.id]);
      const counted = (await db.query(
        `SELECT wh_count_record($1, $2::jsonb, 'DOM-22 count') AS j`,
        [session.id, JSON.stringify([{ item_id: item.id, counted_qty: 95 }])])).rows[0].j;
      expect(counted.state).toBe("counted");
      const approved = (await db.query(
        `SELECT wh_count_approve($1, 'DOM-22 approve') AS j`, [session.id])).rows[0].j;
      expect(approved.state).toBe("approved");
      expect(approved.movement_id).toBeTruthy();
      const lines = (await db.query(
        `SELECT l.qty, m.status, m.record_type FROM public.wh_movement_lines l
          JOIN public.wh_movements m ON m.id = l.movement_id WHERE m.id = $1`,
        [approved.movement_id])).rows;
      expect(lines).toHaveLength(1);
      expect(Number(lines[0].qty)).toBe(-5);
      expect(lines[0].status).toBe("pending");
      expect(lines[0].record_type).toBe("adj");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});

// ---- DOM-22 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-22 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['wh_counts_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.wh_counts_json() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.wh_count_approve('00000000-0000-4000-8000-000000000001'::uuid,'dom22 anon') AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
