import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, makeUser, superDb } from "./helpers";

/**
 * DOM-20: the milestones tab 500'd on n.name_en and pay reported
 * posted:true with zero ledger rows. Approve (second person) and pay
 * now give one ledger row and one audit row in the same door; pay
 * without a PO names the missing item.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

const enablePayment = (db: PgClient, requirePo: boolean) => db.query(
  `UPDATE public.settings SET value = value || '{"enabled": true}'::jsonb
     || jsonb_build_object('payment_milestone',
          coalesce(value -> 'payment_milestone', '{}'::jsonb)
          || $1::jsonb)
    WHERE key = 'pmo.project_orchestration'`,
  [JSON.stringify({ enabled: true, require_po: requirePo, require_ipc: false, require_approval: false })]);

describe("DOM-20 payment milestone ledger", () => {
  it("approve by a second person then pay posts one ledger row and one audit row", async () => {
    await db.query("BEGIN");
    try {
      const creator = await makeUser(db, { status: "active" });
      const site = (await db.query(
        "SELECT id, project_id FROM public.sites WHERE project_id IS NOT NULL LIMIT 1")).rows[0];
      expect(site).toBeTruthy();
      const code = `DOM20-${randomBytes(3).toString("hex").toUpperCase()}`;
      const node = (await db.query(
        `INSERT INTO public.pmo_wbs_nodes
           (site_id, node_kind, code, name, name_ar, duration_days, created_by, updated_by,
            payment_milestone, payment_status, payment_amount, payment_currency,
            po_record_id, ipc_record_id)
         VALUES ($1, 'milestone', $2, 'DOM-20 milestone', 'مرحلة دفع', 1, $3, $3,
                 true, 'draft', 1250, 'USD', gen_random_uuid(), gen_random_uuid())
         RETURNING id`,
        [site.id, code, creator.id])).rows[0];
      await enablePayment(db, false);
      await beginAs(db, adminId);
      const approved = (await db.query(
        "SELECT payment_milestone_transition($1, 'approve', 'DOM-20 approve proof') AS j",
        [node.id])).rows[0].j;
      expect(approved.payment_status).toBe("approved");
      const paid = (await db.query(
        "SELECT payment_milestone_transition($1, 'pay', 'DOM-20 pay proof') AS j",
        [node.id])).rows[0].j;
      expect(paid.payment_status).toBe("paid");
      expect(paid.ledger.posted).toBe(true);
      const ledger = (await db.query(
        `SELECT source, entry_ref, entry_date, amount, currency, project_id
           FROM public.pmo_ledger_entries WHERE source = 'payment_milestone' AND entry_ref = $1`,
        [paid.ledger.ledger_ref])).rows;
      expect(ledger).toHaveLength(1);
      expect(Number(ledger[0].amount)).toBe(1250);
      expect(ledger[0].project_id).toBe(site.project_id);
      const audit = (await db.query(
        `SELECT count(*)::int AS c FROM public.audit_log
          WHERE action = 'payment_milestone_pay' AND entity_id = $1`, [node.id])).rows[0];
      expect(audit.c).toBe(1);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("pay without a PO names the missing item", async () => {
    await db.query("BEGIN");
    try {
      const creator = await makeUser(db, { status: "active" });
      const site = (await db.query(
        "SELECT id FROM public.sites WHERE project_id IS NOT NULL LIMIT 1")).rows[0];
      const code = `DOM20B-${randomBytes(3).toString("hex").toUpperCase()}`;
      const node = (await db.query(
        `INSERT INTO public.pmo_wbs_nodes
           (site_id, node_kind, code, name, name_ar, duration_days, created_by, updated_by,
            payment_milestone, payment_status, payment_amount, payment_currency,
            payment_approved_by, payment_approved_at)
         VALUES ($1, 'milestone', $2, 'DOM-20 no PO', 'بدون أمر شراء', 1, $3, $3,
                 true, 'approved', 100, 'USD', $4, now())
         RETURNING id`,
        [site.id, code, creator.id, adminId])).rows[0];
      await enablePayment(db, true);
      await beginAs(db, adminId);
      await db.query("SAVEPOINT pay_no_po");
      await expect(db.query(
        "SELECT payment_milestone_transition($1, 'pay', 'DOM-20 pay without PO') AS j", [node.id]))
        .rejects.toThrow(/missing.*po/);
      await db.query("ROLLBACK TO SAVEPOINT pay_no_po");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
