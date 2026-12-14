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
