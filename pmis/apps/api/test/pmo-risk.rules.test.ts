// PMO-05 (0.15.9905): pure unit tests for pmo-risk.rules (no database).

import { describe, expect, it } from "vitest";
import {
  clampTopRisks,
  clampTrendWeeks,
  effectivePmoRiskSettings,
  isOverdueResponse,
  isResponseStatus,
  isResponseStrategy,
  PMO_RISK_SETTINGS_DEFAULTS,
  trendDelta,
  trendDirection,
  validatePmoRiskSettings,
} from "../src/pmo-risk/pmo-risk.rules";

describe("response vocabulary", () => {
  it("accepts the five strategies and the four statuses", () => {
    for (const s of ["avoid", "mitigate", "transfer", "accept", "escalate"]) {
      expect(isResponseStrategy(s)).toBe(true);
    }
    expect(isResponseStrategy("ignore")).toBe(false);
    expect(isResponseStrategy(null)).toBe(false);
    for (const s of ["planned", "in_progress", "done", "cancelled"]) {
      expect(isResponseStatus(s)).toBe(true);
    }
    expect(isResponseStatus("waiting")).toBe(false);
  });

  it("overdue only for an open response with a past due date", () => {
    expect(isOverdueResponse("planned", "2026-12-01", "2026-12-11")).toBe(true);
    expect(isOverdueResponse("in_progress", "2026-12-10", "2026-12-11")).toBe(true);
    expect(isOverdueResponse("planned", "2026-12-11", "2026-12-11")).toBe(false);
    expect(isOverdueResponse("planned", "2026-12-12", "2026-12-11")).toBe(false);
    expect(isOverdueResponse("done", "2026-12-01", "2026-12-11")).toBe(false);
    expect(isOverdueResponse("cancelled", "2026-12-01", "2026-12-11")).toBe(false);
    expect(isOverdueResponse("planned", null, "2026-12-11")).toBe(false);
    expect(isOverdueResponse("planned", undefined, "2026-12-11")).toBe(false);
  });
});

describe("trend direction", () => {
  it("up, down, flat", () => {
    expect(trendDirection(10, 15)).toBe("up");
    expect(trendDirection(15, 10)).toBe("down");
    expect(trendDirection(10, 10)).toBe("flat");
    expect(trendDelta(10, 15)).toBe(5);
    expect(trendDelta(15, 10)).toBe(-5);
  });
});

describe("settings validation", () => {
  it("accepts a valid patch", () => {
    expect(validatePmoRiskSettings({ trend_weeks: 8 })).toEqual([]);
    expect(validatePmoRiskSettings({ include_closed: true })).toEqual([]);
    expect(validatePmoRiskSettings({})).toEqual([]);
  });

  it("refuses unknown keys, out-of-range numbers and bad types", () => {
    expect(validatePmoRiskSettings({ pmo_type: "supportive" })).toEqual(["pmo_type"]);
    expect(validatePmoRiskSettings({ trend_weeks: 3 })).toEqual(["trend_weeks"]);
    expect(validatePmoRiskSettings({ trend_weeks: 53 })).toEqual(["trend_weeks"]);
    expect(validatePmoRiskSettings({ trend_weeks: 8.5 })).toEqual(["trend_weeks"]);
    expect(validatePmoRiskSettings({ snapshot_weekday: 7 })).toEqual(["snapshot_weekday"]);
    expect(validatePmoRiskSettings({ top_risks: 0 })).toEqual(["top_risks"]);
    expect(validatePmoRiskSettings({ include_closed: "yes" })).toEqual(["include_closed"]);
    expect(validatePmoRiskSettings(null)).toEqual(["__root__"]);
    expect(validatePmoRiskSettings([1])).toEqual(["__root__"]);
  });
});

describe("effective settings", () => {
  it("defaults when nothing is stored", () => {
    expect(effectivePmoRiskSettings(null)).toEqual(PMO_RISK_SETTINGS_DEFAULTS);
    expect(effectivePmoRiskSettings({})).toEqual(PMO_RISK_SETTINGS_DEFAULTS);
  });

  it("merges per key and falls back per key", () => {
    const out = effectivePmoRiskSettings({
      trend_weeks: 8,
      snapshot_weekday: 99,
      include_closed: true,
      pmo_type: "supportive",
    });
    expect(out.trend_weeks).toBe(8);
    expect(out.snapshot_weekday).toBe(1);
    expect(out.include_closed).toBe(true);
    expect(out.pmo_type).toBe("supportive"); // consumer pass-through, no enum copy
    expect(out.top_risks).toBe(10);
  });

  it("passes a stored type through without enumerating it (#3865 owns the enum)", () => {
    expect(effectivePmoRiskSettings({ pmo_type: "weird" }).pmo_type).toBe("weird");
    expect(effectivePmoRiskSettings({}).pmo_type).toBeNull();
  });
});

describe("clamps", () => {
  it("clamps weeks to 4-52 and top risks to 1-25", () => {
    expect(clampTrendWeeks(3)).toBe(4);
    expect(clampTrendWeeks(52)).toBe(52);
    expect(clampTrendWeeks(100)).toBe(52);
    expect(clampTrendWeeks(Number.NaN)).toBe(12);
    expect(clampTopRisks(0)).toBe(1);
    expect(clampTopRisks(30)).toBe(25);
    expect(clampTopRisks(Number.NaN)).toBe(10);
  });
});
