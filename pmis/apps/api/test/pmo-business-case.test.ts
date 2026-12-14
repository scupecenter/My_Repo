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
});
