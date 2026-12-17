import { describe, expect, it } from "vitest";
import {
  INITIATION_RISK_PERMISSIONS, assessInitiationRiskPlan, assertInitiationRiskDraftApproved,
  buildInitiationRiskAiDraft, transitionInitiationRiskAiDraft, validateInitiationRiskSettings,
  type InitiationRiskPlan,
} from "../src/pmo-risk/initiation-risk.rules";

const risk = (ref: string, p: number, i: number) => ({
  ref, title: ref, probability: p, impact: i, owner_id: "owner-1",
  response_strategy: "mitigate", response_owner_id: "owner-2", response_due_date: "2027-01-15",
  probability_pct: 20, impact_amount: 1000,
});
const plan: InitiationRiskPlan = {
  project_ref: "P1", initiation_card_ref: "INIT-1", plc_stage_ref: "initiation", plc_gate_ref: "gate-0",
  plan_owner_id: "pm", issue_escalation_owner_id: "sponsor", appetite_level: "cautious",
  max_exposure: 100, max_critical_risks: 1, reserve_remaining: 5000, exposure: 40,
  top_risks: [risk("R1", 5, 5), risk("R2", 3, 3), risk("R3", 2, 2)], next_review_date: "2026-12-28",
};

describe("initiation Risk/Issue plan", () => {
  it("is ready with appetite, owners and owned responses; projects to PMO/Dashboard + triggers", () => {
    const v = assessInitiationRiskPlan(plan);
    expect(v.ready).toBe(true);
    expect(v.dashboard_row).toMatchObject({ surface: "pmo_dashboard", initiation_card_ref: "INIT-1", critical_risks: 1, within_appetite: true });
    expect(v.triggers.map((t) => t.kind)).toContain("initiation_risk_review_due");
  });
  it("blocks without owner/appetite/response and outside appetite", () => {
    const v = assessInitiationRiskPlan({ ...plan, appetite_level: null, exposure: 500,
      top_risks: [{ ...risk("R1", 5, 5), owner_id: null, response_owner_id: null }] });
    expect(v.ready).toBe(false);
    expect(v.problems).toEqual(expect.arrayContaining([
      "risk_appetite_required", "risk_owner_required:R1", "response_owner_required:R1",
      "exposure_outside_appetite", "top_risks_below_minimum:3"]));
    expect(v.triggers[0]?.notify).toBe(true);
  });
  it("strict input validation refuses wrongly-typed plan values", () => {
    expect(() => assessInitiationRiskPlan({ ...plan, exposure: -1 })).toThrow(/invalid_input:plan.exposure/);
    expect(() => assessInitiationRiskPlan({ ...plan,
      top_risks: [{ ...risk("R1", 5, 5), probability: 9 }] })).toThrow(/invalid_input:top_risk.probability/);
    expect(() => assessInitiationRiskPlan({ ...plan, appetite_level: "wild" as never }))
      .toThrow(/invalid_input:plan.appetite_level/);
    expect(() => assessInitiationRaid([{ kind: "nope" as never, ref: "X", title: "x",
      owner_id: "pm", review_date: "2027-01-01", status: "open" }], "2026-12-14"))
      .toThrow(/invalid_input:raid/);
  });
  it("settings refuse unknown keys", () => {
    expect(validateInitiationRiskSettings({ nope: true })).toEqual(["nope"]);
    expect(validateInitiationRiskSettings({ min_top_risks: 5 })).toEqual([]);
  });
});

