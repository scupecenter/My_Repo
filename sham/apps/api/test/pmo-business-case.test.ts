import { describe, expect, it } from "vitest";
import {
  BUSINESS_CASE_SETTINGS,
  businessCaseEconomics,
  businessCaseErrors,
  irr,
  leakageByCause,
  npv,
  optionEconomics,
  optionValueEconomics,
  paybackYears,
  pirState,
  sustainabilityEthicsVerdict,
  sustainabilityErrors,
  ethicsErrors,
  ethicsRegisterAggregate,
  ethicsRegisterErrors,
  undeclaredConflicts,
  initiationErrors,
  charterMandateView,
  sensitivityAnalysis,
  toleranceFinancialVerdict,
  findDuplicateCases,
  gateReviewVerdict,
  aiBusinessCaseDraftProposal,
  pmoDashboardSummary,
} from "../src/pmo-benefits/business-case.rules";

describe("business case, leakage and PIR (11624)", () => {
  it("is off by default with bilingual labels", () => {
    expect(BUSINESS_CASE_SETTINGS.enabled).toBe(false);
    expect(BUSINESS_CASE_SETTINGS.labels.ar).toBeTruthy();
  });
  it("requires options including do-nothing, a recommendation, risks and rationale", () => {
    const bc = {
      options: [
        { key: "nothing", is_do_nothing: true, cost: 0, benefit: 0 },
        { key: "build", is_do_nothing: false, cost: 1000, benefit: 1500 },
      ],
      recommended_key: "build",
      risks: ["adoption"],
      rationale: "Net value positive with managed risk",
    };
    expect(businessCaseErrors(bc)).toEqual([]);
    expect(businessCaseErrors({ ...bc, options: [bc.options[1]!] })).toContain("do_nothing_option_required");
    expect(optionEconomics(bc.options[1]!)).toEqual({ net: 500, benefit_cost_ratio: 1.5 });
    expect(optionEconomics(bc.options[0]!).benefit_cost_ratio).toBeNull();
  });
  it("attributes leakage by cause and warns past the threshold", () => {
    const l = leakageByCause([
      { key: "a", planned: 1000, realised: 600, cause: "delay" },
      { key: "b", planned: 500, realised: 450, cause: "adoption" },
      { key: "c", planned: 500, realised: 500, cause: null },
    ]);
    expect(l).toMatchObject({ leakage: 450, leakage_pct: 22.5, warning: true });
    expect(l.by_cause[0]).toEqual({ cause: "delay", amount: 400 });
  });
  it("judges value economics: ROI, NPV, IRR, payback and cost of delay", () => {
    const build = { key: "build", is_do_nothing: false, cost: 1000, benefit: 1800,
      cash_flows: [{ year_offset: 0, cost: 1000, benefit: 0 },
        { year_offset: 1, cost: 0, benefit: 600 },
        { year_offset: 2, cost: 0, benefit: 600 },
        { year_offset: 3, cost: 0, benefit: 600 }] };
    const e = optionValueEconomics(build);
    expect(e.roi_pct).toBe(80);
    expect(e.npv).toBeGreaterThan(500);
    expect(e.irr_pct).toBeGreaterThan(30);
    expect(e.payback_years).toBeCloseTo(1.67, 2);
    expect(e.discounted_payback_years).toBeGreaterThan(e.payback_years!);
    expect(e.cost_of_delay).toBeGreaterThan(0);
    expect(e.clears_hurdle).toBe(true);
    expect(npv(build.cash_flows, 0)).toBe(800);
    expect(irr([{ year_offset: 0, cost: 0, benefit: 10 }])).toBeNull();
    expect(paybackYears([{ year_offset: 0, cost: 100, benefit: 0 }])).toBeNull();
    const all = businessCaseEconomics({ options: [
      { key: "do_nothing", is_do_nothing: true, cost: 0, benefit: 0 }, build],
      recommended_key: "build", risks: ["adoption"], rationale: "Net value positive" });
    expect(all.best_key).toBe("build");
    expect(all.recommended_is_best).toBe(true);
    const weak = optionValueEconomics({ key: "weak", is_do_nothing: false, cost: 1000, benefit: 500 });
    expect(weak.npv).toBeLessThan(0);
    expect(weak.clears_hurdle).toBe(false);
  });
  it("runs the PIR clock and refuses closure without lessons and verdict", () => {
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-11-30", closed_at: null, lessons: null, benefits_verdict: null }))
      .toMatchObject({ status: "due", due_date: "2026-11-30" });
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-12-13", closed_at: null, lessons: null, benefits_verdict: null }).status).toBe("overdue");
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-12-13", closed_at: "2026-12-13", lessons: null, benefits_verdict: null }).errors)
      .toEqual(["lessons_required", "benefits_verdict_required"]);
  });
  it("refuses a sustainability number without unit, source and decision", () => {
    const bare = [{ key: "co2e", value: 120, unit: "", source: "", decision: "" }];
    expect(sustainabilityErrors(bare)).toEqual([
      "sustainability_unit_required:co2e",
      "sustainability_source_required:co2e",
      "sustainability_decision_required:co2e",
    ]);
    const sourced = [{ key: "co2e", value: 120, unit: "tCO2e", source: "Fuel invoices 2026-Q3", decision: "Approve fleet renewal" }];
    expect(sustainabilityErrors(sourced)).toEqual([]);
    expect(sustainabilityErrors([], { require_sustainability: true })).toEqual(["sustainability_required"]);
    expect(sustainabilityErrors([{ key: "waste", value: null, unit: "", source: "", decision: "" }])).toEqual([]);
  });
  it("blocks approval on a blocked or incomplete ethics review", () => {
    expect(ethicsErrors({ status: "blocked", reviewer_id: "u1", conflicts_declared: true, decision: "Conflict unresolved" }))
      .toEqual(["ethics_blocked"]);
    expect(ethicsErrors({ status: "cleared", reviewer_id: null, conflicts_declared: false, decision: "" }))
      .toEqual(["ethics_conflicts_not_declared", "ethics_reviewer_required", "ethics_decision_required"]);
    expect(ethicsErrors(null, { require_ethics_review: true })).toEqual(["ethics_review_required"]);
    const v = sustainabilityEthicsVerdict(
      [{ key: "co2e", value: 5, unit: "tCO2e", source: "Meter readings", decision: "Gate decision" }],
      { status: "cleared", reviewer_id: "u2", conflicts_declared: true, decision: "No conflict found" },
      { require_sustainability: true, require_ethics_review: true });
    expect(v).toMatchObject({ approvable: true, sourced_metrics: 1, ethics_status: "cleared" });
  });
});

