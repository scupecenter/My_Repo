import { describe, expect, it } from "vitest";
import {
  BUSINESS_CASE_SETTINGS,
  businessCaseErrors,
  leakageByCause,
  optionEconomics,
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
  it("runs the PIR clock and refuses closure without lessons and verdict", () => {
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-11-30", closed_at: null, lessons: null, benefits_verdict: null }))
      .toMatchObject({ status: "due", due_date: "2026-11-30" });
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-12-13", closed_at: null, lessons: null, benefits_verdict: null }).status).toBe("overdue");
    expect(pirState({ go_live_date: "2026-09-01", today: "2026-12-13", closed_at: "2026-12-13", lessons: null, benefits_verdict: null }).errors)
      .toEqual(["lessons_required", "benefits_verdict_required"]);
  });
});
