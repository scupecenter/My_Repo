import { describe, expect, it } from "vitest";
import { portfolioExceptionsPutSchema } from "../src/dashboard/dashboard-settings.schema";

/** 11614: the full exception-first settings document, off by default, ranges checked at the door. */
const doc = {
  reason: "enable exceptions",
  enabled: false,
  spi_threshold: 0.9,
  lag_pp_threshold: 10,
  site_lag_pp_threshold: 25,
  decision_window_days: 7,
  max_items: 10,
  ordering: "severity",
  include_regions: true,
  include_unassigned: true,
  freshness_warn_days: 7,
  perf_p95_budget_ms: 300,
};

describe("portfolio exceptions settings (11614)", () => {
  it("accepts the seeded off-by-default document", () => {
    expect(portfolioExceptionsPutSchema.parse(doc).enabled).toBe(false);
  });
  it("refuses out-of-range thresholds, a bad ordering and unknown keys", () => {
    expect(() => portfolioExceptionsPutSchema.parse({ ...doc, spi_threshold: 1.2 })).toThrow();
    expect(() => portfolioExceptionsPutSchema.parse({ ...doc, max_items: 51 })).toThrow();
    expect(() => portfolioExceptionsPutSchema.parse({ ...doc, ordering: "random" })).toThrow();
    expect(() => portfolioExceptionsPutSchema.parse({ ...doc, extra: 1 })).toThrow();
  });
});
