import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeAdmin, superDb } from "./helpers";

/**
 * DOM-11: PV 100 / EV 80 in region 1 gives SPI 0.8 for a region-1
 * caller and null (with reason) for region 2; an account without an
 * approved baseline is excluded and counted; daily values refuse to
 * write PV/AC without an approved baseline instead of 0/0.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-11 EVM region and baseline", () => {
  it("region filter, approved baseline, coverage and reason", async () => {
    await db.query("BEGIN");
    try {
      const tag = randomBytes(3).toString("hex").toUpperCase();
      const version = (await db.query(
        `INSERT INTO public.baseline_versions (version, label, status, approved_by, approved_at)
         VALUES ((SELECT coalesce(max(version), 0) + 1000 + floor(random() * 1000)::int
                    FROM public.baseline_versions), $1, 'approved', $2, now())
         RETURNING id`, [`DOM-11 ${tag}`, adminId])).rows[0];
      const acct = (await db.query(
        `INSERT INTO public.pmo_evm_control_accounts
           (code, name_en, budget_at_completion, region_id, baseline_version_id, created_by, updated_by)
         VALUES ($1, 'DOM-11 account', 1000, 1, $2, $3, $3) RETURNING id`,
        [`DOM11-${tag}`, version.id, adminId])).rows[0];
      // Older period by date must not win over the newer one.
      await db.query(
        `INSERT INTO public.pmo_evm_periods
           (control_account_id, period_label, planned_value, earned_value, actual_cost, reported_by, created_at)
         VALUES ($1, '2026-01-01', 10, 10, 10, $2, now()),
                ($1, '2026-02-01', 100, 80, 90, $2, now() - interval '1 day')`,
        [acct.id, adminId]);
      const r1 = (await db.query(
        "SELECT pmo_evm_portfolio_spi(ARRAY[1]) AS j")).rows[0].j;
      // Other live accounts may add to the sums; the fixture's own
      // contribution is isolated by checking region 2 first.
      const r2 = (await db.query(
        "SELECT pmo_evm_portfolio_spi(ARRAY[2]) AS j")).rows[0].j;
      expect(Number(r1.ev) - Number(r2.ev)).toBeGreaterThanOrEqual(80);
      expect(r1.reason === null || typeof r1.reason === "string").toBe(true);
      expect(r1).toHaveProperty("coverage_pct");
      expect(r1).toHaveProperty("excluded_no_baseline");
      // Isolated check: hide every other open account in this txn.
      await db.query(
        "UPDATE public.pmo_evm_control_accounts SET status = 'closed' WHERE id <> $1 AND status = 'open'",
        [acct.id]);
      const only1 = (await db.query(
        "SELECT pmo_evm_portfolio_spi(ARRAY[1]) AS j")).rows[0].j;
      expect(Number(only1.spi)).toBe(0.8);
      expect(Number(only1.pv)).toBe(100);
      expect(Number(only1.coverage_pct)).toBe(100);
      const only2 = (await db.query(
        "SELECT pmo_evm_portfolio_spi(ARRAY[2]) AS j")).rows[0].j;
      expect(only2.spi).toBeNull();
      expect(only2.reason).toBe("no_control_accounts_in_region");
      // No approved baseline: excluded, counted, reason named.
      await db.query(
        "UPDATE public.pmo_evm_control_accounts SET baseline_version_id = NULL WHERE id = $1",
        [acct.id]);
      const noBase = (await db.query(
        "SELECT pmo_evm_portfolio_spi(ARRAY[1]) AS j")).rows[0].j;
      expect(noBase.spi).toBeNull();
      expect(noBase.reason).toBe("no_approved_baseline_in_region");
      expect(Number(noBase.excluded_no_baseline)).toBe(1);
      const daily = (await db.query(
        "SELECT pmo_evm_daily_values($1, NULL, DATE '2026-02-01') AS j", [acct.id])).rows[0].j;
      expect(daily.ok).toBe(false);
      expect(daily.reason).toBe("no_approved_baseline");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
