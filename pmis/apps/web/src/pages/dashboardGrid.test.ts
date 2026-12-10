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
  it("a person-chosen half joins the pairing, and the defaults can be left out (DB-A + DB-R)", () => {
    expect(spanPlan(["headline", "site_map"], new Set(["site_map"]))).toEqual({ headline: "full", site_map: "half" });
    expect(spanPlan(["site_map", "ops_procurement", "ops_permits_hse"], new Set(["site_map"]))).toEqual({ site_map: "half", ops_procurement: "half", ops_permits_hse: "half" });
    expect(spanPlan(["site_map", "ops_procurement"], new Set(["site_map"]))).toEqual({ site_map: "half", ops_procurement: "full" }); // the person-chosen half breaks the run, the lone follow-up stays full
    expect(spanPlan(["headline", "site_map", "regions"], new Set(["site_map", "regions"]))).toEqual({ headline: "full", site_map: "half", regions: "half" });
    expect(spanPlan(["ops_procurement", "ops_quality"], undefined, false)).toEqual({ ops_procurement: "full", ops_quality: "full" });
    expect(spanPlan(["ops_procurement"], new Set(["ops_procurement"]), false)).toEqual({ ops_procurement: "half" });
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
