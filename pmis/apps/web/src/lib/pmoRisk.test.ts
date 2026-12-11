// PMO-05 (0.15.9905): unit tests for the portfolio risk helpers (no API).

import { describe, expect, it } from "vitest";
import {
  bandOf,
  sortSitesByExposure,
  trendChange,
  type PmoAggregation,
  type PmoTrendItem,
} from "./pmoRisk";

describe("bandOf", () => {
  it("maps scores to the 5x5 bands", () => {
    expect(bandOf(25)).toBe("critical");
    expect(bandOf(20)).toBe("critical");
    expect(bandOf(16)).toBe("high");
    expect(bandOf(10)).toBe("high");
    expect(bandOf(9)).toBe("medium");
    expect(bandOf(5)).toBe("medium");
    expect(bandOf(4)).toBe("low");
    expect(bandOf(1)).toBe("low");
    expect(bandOf(null)).toBeNull();
    expect(bandOf(undefined)).toBeNull();
    expect(bandOf(0)).toBeNull();
  });
});

describe("trendChange", () => {
  const item = (exposure: number | null): PmoTrendItem => ({
    week_start: "2026-11-30",
    week_end: "2026-12-06",
    exposure,
    risk_count: null,
    open_count: null,
    critical: null,
    high: null,
    medium: null,
    low: null,
    snapshot_date: null,
  });

  it("compares the first and last weeks that have a snapshot", () => {
    expect(trendChange([item(null), item(10), item(null), item(14)])).toBe(4);
    expect(trendChange([item(14), item(10)])).toBe(-4);
  });

  it("needs two snapshots to say anything", () => {
    expect(trendChange([item(null), item(10)])).toBeNull();
    expect(trendChange([])).toBeNull();
  });
});

describe("sortSitesByExposure", () => {
  it("worst exposure first, site code breaks ties", () => {
    const sites: PmoAggregation["sites"] = [
      { site_id: "1", site_code: "B", risk_total: 1, open_total: 1, total_exposure: 4, by_band: {} },
      { site_id: "2", site_code: "A", risk_total: 1, open_total: 1, total_exposure: 25, by_band: {} },
      { site_id: "3", site_code: "C", risk_total: 1, open_total: 1, total_exposure: 4, by_band: {} },
    ];
    const sorted = sortSitesByExposure(sites);
    expect(sorted.map((s) => s.site_code)).toEqual(["A", "B", "C"]);
  });
});
