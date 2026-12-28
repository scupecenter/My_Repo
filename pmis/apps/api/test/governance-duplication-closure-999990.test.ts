import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeUser, startApp, superDb } from "./helpers";
import { PMO14_OWNER, mayWrite, ownershipErrors, resolveOwner } from "../src/pmo-governance/ownership.rules";

/** O&M carrier 1/8 (migration 999990): governance duplication closed behind
 * steering_* (12340) + authority_matrix (12705). One SQL authority resolver,
 * dual accept/reject decision path with a stated reason, single pmo14
 * owner, no table dropped or created, FORCE RLS on the governance surface.
 * Negative cases are first-class: blank reason, unknown outcome, currency
 * mismatch and over-tolerance approval are all refused at the door. */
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

const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

const matrix = (maxAmount: number) => JSON.stringify({
  enabled: true,
  rows: ["business_case", "charter", "plan", "report", "risk", "change",
    "gate", "gate_pmbok", "gate_prince2", "waiver", "reprioritization",
    "investment", "document", "other"].map((kind) => ({
    kind,
    approver_roles: kind.startsWith("gate") ? ["chair"] : ["pmo_manager"],
    recommender_roles: ["pmo_secretary"],
    notify_roles: ["sponsor", "pmo_secretary"],
    max_amount: kind === "plan" ? maxAmount : null,
    currency: kind === "plan" ? "LYD" : null,
    max_schedule_days: kind.startsWith("gate") ? null : 14,
    tolerance_pct: 0,
    always_committee: kind.startsWith("gate"),
  })),
});

