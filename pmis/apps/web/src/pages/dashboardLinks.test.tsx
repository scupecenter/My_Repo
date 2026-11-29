import { describe, expect, it } from "vitest";
import { sitesLink, withDashFilters } from "./dashboardLinks";

describe("dashboard card links keep the dashboard filters", () => {
  it("adds region, cluster and phase to a register link", () => {
    expect(withDashFilters("/registers/quality", {})).toBe("/registers/quality");
    expect(withDashFilters("/registers/quality", { region_id: "6", cluster_code: "C1", project_phase: "P1" })).toBe(
      "/registers/quality?region_id=6&cluster_code=C1&project_phase=P1",
    );
    expect(withDashFilters("/registers/x?a=1", { region_id: "6" })).toBe("/registers/x?a=1&region_id=6");
  });
  it("opens the sites of one phase, or of no phase, or of the quick filter phases", () => {
    const one = new URL(sitesLink({ region_id: "6" }, "Phase 1"), "http://x");
    expect(one.pathname).toBe("/sites");
    expect(one.searchParams.get("region_id")).toBe("6");
    expect(JSON.parse(one.searchParams.get("adv") as string).items[0]).toMatchObject({ field: "project_phase", operator: "is", value: "Phase 1" });
    expect(JSON.parse(new URL(sitesLink({}, null), "http://x").searchParams.get("adv") as string).items[0].operator).toBe("empty");
    expect(JSON.parse(new URL(sitesLink({ project_phase: "A,B" }), "http://x").searchParams.get("adv") as string).items[0]).toMatchObject({ operator: "in", value: ["A", "B"] });
    expect(sitesLink({})).toBe("/sites");
  });
});
