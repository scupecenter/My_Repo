import { describe, expect, it } from "vitest";
import { tabCodes, tabProjectStatus } from "../src/dashboard/dashboard-tab-activities.rules";

/** Contract 0.15.1220: the CW and TE tab figures count only their listed activities, weighted by their own weights. */
const ps = {
  progress_pct: 50,
  planned_pct: 60,
  spi: 0.8,
  activities: [
    { code: "A2", weight: 10, progress_pct: 100 },
    { code: "A4", weight: 30, progress_pct: 50 },
    { code: "A5", weight: 20, progress_pct: 20 },
    { code: "A6", weight: 20, progress_pct: 0, measured: false },
    { code: "A7", weight: 20, progress_pct: 80 },
  ],
};

describe("tab project status", () => {
  it("CW is the weighted mean of A2 and A4", () => {
    const r = tabProjectStatus(ps, ["A2", "A4"]) as typeof ps & { tab_activities: string[] };
    expect(r.progress_pct).toBe(62.5);
    expect(r.activities.map((a) => a.code)).toEqual(["A2", "A4"]);
    expect(r.planned_pct).toBeNull();
    expect(r.spi).toBeNull();
    expect(r.tab_activities).toEqual(["A2", "A4"]);
  });
  it("TE leaves out an activity that could not be measured and redistributes its weight", () => {
    const r = tabProjectStatus(ps, ["A5", "A6", "A7"]) as typeof ps;
    expect(r.progress_pct).toBe(50);
    expect(r.activities).toHaveLength(3);
  });
  it("no listed activity measured gives 0, and PMO (no list) is unchanged", () => {
    expect((tabProjectStatus(ps, ["A9"]) as typeof ps).progress_pct).toBe(0);
    expect(tabProjectStatus(ps, null)).toBe(ps);
    expect(tabProjectStatus(undefined, ["A2"])).toBeUndefined();
  });
  it("reads the list by view: CW and TE only", () => {
    const s = { cw: ["A2"], te: ["A5"] };
    expect(tabCodes("CW", s)).toEqual(["A2"]);
    expect(tabCodes("TE", s)).toEqual(["A5"]);
    expect(tabCodes("OM", s)).toBeNull();
    expect(tabCodes(undefined, s)).toBeNull();
  });
});