describe("governance duplication closure (999990)", () => {
  it("migration is mirrored, drops nothing and creates no parallel table", () => {
    const mig = readFileSync(join(__dirname, "..", "prisma", "migrations",
      "999990_governance_duplication_closure", "migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "..", "..", "..", "db", "sql",
      "999990_governance_duplication_closure.sql"), "utf8");
    expect(mirror).toBe(mig);
    expect(mig.toUpperCase()).not.toContain("DROP TABLE");
    expect(mig.toUpperCase()).not.toContain("CREATE TABLE");
    expect(mig).toContain("steering_authority_resolve");
    expect(mig).toContain("governance.authority_matrix");
    expect(mig).toContain("FORCE ROW LEVEL SECURITY");
    expect(mig).toContain("decision_reason_required");
    expect(mig).toContain("force_rls_sweep");
    expect(mig).toContain("rls_baseline_true_sweep");
    const grants = readFileSync(join(__dirname, "..", "..", "..", "db", "sql",
      "app_grants.sql"), "utf8");
    expect(grants).toContain("force_rls_sweep()");
    expect(grants).toContain("rls_baseline_true_sweep()");
  });

  it("names pmo14 as the single owner and refuses a second writer", () => {
    expect(PMO14_OWNER).toBe("pmo14");
    expect(resolveOwner("pmo14")).toBe("pmo14");
    expect(resolveOwner("governance_decision")).toBe("pmo14");
    expect(mayWrite("governance_decision", "pmo14")).toBe(true);
    expect(mayWrite("governance_decision", "pmo-governance")).toBe(false);
    const errors = ownershipErrors([
      { concern: "pmo14", module: "pmo14", access: "write" },
      { concern: "pmo14", module: "pmo14-readiness", access: "write" },
      { concern: "governance_decision", module: "pmo-governance", access: "write" },
    ]);
    expect(errors).toContain("duplicate_writers:pmo14");
    expect(errors).toContain("not_single_owner:pmo14:pmo14-readiness");
    expect(errors).toContain("not_single_owner:governance_decision:pmo-governance");
  });

  it("one resolver, dual accept/reject with reason, negatives refused, no data lost", async () => {
    const TAG = randomBytes(3).toString("hex").toLowerCase();
    const presenter = (await makeUser(db)).id;
    const chair = (await makeUser(db)).id;
    const pmo = (await makeUser(db)).id;
    await db.query("BEGIN");
    try {
      const committee = (await one(
        `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
        [`om1-${TAG}`, `O&M 1/8 ${TAG}`])).id;
      await db.query(
        `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES
         ($1, $2, 'chair'), ($1, $3, 'pmo_secretary')`, [committee, chair, pmo]);
      // A legacy row with data: it must survive and stay linked (no drop).
      const legacy = (await one(
        `INSERT INTO pmo_decision_register (kind, subject_key, decided_by, outcome, rationale)
         VALUES ('investment', $1, $2, 'approved', 'Legacy row kept by 999990') RETURNING id`,
        [`om1-legacy-${TAG}`, chair])).id;

      await db.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ('governance.authority_matrix', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [matrix(1000)]);

      // The one resolver: inside tolerance PMO, over/currency/gate steering.
      expect((await one(
        `SELECT steering_authority_resolve('plan', 500, 'LYD', 7) AS j`)).j)
        .toMatchObject({ route: "pmo", within_tolerance: true, owner: "pmo14" });
      expect((await one(
        `SELECT steering_authority_resolve('plan', 2000, 'LYD', 7) AS j`)).j)
        .toMatchObject({ route: "steering_committee", reasons: ["amount_over_tolerance"] });
      expect((await one(
        `SELECT steering_authority_resolve('plan', 500, 'USD', 7) AS j`)).j.reasons)
        .toEqual(["currency_mismatch"]);
      expect((await one(
        `SELECT steering_authority_resolve('gate_pmbok', NULL, NULL, NULL) AS j`)).j.reasons)
        .toContain("kind_always_committee");
      // Delegation calc follows the same resolver (no second calculation).
      expect((await one(
        `SELECT steering_delegation_calc('{}'::jsonb, 'plan', 2000, 7, false, 'LYD') AS j`)).j)
        .toMatchObject({ exceeds_pmo_delegation: true });
      expect((await one(
        `SELECT steering_delegation_calc('{}'::jsonb, 'plan', 500, 7, false, 'LYD') AS j`)).j)
        .toMatchObject({ exceeds_pmo_delegation: false });

      const propose = async (title: string) => {
        await beginAs(db, presenter);
        return (await one(
          `SELECT steering_route_proposal($1::jsonb, 'om1 proposal') AS j`,
          [JSON.stringify({
            committee_id: committee, kind: "plan", title,
            amount: 500, currency: "LYD", schedule_delta_days: 7,
            deviation_summary: "Deviation stated", risks_summary: "Risks stated",
            options_summary: "Options stated", recommendation: "Decide the plan",
            evidence: [{ kind: "plan", ref: `plan-${TAG}`, content_text: `evidence ${TAG}` }],
          })])).j;
      };

      // Accept path with reason.
      const accepted = await propose(`Accept plan ${TAG}`);
      expect(accepted.stage).toBe("within_delegation");
      await beginAs(db, pmo);
      // Negative: blank reason and unknown outcome are refused, not deferred.
      await db.query("SAVEPOINT blank_reason");
      await expect(db.query(
        `SELECT steering_route_decision($1::jsonb, 'om1 blank reason')`,
        [JSON.stringify({ submission_id: accepted.submission_id, outcome: "accept", rationale: "  " })]))
        .rejects.toThrow(/decision_reason_required/);
      await db.query("ROLLBACK TO SAVEPOINT blank_reason");
      await db.query("SAVEPOINT unknown_outcome");
      await expect(db.query(
        `SELECT steering_route_decision($1::jsonb, 'om1 unknown outcome')`,
        [JSON.stringify({ submission_id: accepted.submission_id, outcome: "maybe", rationale: "Stated reason" })]))
        .rejects.toThrow(/decision_outcome_required/);
      await db.query("ROLLBACK TO SAVEPOINT unknown_outcome");
      const acceptDecision = (await one(
        `SELECT steering_route_decision($1::jsonb, 'om1 accept') AS j`,
        [JSON.stringify({ submission_id: accepted.submission_id, outcome: "accept",
          rationale: "Accepted inside authority tolerance" })])).j;
      expect(acceptDecision.stage).toBe("decided");
      expect((await one(
        `SELECT outcome, rationale FROM steering_decisions WHERE id = $1`,
        [acceptDecision.decision_id])).outcome).toBe("approved");
      expect(acceptDecision.pmo_register_id).toBeTruthy();

      // Reject path with reason.
      const rejected = await propose(`Reject plan ${TAG}`);
      await beginAs(db, pmo);
      const rejectDecision = (await one(
        `SELECT steering_route_decision($1::jsonb, 'om1 reject') AS j`,
        [JSON.stringify({ submission_id: rejected.submission_id, outcome: "reject",
          rationale: "Rejected: evidence does not support the plan" })])).j;
      expect((await one(
        `SELECT outcome FROM steering_decisions WHERE id = $1`,
        [rejectDecision.decision_id])).outcome).toBe("rejected");

      // Matrix tightened after routing: approval is refused at decision
      // time, rejection with reason still records (refusal never blocked).
      const tightened = await propose(`Tightened plan ${TAG}`);
      await db.query(
        `UPDATE settings SET value = $1::jsonb WHERE key = 'governance.authority_matrix'`,
        [matrix(100)]);
      await beginAs(db, pmo);
      await db.query("SAVEPOINT over_tolerance");
      await expect(db.query(
        `SELECT steering_route_decision($1::jsonb, 'om1 over tolerance accept')`,
        [JSON.stringify({ submission_id: tightened.submission_id, outcome: "accept",
          rationale: "Trying to approve over tolerance" })]))
        .rejects.toThrow(/authority_matrix_requires_steering/);
      await db.query("ROLLBACK TO SAVEPOINT over_tolerance");
      const tightenedReject = (await one(
        `SELECT steering_route_decision($1::jsonb, 'om1 over tolerance reject') AS j`,
        [JSON.stringify({ submission_id: tightened.submission_id, outcome: "reject",
          rationale: "Rejected after tolerance tightened" })])).j;
      expect(tightenedReject.stage).toBe("decided");

      // Proof: legacy data intact, every table exists under FORCE RLS.
      expect((await one(
        `SELECT steering_decision_id FROM pmo_decision_register WHERE id = $1`,
        [legacy])).steering_decision_id).toBeTruthy();
      const status = (await one(`SELECT steering_governance_closure_status() AS j`)).j;
      expect(status.owner).toBe("pmo14");
      expect(status.dropped_tables).toEqual([]);
      expect(status.created_tables).toEqual([]);
      expect(status.decision_path).toEqual(["accept", "reject"]);
      for (const [table, info] of Object.entries<any>(status.tables)) {
        expect(info.exists, table).toBe(true);
        expect(info.force_rls, table).toBe(true);
        expect(info.rows, table).toBeGreaterThanOrEqual(0);
      }
      expect(status.tables.pmo_decision_register.rows).toBeGreaterThan(0);
      expect(status.tables.steering_decisions.rows).toBeGreaterThan(0);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("force sweep reaches later tables, baseline USING(true) unreadable, om switch OFF->ON", async () => {
    const TAG = randomBytes(3).toString("hex").toLowerCase();
    const presenter = (await makeUser(db)).id;
    await db.query("BEGIN");
    try {
      // A table created after 999990 with RLS on but not forced: the sweep
      // (re-run by app_grants at deploy) forces it.
      await db.query(`CREATE TABLE public.om1_later_${TAG} (id int)`);
      await db.query(`ALTER TABLE public.om1_later_${TAG} ENABLE ROW LEVEL SECURITY`);
      expect((await one(
        `SELECT relforcerowsecurity AS f FROM pg_class WHERE relname = $1`,
        [`om1_later_${TAG}`])).f).toBe(false);
      await db.query(`SELECT public.force_rls_sweep()`);
      expect((await one(
        `SELECT relforcerowsecurity AS f FROM pg_class WHERE relname = $1`,
        [`om1_later_${TAG}`])).f).toBe(true);

      // Baseline USING(true) for the app role on the governance surface is
      // dropped; the definer door-owner true policy stays.
      const appRole = (await one(
        `SELECT rolname FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')
          ORDER BY rolname LIMIT 1`))?.rolname;
      if (appRole) {
        await db.query(
          `CREATE POLICY om1_baseline_true ON public.steering_submissions
             FOR SELECT TO ${appRole} USING (true)`);
        await db.query(`SELECT public.rls_baseline_true_sweep()`);
        expect((await one(
          `SELECT count(*)::int AS n FROM pg_policy
            WHERE polname = 'om1_baseline_true'`)).n).toBe(0);
        const status = (await one(`SELECT steering_governance_closure_status() AS j`)).j;
        expect(status.baseline_true_readable).toBe(0);
      }

      // om.governance OFF: a PAC custody file is refused at the one door.
      const committee = (await one(
        `INSERT INTO steering_committees (code, name_en) VALUES ($1, $2) RETURNING id`,
        [`om1s-${TAG}`, `O&M switch ${TAG}`])).id;
      await db.query(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ('om.governance', '{"enabled": false}'::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
      const pacBody = JSON.stringify({
        committee_id: committee, kind: "pac", title: `PAC custody ${TAG}`,
        summary: "Dual custody PAC decision", deviation_summary: "None",
        risks_summary: "None", options_summary: "Accept", recommendation: "Accept",
        evidence: [{ kind: "other", ref: `pac-${TAG}`, content_text: `pac evidence ${TAG}` }],
        idempotency_key: `om1-pac-${TAG}`,
      });
      await beginAs(db, presenter);
      await db.query("SAVEPOINT om_off");
      await expect(db.query(
        `SELECT steering_route_proposal($1::jsonb, 'om1 pac off')`, [pacBody]))
        .rejects.toThrow(/om governance is off/);
      await db.query("ROLLBACK TO SAVEPOINT om_off");
      // ON: the same file routes through steering_* (no parallel table).
      await db.query(
        `UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'om.governance'`);
      const routed = (await one(
        `SELECT steering_route_proposal($1::jsonb, 'om1 pac on') AS j`, [pacBody])).j;
      expect(routed.submission_id).toBeTruthy();
      expect((await one(
        `SELECT kind FROM steering_submissions WHERE id = $1`,
        [routed.submission_id])).kind).toBe("pac");
      expect((await one(
        `SELECT to_regclass('public.om_governance_decisions') AS t`)).t).toBeNull();
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
