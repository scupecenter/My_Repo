import { describe, expect, it } from "vitest";
import {
  INITIATION_QUALITY_PERMISSIONS, assessInitiationQualityPlan, assertInitiationQualityDraftApproved,
  buildInitiationQualityAiDraft, transitionInitiationQualityAiDraft, validateInitiationQualitySettings,
  type InitiationQualityPlan,
} from "../src/registers/initiation-quality.rules";
import { qualityCapaSettings } from "../src/registers/quality-capa.rules";

const plan: InitiationQualityPlan = {
  project_ref: "P1", initiation_card_ref: "INIT-1", plc_stage_ref: "initiation", plc_gate_ref: "gate-0",
  plan_owner_id: "qa", acceptance_owner_id: "pm", effectiveness_reviewer_id: "auditor",
  criteria: [{ ref: "AC-1", statement: "Feeders pass", measure: "VSWR <= 1.5 on 100% of feeders",
    owner_id: "qa", evidence_required: "sweep reports", gate_ref: "gate-acceptance", requirement_ref: "REQ-1" }],
  checkpoints: [{ ref: "QC-1", title: "Tower inspection", record_type: "itp", owner_id: "qa", stage_ref: "build", hold_point: true }],
  declared_ncr_severities: ["Critical", "Major"],
};

describe("initiation Quality/Acceptance plan", () => {
  it("is ready with measurable criteria, QC checkpoints and an independent effectiveness reviewer", () => {
    const v = assessInitiationQualityPlan(plan);
    expect(v.ready).toBe(true);
    expect(v.dashboard_row).toMatchObject({ surface: "pmo_dashboard", acceptance_criteria: 1, hold_points: 1, critical_blocks_acceptance: true });
    expect(v.triggers.map((t) => t.kind)).toContain("initiation_ncr_sla_declared");
  });
  it("blocks unmeasurable criteria, a non-independent reviewer and a severity that opens no NCR", () => {
    const v = assessInitiationQualityPlan({ ...plan, effectiveness_reviewer_id: "qa",
      criteria: [{ ...plan.criteria[0]!, measure: null }], declared_ncr_severities: ["Minor"] });
    expect(v.ready).toBe(false);
    expect(v.problems).toEqual(expect.arrayContaining([
      "criterion_measure_required:AC-1", "effectiveness_reviewer_not_independent",
      "declared_severity_does_not_open_ncr:Minor"]));
  });
  it("settings refuse unknown keys", () => {
    expect(validateInitiationQualitySettings({ nope: "x" })).toEqual(["nope"]);
    expect(validateInitiationQualitySettings({ min_qc_checkpoints: 2 })).toEqual([]);
  });
});

describe("initiation quality AI draft governance", () => {
  const build = () => buildInitiationQualityAiDraft({
    target_place: "quality.initiation_plan", target_ref: "INIT-1:quality-plan",
    initiation_card_ref: "INIT-1", project_ref: "P1", plc_gate_ref: "gate-0",
    current: { acceptance_owner_id: null }, proposed: { acceptance_owner_id: "pm" },
    relations: { initiation_card: ["INIT-1"], criteria: ["AC-1"] }, owner_id: "qa",
    dates: { effectiveness_due: "2027-02-01" }, dependencies: ["charter"], evidence_refs: ["spec:1"],
    sources: { acceptance_owner_id: "charter:v2" }, base_version: 1, proposed_by: "ask",
    settings: { ai_draft_enabled: true },
  });
  it("drafts with diff/sources/idempotency and is never acceptance before approval", () => {
    const d = build();
    expect(d.official).toBe(false);
    expect(d.idempotency_key).toBe(build().idempotency_key);
    expect(() => assertInitiationQualityDraftApproved(d)).toThrow(/no official/);
  });
  it("review/approve need current permission, a human, not the proposer, fresh version; undo reverts", () => {
    const reviewer = { id: "qa", kind: "human" as const, permissions: [INITIATION_QUALITY_PERMISSIONS.review] };
    const approver = { id: "sponsor", kind: "human" as const, permissions: [INITIATION_QUALITY_PERMISSIONS.approve] };
    expect(() => transitionInitiationQualityAiDraft(build(), "submit_review",
      { id: "qa", kind: "human", permissions: [] })).toThrow(/missing_current_permission/);
    const inReview = transitionInitiationQualityAiDraft(build(), "submit_review", reviewer);
    expect(() => transitionInitiationQualityAiDraft(inReview, "approve", approver, 7)).toThrow(/draft_stale/);
    const approved = transitionInitiationQualityAiDraft(inReview, "approve", approver, 1);
    assertInitiationQualityDraftApproved(approved);
    expect(transitionInitiationQualityAiDraft(approved, "undo", approver).revert_patch).toEqual({ acceptance_owner_id: null });
  });
});

import { assessInitiationQualityRoleHolders, initiationAcceptanceGate, initiationQualityAuthority, ncrEscalationReport } from "../src/registers/initiation-quality.rules";
describe("role authority 318-320 + NCR report/acceptance (PMI-02/INIT-05)", () => {
  it("quality closes NCR, senior user accepts benefits, contractor never accepts own work", () => {
    expect(initiationQualityAuthority({ role: "quality", action: "close_ncr" }).allowed).toBe(true);
    expect(initiationQualityAuthority({ role: "contractor", action: "close_ncr" }).allowed).toBe(false);
    expect(initiationQualityAuthority({ role: "pmo_controlling", action: "override_decision" }).allowed).toBe(false);
    expect(assessInitiationQualityRoleHolders({}).problems.length).toBeGreaterThan(0);
  });
  it("report shows open/overdue/repeat and escalates overdue critical", () => {
    const rows = [1, 2, 3].map((i) => ({ code: `QC-${i}-NCR`, severity: "Critical", status: "Open", state: "approved",
      due_date: "2026-12-01", raised_date: "2026-11-24", linked_record: `QC-${i}`, site_code: "S1", contractor: "C1" }));
    const r = ncrEscalationReport(rows, "2026-12-14");
    expect(r.open).toHaveLength(3); expect(r.overdue).toHaveLength(3);
    expect(r.repeat_groups[0]).toMatchObject({ count: 3 });
    expect(r.escalations.map((e) => e.reason)).toContain("critical_ncr_overdue_blocks_acceptance");
    expect(r.by_site).toEqual({ S1: 3 });
  });
  it("acceptance gate blocks on missing evidence, blocking NCR and open conditions", () => {
    expect(initiationAcceptanceGate({ criteria: [{ ref: "AC1", measure: "VSWR<=1.5", evidence_ref: null }],
      blocking_ncr_codes: ["QC-1-NCR"], open_condition_keys: ["c1"] }).may_accept).toBe(false);
    expect(initiationAcceptanceGate({ criteria: [{ ref: "AC1", measure: "VSWR<=1.5", evidence_ref: "sweep-1" }],
      blocking_ncr_codes: [], open_condition_keys: [] }).may_accept).toBe(true);
  });
});

describe("persisted initiation quality settings (12223)", () => {
  it("quality_capa carries the initiation object with AI drafts off by default", () => {
    const capa = qualityCapaSettings(undefined);
    expect(capa.initiation.enabled).toBe(true);
    expect(capa.initiation.ai_draft_enabled).toBe(false);
    expect(qualityCapaSettings({ initiation: { ai_draft_enabled: true, min_qc_checkpoints: 3 } })
      .initiation).toMatchObject({ ai_draft_enabled: true, min_qc_checkpoints: 3 });
  });
});
