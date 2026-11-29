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

import { tabRows, orderedVisible } from "./dashboardLayout";
describe("Project Status card first (DB-1)", () => {
  const cards = ["site_map", "headline", "health_ps", "regions"];
  it("leads a tab that has no saved layout", () => {
    expect(orderedVisible(undefined, cards)).toEqual(["health_ps", "site_map", "headline", "regions"]);
  });
  it("a saved layout wins and the card can be hidden", () => {
    expect(orderedVisible({ order: ["site_map", "health_ps"], hidden: [] }, cards)[0]).toBe("site_map");
    expect(orderedVisible({ order: [], hidden: ["health_ps"] }, cards)).not.toContain("health_ps");
    expect(tabRows(undefined, cards)[0]).toEqual({ code: "health_ps", shown: true });
  });
});