import {
  assessBusinessCaseChange, benefitMeasureErrors, benefitRealizationDashboard,
  feasibilityErrors, gateReaffirmationErrors, BUSINESS_CASE_CONSUMPTION_CONTRACT,
} from "../src/pmo-benefits/business-case.rules";

describe("initiation completion: feasibility, benefits, change, gate", () => {
  const dims = ["technical", "commercial", "financial", "operational", "legal", "environmental", "schedule"] as const;
  const bc = {
    options: [
      { key: "nothing", is_do_nothing: true, cost: 0, benefit: 0 },
      { key: "build", is_do_nothing: false, cost: 1000, benefit: 1800 },
    ],
    recommended_key: "build", risks: ["adoption"], rationale: "Net value positive",
    assumptions: [{ key: "demand", text: "Demand holds", status: "open" as const }],
    funding: { source: "Capital budget", amount: 1200, currency: "USD", secured: true },
    feasibility: dims.map((dimension) => ({ dimension, verdict: "feasible" as const, evidence: "Assessed with evidence" })),
  };
  it("passes a complete feasibility and funding pass and names the gaps", () => {
    expect(feasibilityErrors(bc, { require_feasibility: true, require_funding: true })).toEqual([]);
    expect(feasibilityErrors({ ...bc, funding: null }, { require_funding: true })).toContain("funding_required");
    expect(feasibilityErrors({ ...bc, feasibility: [] }, { require_feasibility: true }))
      .toContain("feasibility_not_assessed:technical");
    expect(BUSINESS_CASE_CONSUMPTION_CONTRACT.owner).toBe("pmo_business_cases");
    expect(BUSINESS_CASE_CONSUMPTION_CONTRACT.consumer_must_not_store).toContain("options");
  });
  it("measures a benefit with baseline, target, date, owner and source", () => {
    const line = { key: "onair", planned: 100, realised: 80, cause: "delay" as const,
      measure: "Sites on air", unit: "sites", baseline_value: 40, baseline_date: "2026-01-01",
      target_value: 100, target_date: "2027-01-01", owner_id: "u1", source: "Site register" };
    expect(benefitMeasureErrors([line])).toEqual([]);
    expect(benefitMeasureErrors([{ key: "x", planned: 1, realised: 0, cause: null }]))
      .toEqual(["benefit_measure_incomplete:x"]);
    const dash = benefitRealizationDashboard([line]);
    expect(dash.totals).toMatchObject({ expected: 100, realised: 80, deviation: -20, deviation_pct: -20, below_target: 1 });
    expect(dash.items[0]).toMatchObject({ status: "below_target", owner_id: "u1" });
  });
  it("keeps the approved baseline and gates a material change", () => {
    const baseline = { version: 3, approved_by: "u2", approved_at: "2026-12-14T00:00:00Z", snapshot: { frozen: true } };
    const small = assessBusinessCaseChange({ baseline, current: bc,
      proposed: { ...bc, options: [bc.options[0]!, { ...bc.options[1]!, cost: 1050 }] },
      change_request: { reference: "CR-1", reason: "Price update", requested_by: "u1" } });
    expect(small).toMatchObject({ material: false, may_apply: true, baseline_preserved: true, baseline_version: 3 });
    const big = assessBusinessCaseChange({ baseline, current: bc,
      proposed: { ...bc, options: [bc.options[0]!, { ...bc.options[1]!, cost: 1500 }] },
      change_request: { reference: "CR-2", reason: "Scope growth", requested_by: "u1" } });
    expect(big).toMatchObject({ material: true, requires_gate_reaffirmation: true, may_apply: false });
    expect(assessBusinessCaseChange({ baseline: null, current: bc, proposed: bc, change_request: null }).errors)
      .toEqual(["approved_baseline_required", "change_request_required"]);
    expect(gateReaffirmationErrors({ gate: "Gate 2", decided_by: "u1", requested_by: "u1",
      decision: "reaffirmed", baseline_version: 3 })).toEqual(["gate_decider_is_requester"]);
    expect(gateReaffirmationErrors({ gate: "Gate 2", decided_by: "u9", requested_by: "u1",
      decision: "reaffirmed", baseline_version: 3 })).toEqual([]);
  });
  it("requires an owned, dated, evidenced sustainability target", () => {
    expect(sustainabilityErrors([{ key: "co2e", value: 5, unit: "tCO2e", source: "Meters",
      decision: "Gate", target: 3 }])).toEqual([
      "sustainability_owner_required:co2e",
      "sustainability_target_date_required:co2e",
      "sustainability_evidence_required:co2e",
    ]);
    expect(sustainabilityErrors([{ key: "co2e", value: 5, unit: "tCO2e", source: "Meters",
      decision: "Gate", target: 3, owner_id: "u1", target_date: "2027-06-01",
      evidence_ref: "Meter export 2026" }])).toEqual([]);
  });
});

