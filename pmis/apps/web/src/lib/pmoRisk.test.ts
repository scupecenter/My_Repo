// PMO-05 (0.15.9905): unit tests for the portfolio risk helpers (no API).

import { describe, expect, it } from "vitest";
import {
  bandOf,
  plcGateAssessmentBody,
  plcRiskContextLabel,
  sortPlcRiskSurfaceRows,
  sortSitesByExposure,
  trendChange,
  type PlcRiskSurfaceRow,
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

describe("PLC risk surface rows", () => {
  const row = (over: Partial<PlcRiskSurfaceRow>): PlcRiskSurfaceRow => ({
    risk_id: "risk-1",
    title: "Tower steel slips",
    project_id: "project-1",
    plc_version_id: "plc-version-3",
    stage_id: "stage-build",
    wbs_package_id: "wbs-towers",
    score: 20,
    band: "critical",
    status: "open",
    owner_id: "owner-1",
    origin_issue_id: null,
    evidence_ref: null,
    evidence_masked: true,
    residual_band: null,
    residual_visible: true,
    context_visible: true,
    blocking: false,
    excepted: false,
    overdue_response: false,
    ...over,
  });

  it("blocking, then overdue, then excepted rows read first", () => {
    const rows = sortPlcRiskSurfaceRows([
      row({ risk_id: "low", score: 2, band: "low" }),
      row({ risk_id: "excepted", excepted: true }),
      row({ risk_id: "overdue", overdue_response: true, score: 4, band: "low" }),
      row({ risk_id: "blocking", blocking: true }),
    ]);
    expect(rows.map((r) => r.risk_id)).toEqual(["blocking", "overdue", "excepted", "low"]);
  });

  it("the context label carries project, version, stage and package", () => {
    expect(plcRiskContextLabel(row({}))).toBe(
      "project-1 / plc-version-3 / stage-build / wbs-towers",
    );
    expect(plcRiskContextLabel(row({ wbs_package_id: null }))).toBe(
      "project-1 / plc-version-3 / stage-build",
    );
  });
});

describe("plcGateAssessmentBody", () => {
  it("carries only stored link and exception fields, no invented surface flags", () => {
    const body = plcGateAssessmentBody(
      [{
        risk_id: "r1", title: "Tower delay", project_id: "p1", plc_version_id: "v3",
        stage_id: "build", wbs_package_id: null, probability: 4, impact: 5, score: 20,
        band: "critical", status: "open", owner_id: "u1", row_version: 2, content_version: 3,
        realised_issue_id: null, register_entity_id: null, register_record_id: null,
        register_bound: false, register_visible: false, residual_band: null,
        residual_visible: true, context_visible: true,
      }],
      [{ id: "e1", risk_id: "r1", reason: "approved", scope: "gate", owner_id: "u2", expires_at: "2027-02-01", category: "schedule" }],
      "2027-01-02",
    );
    expect(body.risks[0]).toMatchObject({ probability: 4, impact: 5, status: "open" });
    expect(body.risks[0]).not.toHaveProperty("blocking");
    expect(body.risks[0]).not.toHaveProperty("responses");
    expect(body.exceptions[0]).not.toHaveProperty("id");
    expect(body.today).toBe("2027-01-02");
  });
});
