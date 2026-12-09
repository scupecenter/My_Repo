import { describe, expect, it } from "vitest";
import { rslBin, rslSummary, rslValue } from "../src/dashboard/dashboard-extras.rules";

describe("RSL deviation rules", () => {
  it("keeps only numbers below 40 dB in size", () => {
    expect(rslValue("2.5")).toBe(2.5);
    expect(rslValue("-39.9")).toBe(-39.9);
    expect(rslValue("40")).toBeNull();
    expect(rslValue("n/a")).toBeNull();
    expect(rslValue("")).toBeNull();
    expect(rslValue(null)).toBeNull();
  });
  it("puts each value in its bin", () => {
    const cases: [number, string][] = [
      [-12, "lt_m9"], [-9, "m9_m6"], [-6.5, "m9_m6"], [-6, "m6_m3"], [-3, "m3_m1"], [-1.5, "m3_m1"],
      [-1, "pm1"], [0, "pm1"], [1, "pm1"], [1.1, "p1_p3"], [3, "p1_p3"], [4, "p3_p6"], [7, "p6_p9"], [9, "p6_p9"], [9.5, "gt_p9"],
    ];
    for (const [x, bin] of cases) expect(rslBin(x), String(x)).toBe(bin);
  });
  it("counts the links outside the tolerance", () => {
    const r = rslSummary(["0.5", "-3", "3.1", "-4", "x", "55", null], 3);
    expect(r.links_total).toBe(4);
    expect(r.outside_tolerance).toBe(2);
    expect(r.bins.reduce((a, b) => a + b.count, 0)).toBe(4);
    expect(rslSummary(["-3", "3.1", "-4"], 2).outside_tolerance).toBe(3);
  });
});
