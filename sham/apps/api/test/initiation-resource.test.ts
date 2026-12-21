import { describe, expect, it } from "vitest";
import {
  INITIATION_RESOURCE_PERMISSIONS, assessInitiationResourcePlan, assertInitiationResourceDraftApproved,
  buildInitiationResourceAiDraft, effectiveInitiationResourceSettings, transitionInitiationResourceAiDraft, validateInitiationResourceSettings,
  type InitiationResourcePlan,
} from "../src/pmo-allocation/initiation-resource.rules";

const plan: InitiationResourcePlan = {
  project_ref: "P1", initiation_card_ref: "INIT-1", plc_stage_ref: "initiation", plc_gate_ref: "gate-0",
  plan_owner_id: "pm", team_lead_id: "lead", next_competence_review_date: "2027-03-14",
  roles: [{
    ref: "ROLE-1", title: "RF lead", critical: true, skill_code: "rf_rigging", fte: 1,
    start_date: "2027-01-04", end_date: "2027-06-30", role_owner_id: "pm", holder_id: "u1",
    holder_competencies: [{ competency: "rf_rigging", level: "Advanced", assessed_date: "2026-01-01", expiry_date: "2028-01-01" }],
    fill_action: null, deputy_id: "u2",
  }],
};

describe("initiation Resource/Team/Competence plan", () => {
  it("is ready with a competent critical holder; projects to PMO/Dashboard + triggers", () => {
    const v = assessInitiationResourcePlan(plan);
    expect(v.ready).toBe(true);
    expect(v.dashboard_row).toMatchObject({ surface: "pmo_dashboard", critical_roles: 1, unfilled_critical_roles: 0, total_fte: 1 });
    expect(v.triggers.map((t) => t.kind)).toContain("initiation_competence_review_due");
  });
  it("blocks an expired holder and an unfilled critical role without a dated fill action", () => {
    const expired = assessInitiationResourcePlan({ ...plan, roles: [{ ...plan.roles[0]!,
      holder_competencies: [{ competency: "rf_rigging", level: "Trainer", assessed_date: "2024-01-01", expiry_date: "2026-12-31" }] }] });
    expect(expired.problems).toContain("holder_not_competent:ROLE-1:expired");
    const unfilled = assessInitiationResourcePlan({ ...plan, roles: [{ ...plan.roles[0]!, holder_id: null, holder_competencies: [] }] });
    expect(unfilled.problems).toContain("critical_role_unfilled:ROLE-1");
    const dated = assessInitiationResourcePlan({ ...plan, roles: [{ ...plan.roles[0]!, holder_id: null,
      holder_competencies: [], fill_action: { owner_id: "pm", due_date: "2026-12-31" } }] });
    expect(dated.ready).toBe(true);
    expect(dated.triggers.map((t) => t.kind)).toContain("initiation_critical_role_fill_due");
  });
  it("settings refuse unknown keys", () => {
    expect(validateInitiationResourceSettings({ nope: 1 })).toEqual(["nope"]);
    expect(validateInitiationResourceSettings({ plan_required: false })).toEqual([]);
  });
});

describe("initiation resource AI draft governance", () => {
  const build = () => buildInitiationResourceAiDraft({
    target_place: "pmo.allocation.initiation_plan", target_ref: "INIT-1:resource-plan",
    initiation_card_ref: "INIT-1", project_ref: "P1", plc_gate_ref: "gate-0",
    current: { team_lead_id: null }, proposed: { team_lead_id: "lead" },
    relations: { initiation_card: ["INIT-1"] }, owner_id: "pm",
    dates: { next_competence_review_date: "2027-03-14" }, dependencies: ["charter"], evidence_refs: ["cv:lead"],
    sources: { team_lead_id: "inference" }, base_version: 2, proposed_by: "ask",
    settings: { ai_draft_enabled: true },
  });
  it("drafts with diff/sources/idempotency and is never a commitment before approval", () => {
    const d = build();
    expect(d.official).toBe(false);
    expect(d.idempotency_key).toBe(build().idempotency_key);
    expect(() => assertInitiationResourceDraftApproved(d)).toThrow(/no official/);
  });
  it("review/approve need current permission, a human, not the proposer, fresh version; undo reverts", () => {
    const reviewer = { id: "pm", kind: "human" as const, permissions: [INITIATION_RESOURCE_PERMISSIONS.review] };
    const approver = { id: "sponsor", kind: "human" as const, permissions: [INITIATION_RESOURCE_PERMISSIONS.approve] };
    expect(() => transitionInitiationResourceAiDraft(build(), "submit_review",
      { id: "ask", kind: "ai", permissions: [INITIATION_RESOURCE_PERMISSIONS.review] })).toThrow(/ai_cannot_decide/);
    const inReview = transitionInitiationResourceAiDraft(build(), "submit_review", reviewer);
    expect(() => transitionInitiationResourceAiDraft(inReview, "approve",
      { id: "ask", kind: "human", permissions: [INITIATION_RESOURCE_PERMISSIONS.approve] }, 2)).toThrow(/approver_must_differ/);
    expect(() => transitionInitiationResourceAiDraft(inReview, "approve", approver, 9)).toThrow(/draft_stale/);
    const approved = transitionInitiationResourceAiDraft(inReview, "approve", approver, 2);
    assertInitiationResourceDraftApproved(approved);
    expect(transitionInitiationResourceAiDraft(approved, "undo", approver).revert_patch).toEqual({ team_lead_id: null });
  });
});

