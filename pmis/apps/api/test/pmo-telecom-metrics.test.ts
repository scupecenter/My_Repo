import { describe, expect, it } from "vitest";
import {
  TELECOM_METRICS,
  TELECOM_METRICS_SETTINGS,
  costPerOnAir,
  goalFullyLinked,
  goalLinkGaps,
  goalsLinkedPct,
  onAirForecast,
  onAirRatePct,
  scopeReadyPct,
} from "../src/pmo-foundation/telecom-metrics.rules";

describe("telecom metrics dictionary (11613)", () => {
  it("carries the twelve bilingual definitions, off by default", () => {
    expect(TELECOM_METRICS).toHaveLength(12);
    expect(TELECOM_METRICS.every((m) => m.name_en && m.name_ar && m.formula)).toBe(true);
    expect(TELECOM_METRICS.map((m) => m.key)).toContain("grid_power_ready_pct");
    expect(TELECOM_METRICS.map((m) => m.key)).toContain("optical_fiber_ready_pct");
    const cost = TELECOM_METRICS.find((m) => m.key === "cost_per_on_air");
    expect(cost).toMatchObject({ recomputable: false, unit: "currency" });
    expect(cost?.dependency).toBeTruthy();
    expect(TELECOM_METRICS_SETTINGS.enabled).toBe(false);
  });
  it("computes rate, forecast, scope readiness and cost without inventing numbers", () => {
    expect(onAirRatePct(30, 40)).toBe(75);
    expect(onAirRatePct(0, 0)).toBe(0);
    expect(onAirForecast({ actual: 30, plannedTotal: 100, trailingOnAir: 20, trailingWeeks: 4, horizonWeeks: 4 })).toBe(50);
    expect(onAirForecast({ actual: 95, plannedTotal: 100, trailingOnAir: 40, trailingWeeks: 4, horizonWeeks: 4 })).toBe(100);
    expect(scopeReadyPct(3, 4)).toBe(75);
    expect(scopeReadyPct(0, 0)).toBeNull();
    expect(costPerOnAir(1000, 4)).toBe(250);
    expect(costPerOnAir(null, 4)).toBeNull();
    expect(costPerOnAir(1000, 0)).toBeNull();
  });
  it("names the missing goal links (investment, funding, benefits, project)", () => {
    expect(goalLinkGaps({ investments: 1, funding_sources: 0, benefits: 2, projects: 1 })).toEqual(["funding"]);
    expect(goalFullyLinked({ investments: 1, funding_sources: 1, benefits: 1, projects: 1 })).toBe(true);
    expect(goalsLinkedPct([
      { investments: 1, funding_sources: 1, benefits: 1, projects: 1 },
      { investments: 0, funding_sources: 1, benefits: 1, projects: 1 },
    ])).toBe(50);
    expect(goalsLinkedPct([])).toBeNull();
  });
});