describe("initiation risk AI draft governance", () => {
  const build = () => buildInitiationRiskAiDraft({
    target_place: "pmo.risk.initiation_plan", target_ref: "INIT-1:risk-plan",
    initiation_card_ref: "INIT-1", project_ref: "P1", plc_gate_ref: "gate-0",
    current: { appetite_level: null }, proposed: { appetite_level: "cautious" },
    relations: { initiation_card: ["INIT-1"] }, owner_id: "pm",
    dates: { next_review_date: "2026-12-28" }, dependencies: ["charter"], evidence_refs: ["doc:1"],
    sources: { appetite_level: "charter:v2" }, base_version: 3, proposed_by: "ask",
    settings: { ai_draft_enabled: true },
  });
  it("drafts with diff/sources/idempotency and is never official before approval", () => {
    const d = build();
    expect(d.official).toBe(false);
    expect(d.diff).toEqual([{ field: "appetite_level", before: null, after: "cautious", source: "charter:v2" }]);
    expect(d.idempotency_key).toBe(build().idempotency_key);
    // the key covers the content: different proposal, different key
    const other = buildInitiationRiskAiDraft({
      target_place: "pmo.risk.initiation_plan", target_ref: "INIT-1:risk-plan",
      initiation_card_ref: "INIT-1", project_ref: "P1",
      current: { appetite_level: null }, proposed: { appetite_level: "open" },
      owner_id: "pm", sources: { appetite_level: "charter:v2" },
      base_version: 3, proposed_by: "ask", settings: { ai_draft_enabled: true },
    });
    expect(other.idempotency_key).not.toBe(d.idempotency_key);
    expect(() => assertInitiationRiskDraftApproved(d)).toThrow(/no official/);
    expect(() => buildInitiationRiskAiDraft({ ...{
      target_place: "x", target_ref: "y", initiation_card_ref: "INIT-1", project_ref: "P1",
      current: {}, proposed: { a: 1 }, sources: {}, base_version: 1, proposed_by: "ask",
      settings: { ai_draft_enabled: true } } })).toThrow(/draft_source_required/);
  });
  it("review/approve need current permission, a human, not the proposer, fresh version; undo reverts", () => {
    const reviewer = { id: "pm", kind: "human" as const, permissions: [INITIATION_RISK_PERMISSIONS.review] };
    const approver = { id: "sponsor", kind: "human" as const, permissions: [INITIATION_RISK_PERMISSIONS.approve] };
    expect(() => transitionInitiationRiskAiDraft(build(), "submit_review",
      { id: "ask", kind: "ai", permissions: [INITIATION_RISK_PERMISSIONS.review] }, 3)).toThrow(/ai_cannot_decide/);
    expect(() => transitionInitiationRiskAiDraft(build(), "submit_review",
      { id: "ask", kind: "human", permissions: [] }, 3)).toThrow(/missing_current_permission/);
    // current_version is mandatory; only the proposer submits (audit 5, 11)
    expect(() => transitionInitiationRiskAiDraft(build(), "submit_review",
      { id: "ask", kind: "human", permissions: [INITIATION_RISK_PERMISSIONS.review] },
      undefined as never)).toThrow(/current_version_required/);
    expect(() => transitionInitiationRiskAiDraft(build(), "submit_review", reviewer, 3))
      .toThrow(/only_the_proposer_submits/);
    const inReview = transitionInitiationRiskAiDraft(build(), "submit_review",
      { id: "ask", kind: "human", permissions: [INITIATION_RISK_PERMISSIONS.review] }, 3);
    // reject/undo separation: never the proposer
    expect(() => transitionInitiationRiskAiDraft(inReview, "reject",
      { id: "ask", kind: "human", permissions: [INITIATION_RISK_PERMISSIONS.review] }, 3))
      .toThrow(/rejecter_must_differ_from_proposer/);
    expect(() => transitionInitiationRiskAiDraft(inReview, "approve", approver, 4)).toThrow(/draft_stale/);
    const approved = transitionInitiationRiskAiDraft(inReview, "approve", approver, 3);
    expect(approved.status).toBe("approved");
    assertInitiationRiskDraftApproved(approved);
    const undone = transitionInitiationRiskAiDraft(approved, "undo", approver, 3);
    expect(() => transitionInitiationRiskAiDraft(approved, "undo",
      { id: "ask", kind: "human", permissions: [INITIATION_RISK_PERMISSIONS.approve] }, 3))
      .toThrow(/undoer_must_differ_from_proposer/);
    expect(undone.status).toBe("undone");
    expect(undone.revert_patch).toEqual({ appetite_level: null });
  });
});

