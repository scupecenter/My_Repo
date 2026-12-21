import { describe, expect, it } from "vitest";
import {
  EXCEPTION_BENEFIT_SETTINGS,
  benefitException,
  evaluateException,
  exceptionReportErrors,
} from "../src/pmo-benefits/exception-benefit.rules";

describe("exception and benefit (PMO8-20261214-04)", () => {
  it("is reporting-on by default with bilingual labels and never auto-approves", () => {
    expect(EXCEPTION_BENEFIT_SETTINGS.enabled).toBe(true);
    expect(EXCEPTION_BENEFIT_SETTINGS.labels.ar).toBeTruthy();
    const v = evaluateException([{ dimension: "cost", tolerance_pct: 10, forecast_variance_pct: 5 }]);
    expect(v.level).toBe("within_tolerance");
    expect(v.auto_approved).toBe(false);
    expect(v.exception_report_required).toBe(false);
  });
  it("escalates a tolerance breach and requires an exception report", () => {
    const v = evaluateException([
      { dimension: "time", tolerance_pct: 5, forecast_variance_pct: 30 },
      { dimension: "benefit", tolerance_pct: 10, forecast_variance_pct: -25 },
    ]);
    expect(v.breached).toEqual(["time", "benefit"]);
    expect(v.level).toBe("board");
    expect(v.owner_role).toBe("board");
    expect(v.exception_report_required).toBe(true);
  });
  it("treats a benefit shortfall as warning then exception, owner required", () => {
    expect(benefitException({ planned: 100, forecast_realised: 95, owner_id: "u1" }).status).toBe("on_track");
    expect(benefitException({ planned: 100, forecast_realised: 85, owner_id: "u1" }).status).toBe("warning");
    const ex = benefitException({ planned: 100, forecast_realised: 70, owner_id: null });
    expect(ex.status).toBe("exception");
    expect(ex.shortfall_pct).toBe(30);
    expect(ex.errors).toContain("benefit_owner_required");
  });
  it("requires a complete exception report", () => {
    expect(exceptionReportErrors({ cause: "", impact: "", options: [], recommendation: "", benefit_impact: "", decision_needed_by: null }).length).toBe(6);
    expect(exceptionReportErrors({
      cause: "supplier delay on site", impact: "go-live slips one stage",
      options: ["add crew", "re-sequence"], recommendation: "add crew within budget",
      benefit_impact: "benefit delayed one quarter", decision_needed_by: "2026-12-20",
    })).toEqual([]);
  });
});
