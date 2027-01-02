import { describe, expect, it } from "vitest";
import {
  OFFICIAL_TEMPLATES, assembleOfficialReport, officialReportDedupeKey, pmiReportingSettings,
  sustainabilityFromBusinessCase,
} from "../src/reports/pmi-reporting.rules";
import { reportByKey } from "../src/reports/report-catalogue";

const on = pmiReportingSettings({
  enabled: true,
  templates_enabled: OFFICIAL_TEMPLATES.map((t) => t.key),
  checkpoint_cadence: "stage_gate",
});
const run = (report_key: string) => ({
  report_key, as_of: "2026-12-14T10:00:00.000Z", definition_version: 1,
  totals: { count: 3, sums: {} }, truncated: false,
});


const bcSource = (over: Record<string, unknown> = {}) => ({
  id: "10000000-0000-4000-8000-000000000001",
  sustainability_metrics: [{ key: "co2e", value: 10, unit: "t", source: "fuel invoices",
    decision: "gate", category: "environmental", lifecycle_stage: "operate",
    impact_direction: "negative", measurement_method: "ISO 14064",
    factor_ref: "factor:diesel-2026", baseline: 20, target: 8, period: "2026-Q4" }],
  ethics_review: {
    code_of_conduct: { version: "v3" },
    declarations: [{ person_id: "p1", role: "pm", code_version: "v3", declared_at: "2026-12-01",
      due_date: "2026-12-01", next_due_date: "2027-12-01", conflict_status: "none",
      evidence_ref: "sign:p1-v3" }],
    conflicts: [],
    supplier_criteria: [{ key: "carbon", required: true }],
    supplier_assessments: [{ supplier_id: "sup1", criterion_key: "carbon",
      verdict: "pass", assessed_by: "rev", valid_until: "2027-12-01" }],
  },
  ...over,
});

