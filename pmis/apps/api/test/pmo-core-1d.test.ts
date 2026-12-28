import { describe, expect, it } from "vitest";
import {
  authorityMatrixErrors, mergeAuthorityMatrix, resolveAuthority,
} from "../src/pmo-governance/authority-matrix.rules";
import { portfolioHealth } from "../src/pmo-predictive/pmo-predictive.rules";

/** 1D path B unit rules: authority role sources (PMO-13) and SPI/CPI
 * health components (PMO-09). */
describe("authority matrix role sources", () => {
  it("normalises bare roles and pmo_manager", () => {
    const m = mergeAuthorityMatrix({ enabled: true, rows: [{
      kind: "change", approver_roles: ["pmo_manager"], recommender_roles: ["pmo_secretary"],
      notify_roles: ["sponsor"], max_amount: 50000, currency: "LYD",
      max_schedule_days: 14, tolerance_pct: 0, always_committee: false }] });
    const change = m.rows.find((r) => r.kind === "change")!;
    expect(change.approver_roles).toEqual(["system:PMO_MANAGER"]);
    expect(change.recommender_roles).toEqual(["committee:pmo_secretary"]);
    expect(authorityMatrixErrors(m)).toEqual([]);
  });
  it("refuses an unknown role with its row", () => {
    const m = mergeAuthorityMatrix({ enabled: true, rows: [{
      kind: "change", approver_roles: ["system:NOPE"], recommender_roles: [],
      notify_roles: [], max_amount: null, currency: null,
      max_schedule_days: null, tolerance_pct: 0, always_committee: false }] });
    expect(authorityMatrixErrors(m)).toContain("unknown_role:change:system:NOPE");
  });
  it("40,000 routes to pmo and 60,000 to committee at a 50,000 LYD limit", () => {
    const m = mergeAuthorityMatrix({ enabled: true, rows: [{
      kind: "change", approver_roles: ["system:PMO_MANAGER"], recommender_roles: [],
      notify_roles: [], max_amount: 50000, currency: "LYD",
      max_schedule_days: 14, tolerance_pct: 0, always_committee: false }] });
    expect(resolveAuthority(m, { kind: "change", amount: 40000, currency: "LYD" }).route).toBe("pmo");
    expect(resolveAuthority(m, { kind: "change", amount: 60000, currency: "LYD" }).route)
      .toBe("steering_committee");
  });
});

describe("portfolio health SPI/CPI", () => {
  const base = { critical_risks: 0, total_risks: 10, overdue_responses: 0, open_responses: 10,
    open_exceptions: 0, sla_breaches: 0, freshness_days: 0 };
  it("SPI 0.8 from EV/PV is a scored component with coverage", () => {
    const h = portfolioHealth({ ...base, spi: 0.8, spi_coverage_pct: 50 },
      { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 });
    const spi = h.components.find((c) => c.key === "spi")!;
    expect(spi.score).toBe(80);
    expect(spi.basis).toContain("coverage 50%");
  });
  it("null SPI stays excluded with the reason", () => {
    const h = portfolioHealth({ ...base, spi: null, spi_unavailable_reason: "no PV" },
      { spi: 30, risk_exposure: 25, overdue_responses: 20, exceptions: 15, freshness: 10 });
    expect(h.excluded_components).toContain("spi");
  });
});