describe("INIT-02 initiation, Charter/Mandate, roles, gate, AI draft", () => {
  const init = {
    problem_statement: "Sites miss activation dates repeatedly",
    assumptions: [{ key: "demand", text: "Demand holds", source: "Pipeline 2026", owner_role: "senior_user" }],
    sponsors: [
      { user_id: "s1", lead: true, deputy_id: "s2" },
      { user_id: "s3", lead: false },
    ],
    charter: {
      purpose: "Deliver activation capacity on time", scope_in: "All regions", scope_out: "Retail",
      mandate: "PM delivers inside tolerance and budget cap",
      executive_id: "e1", senior_user_id: "u1", senior_supplier_id: "v1", pm_id: "pm1",
      board_quorum: 3,
      tolerances: { cost_pct: 10, time_pct: 10, benefit_pct: 15, risk_pct: 20 },
      financial: { budget_cap: 2000, contingency_pct: 10, approval_limit: 500, currency: "USD" },
      signed_by_sponsor: true, signed_at: "2026-12-14",
    },
  };
  const cfg = { require_charter_mandate: true, require_assumptions: true };
  it("accepts a complete package with one lead Sponsor and named roles", () => {
    expect(initiationErrors(init, cfg)).toEqual([]);
    expect(initiationErrors({ ...init, sponsors: [{ user_id: "s1", lead: false }] }, cfg))
      .toContain("sponsor_lead_required");
    expect(initiationErrors({ ...init, charter: { ...init.charter, executive_id: "pm1" } }, cfg))
      .toContain("executive_must_not_be_pm");
    expect(initiationErrors(null, cfg)).toContain("charter_mandate_required");
    expect(initiationErrors(null, { require_charter_mandate: false, require_assumptions: false })).toEqual([]);
  });
  it("generates the Charter view: Sponsor signs/delegates, PMO never overrides", () => {
    const v = charterMandateView("Case", init, "build") as any;
    expect(v.generated_from).toBe("business_case");
    expect(v.roles).toMatchObject({ lead_sponsor_id: "s1", board_chair: "executive",
      business_case_owner: "executive", benefits_and_acceptance_owner: "senior_user",
      feasibility_resources_quality_owner: "senior_supplier" });
    expect(v.pm_authority.delegated_by).toBe("lead_sponsor");
    expect(v.pmo_controlling).toEqual({ governs_above_pm: true, overrides_sponsor: false,
      overrides_board: false, overrides_independent_acceptance: false });
    expect(v.escalation.silence_is_approval).toBe(false);
  });
  it("judges sensitivity, tolerance/financial limits and gate re-review", () => {
    const opt = { key: "build", is_do_nothing: false, cost: 1000, benefit: 1800,
      cash_flows: [{ year_offset: 0, cost: 1000, benefit: 0 }, { year_offset: 1, cost: 0, benefit: 1800 }] };
    const sens = sensitivityAnalysis(opt, undefined, 20);
    expect(sens.downside_npv).toBeLessThan(sens.base_npv);
    expect(sens.upside_npv).toBeGreaterThan(sens.base_npv);
    expect(sens.break_even_benefit_scale).toBeGreaterThan(0);
    expect(toleranceFinancialVerdict(init, { cost: 1050, benefit: 1800, base_cost: 1000, base_benefit: 1800 }).verdict)
      .toBe("within_tolerance");
    expect(toleranceFinancialVerdict(init, { cost: 1200, benefit: 1800, base_cost: 1000, base_benefit: 1800 }))
      .toMatchObject({ verdict: "escalate_before_commitment", escalate_to: "lead_sponsor" });
    expect(toleranceFinancialVerdict(init, { cost: 2500, benefit: 1800, base_cost: 1000, base_benefit: 1800 }).verdict)
      .toBe("stop_until_decision");
    expect(gateReviewVerdict({ status: "approved", leakage_warning: false,
      sustainability_approvable: true, tolerance_verdict: "within_tolerance", pir_status: "not_due" }).verdict)
      .toBe("continue");
    expect(gateReviewVerdict({ status: "approved", leakage_warning: true,
      sustainability_approvable: true, tolerance_verdict: "within_tolerance", pir_status: "not_due" }).verdict)
      .toBe("conditional");
    expect(gateReviewVerdict({ status: "draft", leakage_warning: false,
      sustainability_approvable: true, tolerance_verdict: "within_tolerance", pir_status: "not_due" }).verdict)
      .toBe("not_started");
  });
  it("unifies duplicates and summarises the PMO dashboard", () => {
    const cases = [
      { id: "1", status: "approved", project_id: "p1", title_en: "A" },
      { id: "2", status: "draft", project_id: "p1", title_en: "A copy" },
      { id: "3", status: "rejected", project_id: "p1", title_en: "old" },
    ];
    expect(findDuplicateCases(cases)).toEqual([{ key: "project:p1", ids: ["1", "2"] }]);
    const dash = pmoDashboardSummary([
      { status: "approved", leakage: { warning: true },
        sustainability: { approvable: false, breaches: ["co2e"] },
        gate_review: { verdict: "conditional" }, pir: { status: "overdue" } },
    ], findDuplicateCases(cases)) as any;
    expect(dash).toMatchObject({ total: 1, leakage_warnings: 1, sustainability_breaches: 1, pir_overdue: 1 });
  });
  it("AI drafts only, with sources, Diff and role Review/Approve", () => {
    const ok = aiBusinessCaseDraftProposal({
      actor_permissions: ["benefits_realization:view", "draft:edit"],
      hunks: [{ field: "rationale", before: "", after: "Draft rationale", source: "Case options", confidence: 0.8 },
              { field: "budget_cap", before: null, after: null, source: null, confidence: 0 }],
      idempotency_key: "k1" });
    expect(ok).toMatchObject({ draft_only: true, can_approve: false, can_submit: false,
      can_send: false, can_activate: false, unavailable_fields: ["budget_cap"] });
    expect(ok.approve_roles).toEqual(["executive", "lead_sponsor"]);
    const denied = aiBusinessCaseDraftProposal({ actor_permissions: [], hunks: [], idempotency_key: "" });
    expect(denied.errors).toContain("actor_permission_required");
  });
  it("PMI-08: threshold breach, supplier criterion and overdue declaration escalate", () => {
    const v = sustainabilityEthicsVerdict(
      [{ key: "co2e", value: 150, unit: "tCO2e", source: "Fuel invoices", decision: "Gate 2",
         category: "environmental", threshold: 100, direction: "at_most",
         supplier_criterion: "ISO 14001 or equivalent" }],
      { status: "in_review", reviewer_id: "u1", conflicts_declared: true, decision: "",
        declaration_due_date: "2026-01-01", code_of_conduct_ack: true },
      { require_sustainability: true, require_ethics_review: false, today: "2026-12-14" });
    expect(v.breaches).toEqual(["co2e"]);
    expect(v.supplier_criteria).toBe(1);
    expect(v.declaration_overdue).toBe(true);
    expect(v.escalation_to).toBe("sponsor");
    expect(v.approvable).toBe(false);
  });
  it("PMI-08 register: periodic declarations, overdue and code version are auditable", () => {
    const review = {
      status: "cleared" as const, reviewer_id: "rev", conflicts_declared: true,
      decision: "cleared", escalation_owner_id: "owner",
      code_of_conduct: { version: "v3", owner_id: "owner", document_ref: "doc:code-v3", effective_date: "2026-01-01" },
      declarations: [
        { person_id: "p1", role: "pm", code_version: "v3", declared_at: "2026-01-01",
          due_date: "2026-01-15", conflict_status: "none" as const, evidence_ref: "sign:p1-v3" },
        { person_id: "p2", role: "buyer", code_version: "v2", declared_at: null,
          due_date: "2026-02-01", conflict_status: "none" as const },
      ],
    };
    const cfg = { require_code_of_conduct: true, require_declarations: true,
      declaration_cadence_months: 12, today: "2026-12-14" };
    const agg = ethicsRegisterAggregate(review, cfg);
    expect(agg).toMatchObject({ code_version: "v3", declarations_total: 2,
      declarations_complete: 1, declaration_rate: 50, declarations_overdue: 1,
      escalation_required: true, escalation_owner_id: "owner", auditable: true });
    expect(agg.declarations_overdue_refs).toEqual(["p2:v2:2026-02-01"]);
    expect(ethicsRegisterErrors(review, cfg)).toEqual(expect.arrayContaining([
      "declaration_code_version_mismatch:p2", "declarations_overdue",
      "declaration_rate_below_threshold"]));
  });
  it("PMI-08 register: undeclared conflicts are detected and escalate to the owner", () => {
    const review = {
      status: "in_review" as const, reviewer_id: "rev", conflicts_declared: false,
      decision: "", escalation_owner_id: "owner",
      declarations: [{ person_id: "p1", role: "buyer", code_version: "v3",
        declared_at: "2026-12-01", due_date: "2026-12-01", conflict_status: "none" as const }],
      conflicts: [{ id: "c1", person_id: "p1", related_party_type: "supplier" as const,
        related_party_id: "sup1", description: "Spouse works for supplier",
        declared: true, severity: "high" as const, owner_id: "owner", status: "open" as const }],
      supplier_criteria: [{ key: "carbon", label: "Carbon", category: "environmental" as const,
        weight: 100, method: "ISO 14064 inventory", required: true }],
      supplier_assessments: [{ supplier_id: "sup1", criterion_key: "carbon",
        verdict: "pass" as const, assessed_by: "p1", assessed_at: "2026-12-02",
        evidence_ref: "audit:sup1-2026" }],
    };
    expect(undeclaredConflicts(review).map((c) => c.id)).toEqual(["c1"]);
    const v = sustainabilityEthicsVerdict([], review,
      { require_sustainability: false, require_ethics_review: false, today: "2026-12-14" });
    expect(v.approvable).toBe(false);
    expect(v.errors).toContain("conflict_undeclared_escalation_required");
    expect(v.escalation_to).toBe("owner");
    expect(v.ethics_register).toMatchObject({ conflicts_undeclared: 1,
      supplier_criteria_defined: 1, supplier_total: 1, supplier_assessed: 1,
      supplier_coverage: 100 });
  });
  it("PMI-08 register: supplier criteria are defined, weighted and assessed; ESG is classified", () => {
    const review = {
      status: "cleared" as const, reviewer_id: "rev", conflicts_declared: true, decision: "ok",
      supplier_criteria: [
        { key: "carbon", label: "Carbon", category: "environmental" as const, weight: 60,
          method: "inventory", required: true },
        { key: "labour", label: "Labour", category: "social" as const, weight: 30,
          method: "audit", required: true }],
      supplier_assessments: [{ supplier_id: "sup1", criterion_key: "unknown",
        verdict: "fail" as const, assessed_by: "rev", assessed_at: "2026-12-01",
        evidence_ref: "audit:x" }],
    };
    expect(ethicsRegisterErrors(review, { require_supplier_criteria: true, today: "2026-12-14" }))
      .toEqual(expect.arrayContaining(["supplier_criteria_weights_must_total_100",
        "supplier_assessment_unknown_criterion:unknown", "supplier_assessment_failed",
        "supplier_coverage_below_threshold"]));
    expect(sustainabilityErrors(
      [{ key: "jobs", value: 10, unit: "jobs", source: "HR plan", decision: "gate" }],
      { require_sustainability: true, require_esg_classification: true }))
      .toContain("sustainability_classification_incomplete:jobs");
    const classified = sustainabilityEthicsVerdict(
      [{ key: "jobs", value: 10, unit: "jobs", source: "HR plan", decision: "gate",
         category: "social", lifecycle_stage: "operate", impact_direction: "positive",
         measurement_method: "payroll count", period: "2026-Q4", review_date: "2027-03-31",
         baseline: 8, target: 12, owner_id: "owner", target_date: "2027-06-30",
         evidence_ref: "hr:jobs-2026" }],
      null, { require_sustainability: true, require_ethics_review: false,
        require_esg_classification: true, today: "2026-12-14" });
    expect(classified.by_category).toEqual({ social: 1 });
    expect(classified.approvable).toBe(true);
    expect(classified.impact[0]).toMatchObject({ key: "jobs", unit: "jobs",
      source: "HR plan", period: "2026-Q4", deviation_vs_baseline_pct: 25,
      deviation_vs_target_pct: -16.67 });
  });
  it("PMI-08 completion: zero supplier assessments, below-threshold pass and escalation-due block", () => {
    const base = { status: "cleared" as const, reviewer_id: "rev",
      conflicts_declared: true, decision: "ok", escalation_owner_id: "owner",
      code_of_conduct: { version: "v3", owner_id: "owner",
        document_ref: "doc:code-v3", effective_date: "2026-01-01" },
      supplier_criteria: [{ key: "carbon", label: "Carbon",
        category: "environmental" as const, weight: 100, threshold: 80,
        unit: "score", method: "inventory", required: true }] };
    expect(ethicsRegisterErrors({ ...base, supplier_assessments: [] },
      { require_supplier_criteria: true, today: "2026-12-14" }))
      .toContain("supplier_assessments_required");
    expect(ethicsRegisterErrors({ ...base, supplier_assessments: [
      { supplier_id: "sup1", criterion_key: "carbon", score: 50,
        verdict: "pass" as const, assessed_by: "rev",
        assessed_at: "2026-12-01", evidence_ref: "audit:sup1" }] },
      { require_supplier_criteria: true, today: "2026-12-14" }))
      .toContain("supplier_assessment_below_threshold:sup1:carbon");
    const due = ethicsRegisterErrors({ ...base, conflicts: [
      { id: "c9", person_id: "p1", related_party_type: "supplier" as const,
        related_party_id: "sup1", description: "declared family link",
        declared: true, severity: "high" as const, owner_id: "owner",
        status: "open" as const, due_date: "2027-06-01" }] },
      { today: "2026-12-14" });
    expect(due).toContain("conflict_escalation_due:c9");
    const escalated = ethicsRegisterErrors({ ...base, conflicts: [
      { id: "c9", person_id: "p1", related_party_type: "supplier" as const,
        related_party_id: "sup1", description: "declared family link",
        declared: true, severity: "high" as const, owner_id: "owner",
        status: "escalated" as const, escalated_to_id: "owner",
        escalated_at: "2026-12-10", due_date: "2027-06-01" }] },
      { today: "2026-12-14" });
    expect(escalated).not.toContain("conflict_escalation_due:c9");
  });
  it("PMI-08 completion: ESG categories, review clock and declaration evidence are judged", () => {
    expect(sustainabilityErrors(
      [{ key: "co2e", value: 5, unit: "tCO2e", source: "Meters", decision: "gate",
         category: "environmental", lifecycle_stage: "operate",
         impact_direction: "negative", measurement_method: "ISO 14064",
         factor_ref: "factor:diesel" }],
      { require_sustainability: true, require_esg_classification: true,
        require_esg_categories: ["environmental", "social"], today: "2026-12-14" }))
      .toEqual(expect.arrayContaining(["sustainability_classification_incomplete:co2e",
        "sustainability_review_required:co2e", "sustainability_category_required:social"]));
    expect(ethicsRegisterErrors(
      { status: "in_review", reviewer_id: "rev", conflicts_declared: false, decision: "",
        declarations: [{ person_id: "p1", role: "pm", code_version: "v3",
          declared_at: "2026-12-01", due_date: "2026-12-01",
          conflict_status: "none" as const }] },
      { require_declarations: true, today: "2026-12-14" }))
      .toEqual(expect.arrayContaining(["declaration_evidence_required:p1",
        "declaration_rate_below_threshold"]));
  });

});