describe("PMI/PRINCE2 reporting (12111, topics 8/9/10)", () => {
  it("is off by default and every figure section reads an existing catalogue report", () => {
    expect(pmiReportingSettings(null).enabled).toBe(false);
    expect(OFFICIAL_TEMPLATES.map((t) => t.key)).toEqual([
      "business_case", "project_charter", "highlight", "checkpoint", "exception",
      "end_stage", "lessons", "closure", "initiation", "acceptance", "handover",
      "benefits_realisation", "sustainability", "communications_plan",
    ]);
    for (const t of OFFICIAL_TEMPLATES) {
      expect(t.title_en && t.title_ar).toBeTruthy();
      for (const s of t.sections) if (s.report_key) expect(reportByKey(s.report_key), `${t.key}:${s.key}`).toBeTruthy();
    }
    const off = assembleOfficialReport(pmiReportingSettings(null), {
      template_key: "highlight", project_ref: "P1", period: "2026-12",
    });
    expect(off.complete).toBe(false);
    expect(off.problems).toContain("pmi_reporting_disabled");
  });

  it("assembles a checkpoint from live runs and names a missing narrative", () => {
    const full = assembleOfficialReport(on, {
      template_key: "checkpoint", project_ref: "P1", period: "2026-12", stage_ref: "stage:execution",
      narratives: { stage: "Execution, checkpoint 4", next_checkpoint: "2027-01-15" },
      runs: { site_portfolio: run("site_portfolio"), quality_inspections: run("quality_inspections"), issues_overview: run("issues_overview") },
    });
    expect(full.complete).toBe(true);
    expect(full.lineage).toHaveLength(3);
    const partial = assembleOfficialReport(on, {
      template_key: "checkpoint", project_ref: "P1", period: "2026-12",
      runs: { site_portfolio: run("site_portfolio") },
    });
    expect(partial.complete).toBe(false);
    expect(partial.problems).toContain("stage_ref_required");
    expect(partial.missing_required).toContain("stage");
  });

  it("refuses an exception report without tolerance and decision references", () => {
    const base = {
      template_key: "exception", project_ref: "P1", period: "2026-12",
      narratives: { breach: "Cost +12%", options: "A/B", recommendation: "A", decision: "Approve A" },
      runs: { pmo_metrics: run("pmo_metrics") },
    };
    const refused = assembleOfficialReport(on, base);
    expect(refused.complete).toBe(false);
    expect(refused.problems).toEqual(expect.arrayContaining(["decision_ref_required", "tolerance_ref_required"]));
    const ok = assembleOfficialReport(on, { ...base, tolerance_ref: "tol:cost", decision_ref: "decision:42" });
    expect(ok.complete).toBe(true);
    expect(ok.decision_ref).toBe("decision:42");
  });

  it("prevents a duplicate report: same template/project/period/source versions", () => {
    const input = {
      template_key: "highlight", project_ref: "P1", period: "2026-12",
      narratives: { next: "Continue" },
      runs: { site_portfolio: run("site_portfolio"), pmo_metrics: run("pmo_metrics") },
    };
    const first = assembleOfficialReport(on, input);
    expect(first.complete).toBe(true);
    const again = assembleOfficialReport(on, { ...input, issued_keys: [first.dedupe_key] });
    expect(again.duplicate).toBe(true);
    expect(again.complete).toBe(false);
    expect(officialReportDedupeKey({ ...input, period: "2027-01" })).not.toBe(first.dedupe_key);
  });

  it("sustainability reads the one business case; manual counts are refused", () => {
    const manual = assembleOfficialReport(on, {
      template_key: "sustainability", project_ref: "P1", period: "2026",
      metrics: [{ code: "co2e", value: 10, unit: "t", source_ref: "x", factor_ref: "f" }],
      ethics: { source_ref: "manual", declarations_total: 1, declarations_complete: 1,
        conflicts_undeclared: 0, conflicts_escalated: 0, supplier_assessed: 1, supplier_total: 1 },
    });
    expect(manual.complete).toBe(false);
    expect(manual.problems).toEqual(expect.arrayContaining([
      "manual_sustainability_aggregates_refused", "business_case_ref_required"]));
    const noFactor = bcSource();
    (noFactor.sustainability_metrics[0] as any).factor_ref = null;
    const bare = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: noFactor as any });
    expect(bare.problems).toContain("metric_factor_ref_required:co2e");
    const sourced = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: bcSource() as any });
    expect(sourced.complete).toBe(true);
    expect(sourced.metrics[0]?.source_ref).toContain("pmo_business_case:");
    expect(sourced.sustainability_summary).toMatchObject({ code_version: "v3",
      declarations_total: 1, supplier_total: 1, by_category: { environmental: 1 },
      declaration_rate: 100, supplier_coverage: 100 });
    expect(sourced.metrics[0]).toMatchObject({ category: "environmental",
      period: "2026-Q4", deviation_vs_baseline_pct: -50, deviation_vs_target_pct: 25 });
    const derived = sustainabilityFromBusinessCase(bcSource() as any, "2026-12-14");
    expect(derived.ethics).toMatchObject({ declarations_complete: 1, supplier_assessed: 1 });
  });
});

