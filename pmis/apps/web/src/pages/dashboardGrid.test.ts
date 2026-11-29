import { describe, expect, it } from "vitest";
import { spanPlan } from "./dashboardLayout";

describe("dashboard card grid (DB-4)", () => {
  it("pairs the follow-up cards and gives an unpaired one the full width", () => {
    expect(spanPlan(["headline", "ops_procurement", "ops_quality", "ops_finance", "regions"])).toEqual({
      headline: "full", ops_procurement: "half", ops_quality: "half", ops_finance: "full", regions: "full",
    });
  });
  it("a hidden card leaves no gap: the plan is made from the shown cards only", () => {
    expect(spanPlan(["ops_procurement", "ops_quality", "ops_finance"]).ops_finance).toBe("full");
    expect(spanPlan(["ops_procurement", "ops_finance"])).toEqual({ ops_procurement: "half", ops_finance: "half" });
    expect(spanPlan([])).toEqual({});
  });
});
