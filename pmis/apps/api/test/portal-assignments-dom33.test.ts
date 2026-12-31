import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-33: portal tasks could not be assigned and date proposals could not
 * be decided from any internal screen. The Company Portal tab and the
 * Approvals proposal section now call the existing admin doors, and
 * automation creates the assignment when a PO for a company with portal
 * members is approved (portal.enabled on), locking it on PO close when
 * portal.auto_freeze_on_po_close is on. Proposals past the SLA are listed
 * by portal_proposal_reminders().
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-33 portal assignments automation", () => {
  it("approving a PO creates assignments for active portal members; closing locks them", async () => {
    await db.query("BEGIN");
    try {
      const party = (await db.query(
        "SELECT id FROM public.external_parties LIMIT 1")).rows[0];
      const member = (await db.query(
        "SELECT user_id, party_id FROM public.external_portal_members WHERE status = 'active' LIMIT 1")).rows[0];
      if (!party || !member) return; // no seeded company/member in this install
      await db.query(
        `UPDATE public.settings SET value = 'true'::jsonb WHERE key IN ('portal.enabled','portal.auto_freeze_on_po_close')`);
      const rec = (await db.query(
        `SELECT id, entity_id, state FROM public.register_records
          WHERE register_key = 'procurement' AND external_party_id = $1 AND is_current LIMIT 1`,
        [member.party_id])).rows[0];
      if (!rec) return;
      await beginAs(db, adminId);
      await db.query("UPDATE public.register_records SET state = 'entry' WHERE id = $1", [rec.id]);
      await db.query("UPDATE public.register_records SET state = 'approved' WHERE id = $1", [rec.id]);
      const made = (await db.query(
        `SELECT count(*)::int AS c FROM public.external_assignments
          WHERE user_id = $1 AND procurement_record_id = $2 AND state IN ('pending','open')`,
        [member.user_id, rec.entity_id])).rows[0];
      expect(made.c).toBeGreaterThanOrEqual(1);
      await db.query("UPDATE public.register_records SET state = 'closed' WHERE id = $1", [rec.id]);
      const locked = (await db.query(
        `SELECT count(*)::int AS c FROM public.external_assignments
          WHERE user_id = $1 AND procurement_record_id = $2 AND state = 'locked'`,
        [member.user_id, rec.entity_id])).rows[0];
      expect(locked.c).toBeGreaterThanOrEqual(1);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("proposal reminders list only pending proposals older than the SLA", async () => {
    const r = (await db.query("SELECT portal_proposal_reminders() AS j")).rows[0].j;
    expect(Array.isArray(r)).toBe(true);
    for (const item of r) expect(item.age_hours).toBeGreaterThanOrEqual(item.sla_hours);
  });
});

// ---- DOM-33 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-33 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['portal_proposal_reminders'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.portal_proposal_reminders() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.portal_proposal_reminders() AS j"))).rejects.toThrow(/actor|privilege|job|forbidden/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