describe("PMI-08 sustainability/ethics report aspect + INIT-06/07 (decision 317)", () => {
  it("undeclared conflict and overdue declaration surface from the register and escalate", () => {
    const src = bcSource();
    (src.ethics_review as any).declarations[0].next_due_date = "2026-01-01";
    (src.ethics_review as any).conflicts = [{ id: "c1", person_id: "p1", declared: false,
      status: "open", related_party_id: "sup1" }];
    const r = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: src as any });
    expect(r.complete).toBe(false);
    expect(r.problems).toEqual(expect.arrayContaining([
      "conflict_undeclared_escalation_required", "declarations_overdue"]));
    expect(r.sustainability_summary).toMatchObject({
      conflicts_undeclared: 1, declarations_overdue: 1,
      escalation_required: true, auditable: true });
    expect(r.pmo_dashboard.health).toBe("blocked");
  });
  it("clean register aggregates complete; below-threshold coverage is named", () => {
    const ok = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: bcSource() as any });
    expect(ok.complete).toBe(true);
    expect(ok.sustainability_summary?.escalation_required).toBe(false);
    const src = bcSource();
    (src.ethics_review as any).supplier_assessments.push(
      { supplier_id: "sup2", criterion_key: "carbon", verdict: "not_assessed" });
    const low = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: src as any });
    expect(low.problems).toContain("supplier_coverage_below_threshold");
    const unavailable = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026",
      business_case_ref: "10000000-0000-4000-8000-000000000001",
      business_case_unavailable: true });
    expect(unavailable.problems).toContain("business_case_source_unavailable");
  });

  it("PMI-08 completion: cadence/grace parity, assessor conflict, zero assessments, links", () => {
    const src = bcSource({ status: "approved", portfolio_code: "PF-01",
      approved_by: "sponsor1", go_live_date: "2026-09-01",
      pir_closed_at: "2026-12-01", pir_verdict: "partially_realised",
      benefit_lines: [{ key: "b", planned: 2000, realised: 1500 }],
      settings: { declaration_cadence_months: 6,
        declaration_overdue_grace_days: 30, conflict_escalation_days: 5 } });
    // Declared 2026-12-01 with 6-month cadence and no stored next-due:
    // next due is computed 2027-06-01 from the owning carrier's settings.
    (src.ethics_review as any).declarations[0].next_due_date = null;
    const derived = sustainabilityFromBusinessCase(src as any, "2026-12-14");
    expect(derived.register.declarations_due[0]).toMatchObject({
      next_due_date: "2027-06-01", overdue: false });
    expect(derived.links).toMatchObject({ case_status: "approved",
      portfolio_code: "PF-01", pir_verdict: "partially_realised",
      benefits_planned: 2000, benefits_realised: 1500 });
    const assessor = bcSource();
    (assessor.ethics_review as any).conflicts = [{ id: "c2", person_id: "rev",
      declared: true, status: "open", severity: "low", related_party_id: "sup1" }];
    const r = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: assessor as any });
    expect(r.problems).toContain("conflict_undeclared_escalation_required");
    const zero = bcSource();
    (zero.ethics_review as any).supplier_assessments = [];
    const z = assembleOfficialReport(on, { template_key: "sustainability",
      project_ref: "P1", period: "2026", business_case: zero as any });
    expect(z.problems).toContain("supplier_assessments_required");
    expect(z.complete).toBe(false);
  });
  it("communications plan template needs its decision reference and all sections", () => {
    const r = assembleOfficialReport(on, { template_key: "communications_plan",
      project_ref: "P1", period: "initiation",
      narratives: { audiences: "sponsor/regulator", cadence_channels: "weekly in-app",
        templates_documents: "charter v2", reply_escalation: "PM owns, steering escalates" } });
    expect(r.problems).toContain("decision_ref_required");
    const ok = assembleOfficialReport(on, { template_key: "communications_plan",
      project_ref: "P1", period: "initiation", decision_ref: "decision:init",
      narratives: { audiences: "sponsor/regulator", cadence_channels: "weekly in-app",
        templates_documents: "charter v2", reply_escalation: "PM owns, steering escalates" } });
    expect(ok.complete).toBe(true);
    expect(ok.pmo_dashboard.decision_required).toBe(true);
  });
});