import { assessInitiationResourceRoleHolders, competenceGapReport, initiationResourceAuthority } from "../src/pmo-allocation/initiation-resource.rules";
describe("role authority 318-320 + competence gaps (PMI-07/INIT-05)", () => {
  it("senior supplier commits resources; waiver only sponsor/board; PMO cannot waive", () => {
    expect(initiationResourceAuthority({ role: "senior_supplier", action: "commit_resource" }).allowed).toBe(true);
    expect(initiationResourceAuthority({ role: "pmo_controlling", action: "waive_qualification" }))
      .toMatchObject({ allowed: false, escalate_to: "steering_board" });
    expect(initiationResourceAuthority({ role: "steering_board", action: "waive_qualification" }).allowed).toBe(true);
    expect(initiationResourceAuthority({ role: "project_manager", action: "commit_resource", within_stage_tolerance: false }).allowed).toBe(false);
  });
  it("gap report counts expired/missing and warns expiring, one trigger each", () => {
    const r = competenceGapReport([
      { person_id: "p1", person_name: "A", skill_code: "rf_rigging", status: "expired", valid_until: "2026-01-01", critical: true },
      { person_id: "p2", person_name: "B", skill_code: "rf_rigging", status: "expiring_soon", valid_until: "2027-02-01", critical: true },
      { person_id: "p3", person_name: "C", skill_code: "planning", status: "eligible", valid_until: null, critical: false },
    ]);
    expect(r).toMatchObject({ total: 3, eligible: 2 });
    expect(r.by_skill.rf_rigging).toEqual({ total: 2, gaps: 1, expiring_soon: 1 });
    expect(r.triggers.map((t) => t.kind)).toEqual(["critical_competence_gap", "competence_expiring_soon"]);
  });
  it("missing accountable holders block initiation", () => {
    expect(assessInitiationResourceRoleHolders({ project_manager: "pm" }).ready).toBe(false);
  });
});

describe("competence gap report live statuses (PMI-07)", () => {
  it("counts level/certificate/evidence/expiry gaps and waived, one trigger per state", () => {
    const rows = [
      { person_id: "p1", person_name: "A", skill_code: "rf_rigging", status: "below_min_level", valid_until: "2028-01-01", critical: true },
      { person_id: "p1", person_name: "A", skill_code: "rf_rigging", status: "below_min_level", valid_until: "2028-01-01", critical: true },
      { person_id: "p2", person_name: "B", skill_code: "rf_rigging", status: "certificate_missing", valid_until: null, critical: true },
      { person_id: "p3", person_name: "C", skill_code: "rf_rigging", status: "waived", valid_until: "2026-01-01", critical: true, waiver_until: "2027-03-31" },
    ];
    const r = competenceGapReport(rows);
    expect(r).toMatchObject({ total: 4, eligible: 1, waived: 1 });
    expect(r.by_skill.rf_rigging).toEqual({ total: 4, gaps: 3, expiring_soon: 0 });
    expect(new Set(r.triggers.map((t) => t.dedupe_key)).size).toBe(r.triggers.length);
    expect(r.triggers.map((t) => t.kind)).toContain("competence_waiver_expiring");
  });
});

describe("persisted initiation resource draft store contract (12222)", () => {
  it("stored initiation settings default with AI drafts off", () => {
    expect(effectiveInitiationResourceSettings(undefined).ai_draft_enabled).toBe(false);
    expect(effectiveInitiationResourceSettings({ ai_draft_enabled: true }).ai_draft_enabled).toBe(true);
    expect(validateInitiationResourceSettings({ nope: 1 })).toEqual(["nope"]);
  });
});