import { assessInitiationRaid, assessInitiationRiskRoleHolders, initiationRiskAuthority } from "../src/pmo-risk/initiation-risk.rules";
describe("role authority 318-320 + RAID (INIT-04)", () => {
  it("PMO controlling is above PM but never overrides sponsor/board/assurance/acceptance", () => {
    expect(initiationRiskAuthority({ role: "pmo_controlling", action: "override_decision" }))
      .toMatchObject({ allowed: false, escalate_to: "executive_sponsor" });
    expect(initiationRiskAuthority({ role: "project_manager", action: "assign_work_package", within_stage_tolerance: true }).allowed).toBe(true);
    expect(initiationRiskAuthority({ role: "project_manager", action: "assign_work_package", within_stage_tolerance: false }))
      .toMatchObject({ allowed: false, escalate_to: "pmo_controlling" });
    expect(initiationRiskAuthority({ role: "senior_user", action: "accept_benefits" }).allowed).toBe(true);
    expect(initiationRiskAuthority({ role: "senior_supplier", action: "commit_resource" }).allowed).toBe(true);
    expect(initiationRiskAuthority({ role: "contractor", action: "accept_deliverable", actor_id: "c1", owner_id: "c1" }).allowed).toBe(false);
    expect(initiationRiskAuthority({ role: "users_admin", action: "manage_users" }).allowed).toBe(true);
    expect(initiationRiskAuthority({ role: "users_admin", action: "approve_initiation" }).allowed).toBe(false);
  });
  it("assurance and acceptance holders must be independent", () => {
    const holders = { executive_sponsor: "s", pmo_controlling: "pmo", project_manager: "pm", senior_user: "su",
      senior_supplier: "ss", assurance: "pm", quality: "q", finance: "f", acceptance: "a", operations: "o" };
    expect(assessInitiationRiskRoleHolders(holders).problems).toContain("assurance_must_be_independent_of_delivery_and_pmo");
    expect(assessInitiationRiskRoleHolders({ ...holders, assurance: "as" }).ready).toBe(true);
  });
  it("invalidated assumption and unconfirmed external dependency block; materialised risk needs its issue", () => {
    const v = assessInitiationRaid([
      { kind: "assumption", ref: "A1", title: "Access", owner_id: "pm", review_date: "2027-01-01", status: "invalidated" },
      { kind: "dependency", ref: "D1", title: "Power", owner_id: "pm", review_date: "2027-01-01", status: "open", external: true, confirmed: false },
      { kind: "risk", ref: "R1", title: "Fuel", owner_id: "pm", review_date: "2027-01-01", status: "materialised" },
    ], "2026-12-14");
    expect(v.ready).toBe(false);
    expect(v.problems).toEqual(expect.arrayContaining(["assumption_invalidated:A1",
      "external_dependency_unconfirmed:D1", "materialised_risk_without_issue_link:R1"]));
    expect(v.triggers.map((t) => t.kind)).toContain("assumption_invalidated_escalate");
  });
});

describe("persisted initiation risk draft store contract (12221)", () => {
  it("the built draft carries every field the store door requires", () => {
    const d = buildInitiationRiskAiDraft({
      target_place: "pmo.risk.initiation_plan", target_ref: "INIT-1:risk-plan",
      initiation_card_ref: "INIT-1", project_ref: "P1",
      current: { appetite_level: null }, proposed: { appetite_level: "cautious" },
      owner_id: "pm", sources: { appetite_level: "charter:v2" },
      base_version: 3, proposed_by: "ask", settings: { ai_draft_enabled: true },
    });
    for (const k of ["target_place", "target_ref", "initiation_card_ref", "project_ref", "idempotency_key"] as const) {
      expect(d[k]).toBeTruthy();
    }
    expect(d.status).toBe("draft");
    expect(d.official).toBe(false);
  });
});