describe("role governance 318-320 in reporting/PMO dashboard", () => {
  it("Business Case needs its single Board Executive owner; PMO Controlling is default", () => {
    const base = { template_key: "business_case", project_ref: "P1", period: "initiation",
      decision_ref: "decision:bc",
      narratives: { justification: "x", recommendation: "x" },
      runs: { pmo_metrics: run("pmo_metrics"), invoices_overview: run("invoices_overview"),
        risk_register: run("risk_register") } };
    const noOwner = assembleOfficialReport(on, base);
    expect(noOwner.problems).toContain("board_executive_owner_required");
    expect(noOwner.pmo_dashboard.governance.pmo_mode).toBe("controlling");
    const ok = assembleOfficialReport(on, { ...base, governance: {
      board_executive_id: "u-board", sponsor_lead_id: "s1", sponsor_deputy_id: "s2",
      committee_chair_id: "u-chair" } });
    expect(ok.complete).toBe(true);
    expect(ok.pmo_dashboard.governance.accountable_role).toBe("board_executive");
  });
  it("Directive PMO without Admin activation and sponsor lead=deputy are refused", () => {
    const r = assembleOfficialReport(on, { template_key: "highlight", project_ref: "P1",
      period: "2026-12", narratives: { next: "x" },
      runs: { site_portfolio: run("site_portfolio"), pmo_metrics: run("pmo_metrics") },
      governance: { pmo_mode: "directive", sponsor_lead_id: "s1", sponsor_deputy_id: "s1" } });
    expect(r.problems).toEqual(expect.arrayContaining([
      "pmo_directive_requires_admin_activation", "sponsor_lead_and_deputy_must_differ"]));
    expect(r.complete).toBe(false);
  });
  it("initiation reflection: quorum judged, benefit deviation computed from sourced figures", () => {
    const base = {
      template_key: "initiation", project_ref: "P1", period: "2026-12",
      decision_ref: "decision:gate-1", stage_ref: "stage:initiation",
      runs: { pmo_metrics: run("pmo_metrics"), risk_register: run("risk_register"), issues_overview: run("issues_overview") },
      initiation: {
        next_gate_ref: "gate:1", next_gate_due: "2027-01-31", gate_readiness_pct: 80,
        committee_decision_refs: ["decision:gate-1"], quorum_required: 5, quorum_present: 4,
        benefit_planned: 100, benefit_actual: 80, benefit_unit: "kUSD",
        benefit_source_ref: "business-case:P1", next_checkpoint: "2027-01-15",
      },
    };
    const noQuorum = assembleOfficialReport(on, base);
    expect(noQuorum.complete).toBe(false);
    expect(noQuorum.problems).toContain("quorum_not_met");
    expect(noQuorum.initiation?.benefit_deviation_pct).toBe(-20);
    expect(noQuorum.initiation?.benefit_deviation_flagged).toBe(true);
    const ok = assembleOfficialReport(on, { ...base,
      initiation: { ...base.initiation, quorum_present: 5 } });
    expect(ok.complete).toBe(true);
    expect(ok.initiation?.quorum_met).toBe(true);
    const unsourced = assembleOfficialReport(on, { ...base,
      initiation: { ...base.initiation, quorum_present: 5, benefit_source_ref: "" } });
    expect(unsourced.problems).toContain("benefit_source_required");
  });

  it("acceptance, handover and benefits reports complete only with their evidence", () => {
    const acc = assembleOfficialReport(on, {
      template_key: "acceptance", project_ref: "P1", period: "2026-12", decision_ref: "decision:acc",
      runs: { quality_inspections: run("quality_inspections"), issues_overview: run("issues_overview") },
      acceptance: { criteria_total: 20, criteria_met: 19, signoff_ref: "signoff:ops", outstanding_defects: 1 },
    });
    expect(acc.complete).toBe(true);
    expect(acc.acceptance?.criteria_pct).toBe(95);
    const noSignoff = assembleOfficialReport(on, {
      template_key: "acceptance", project_ref: "P1", period: "2026-12", decision_ref: "decision:acc",
      runs: { quality_inspections: run("quality_inspections"), issues_overview: run("issues_overview") },
      acceptance: { criteria_total: 20, criteria_met: 21 },
    });
    expect(noSignoff.problems).toEqual(expect.arrayContaining(["signoff_ref_required", "acceptance_criteria_invalid"]));
    const hov = assembleOfficialReport(on, {
      template_key: "handover", project_ref: "P1", period: "2026-12", decision_ref: "decision:hov",
      runs: { site_portfolio: run("site_portfolio") },
      handover: { receiver: "ops-lead", asset_refs: ["doc:as-built", "asset:site-1"], follow_on: "30-day watch" },
    });
    expect(hov.complete).toBe(true);
    const ben = assembleOfficialReport(on, {
      template_key: "benefits_realisation", project_ref: "P1", period: "2026-12",
      narratives: { deviation: "Ramp-up slower", forecast: "Full by Q3" },
      runs: { pmo_metrics: run("pmo_metrics") },
      benefits: [{ code: "savings", planned: 50, actual: 55, unit: "kUSD", source_ref: "finance:2026" }],
    });
    expect(ben.complete).toBe(true);
    expect(ben.benefits[0]?.deviation_pct).toBe(10);
    const benBare = assembleOfficialReport(on, {
      template_key: "benefits_realisation", project_ref: "P1", period: "2026-12",
      narratives: { deviation: "x", forecast: "y" }, runs: { pmo_metrics: run("pmo_metrics") },
    });
    expect(benBare.problems).toContain("benefit_lines_required");
  });
});
