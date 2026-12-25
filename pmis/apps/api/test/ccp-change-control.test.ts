import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTHORITY_MATRIX, mergeAuthorityMatrix, resolveChangeAuthority,
} from "../src/pmo-governance/authority-matrix.rules";

/** CCP/change-control (999695): authority L2/steering, four gaps, Outbox
 * baseline-draft loop, dead links. Negative test per point. */
const root = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sql = () => read("db/sql/999695_ccp_change_control_authority.sql");

const enabled = () => mergeAuthorityMatrix({
  enabled: true,
  rows: DEFAULT_AUTHORITY_MATRIX.rows.map((r) => r.kind === "change"
    ? { ...r, max_amount: 1000, currency: "LYD", max_schedule_days: 14, tolerance_pct: 0 }
    : r),
});

describe("change-control authority (L2 inside, steering outside)", () => {
  it("inside L2 the CCB decides; can_execute stays false", () => {
    const a = resolveChangeAuthority(enabled(), { amount: 900, currency: "LYD", schedule_delta_days: 7, l2_limit: 2000 });
    expect(a).toMatchObject({ change_route: "l2", within_tolerance: true, can_execute: false });
  });
  it("negative: over the matrix limit escalates to steering", () => {
    const a = resolveChangeAuthority(enabled(), { amount: 1001, currency: "LYD", l2_limit: 5000 });
    expect(a.change_route).toBe("steering");
    expect(a.reasons).toContain("amount_over_tolerance");
  });
  it("negative: over the tighter L2 cap escalates even inside the matrix", () => {
    const a = resolveChangeAuthority(enabled(), { amount: 900, currency: "LYD", l2_limit: 500 });
    expect(a.change_route).toBe("steering");
    expect(a.reasons).toContain("amount_over_l2_limit");
  });
  it("negative: schedule over tolerance and currency mismatch escalate", () => {
    expect(resolveChangeAuthority(enabled(), { schedule_delta_days: 15 }).change_route).toBe("steering");
    expect(resolveChangeAuthority(enabled(), { amount: 1, currency: "USD" }).reasons).toContain("currency_mismatch");
  });
  it("SQL evaluates at submit and approve and opens a linked steering submission", () => {
    const s = sql();
    expect(s).toContain("pmo_change_authority_eval");
    expect(s).toContain("'approvals.limits'");
    expect(s).toContain("steering_submissions");
    expect(s).toContain("change_id uuid REFERENCES public.pmo_change_requests");
    expect(s).toContain("pmo_change_steering_open(nid, p_reason)");
    expect(s).toContain("steering_required");
    // no parallel register/engine is created
    expect(s).not.toMatch(/CREATE TABLE/i);
  });
});

describe("four gaps closed (negative guards)", () => {
  it("gate enforcement is bound to the change's own project and gate", () => {
    const s = sql();
    expect(s).toContain("does not belong to that project");
    expect(s).toContain("The gate does not match the change record");
    expect(s).toContain("The latest CCB decision for this change is not this enforcement");
  });
  it("no decision bypass through save; decide needs a CCB seat", () => {
    const s = sql();
    expect(s).toContain("approval is a CCB/steering decision, never a save");
    expect(s).toContain("Only a chair/member of this change control board may decide");
    expect(s).toContain("admin.settings alone is not a CCB seat");
    expect(s).toContain("Board, portfolio and project are fixed once the change is submitted");
  });
  it("What-If needs belonging, not any approved change/decision", () => {
    const s = sql();
    expect(s).toContain("does not belong to this scenario project/site");
    expect(s).toContain("what_if_governance_ok(sc.change_request_id, sc.steering_decision_id, sc.id)");
    expect(s).toContain("DROP FUNCTION IF EXISTS public.what_if_governance_ok(uuid, uuid)");
  });
  it("AI reader needs the unit permission, not only the ai_read scope", () => {
    const svc = read("apps/api/src/ai/ai-reader.service.ts");
    for (const u of ['task: "sites"', 'document: "library"', 'company: "contractors"', '"warehouse-item": "warehouse"']) {
      expect(svc).toContain(u);
    }
    expect(svc).toContain("app_has_permission(public.app_actor()");
    expect(svc).toContain("canViewUnit(r.register_key)");
    expect(svc).toContain("never widens past the unit permission");
  });
});

describe("Change Approved loop via Outbox to a baseline draft", () => {
  it("draft only: no automatic final approval, no supersede", () => {
    const s = sql();
    expect(s).toContain("'change_control.approved'");
    expect(s).toContain("automation_emit_event('change_control'");
    expect(s).toContain("baseline_versions_change_draft");
    expect(s).toContain("'final_baseline_approval', 'human'");
    expect(s).toContain("'can_execute', false");
    expect(s).not.toContain("SET status = 'superseded'");
    expect(s).not.toMatch(/baseline_versions SET status = 'approved'/);
  });
  it("payload carries cost/EVM/schedule/risk and the draft change_id", () => {
    const s = sql();
    for (const k of ["'cost_delta'", "'evm'", "'schedule_delta_days'", "'risk_items'",
      "'baseline_draft_id'", "pmo_baseline_costs", "pmo_evm_status"]) {
      expect(s).toContain(k);
    }
  });
  it("migration mirror is byte-identical", () => {
    expect(read("apps/api/prisma/migrations/999695_ccp_change_control_authority/migration.sql"))
      .toBe(sql());
  });
});

describe("dead register links (1155) built or deleted", () => {
  it("dead targets/sources deleted; NCR links built on quality/ncr", () => {
    const s = sql();
    expect(s).toContain("target_register IN ('ncr_capa', 'stakeholder_directory')");
    expect(s).toContain("'site_leases', 'om_tickets', 'material_reconciliation'");
    expect(s).toContain("'quality', 'ncr'");
    expect(s).toContain("lessons_learned");
    expect(s).not.toContain("'ncr_capa', NULL");
  });
});
