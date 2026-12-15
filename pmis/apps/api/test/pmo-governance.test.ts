import { describe, expect, it } from "vitest";
import { appraise, businessCaseHealth, goalAlignmentScore, irrPct, npv, paybackPeriods, readinessGate, reprioritize, roiPct, workforceGaps } from "../src/pmo-governance/pmo-governance.rules";
import { PmoGovernanceService } from "../src/pmo-governance/pmo-governance.service";
import { delegationDecision, irr, npv as npvFeatures, paybackPeriods as paybackPeriodsFeatures, redNarrativeErrors, withinTolerance } from '../src/pmo-features/pmo-governance.rules';

describe("PMO governance wiring (11720)", () => {
  const flows = [{ period: 0, amount: -100 }, { period: 1, amount: 60 }, { period: 2, amount: 60 }];
  it("appraises ROI, NPV, IRR, payback and cost of delay from real cashflows", () => {
    expect(npv(flows, 10)).toBeCloseTo(4.13, 1);
    expect(irrPct(flows)).toBeGreaterThan(12);
    expect(roiPct(flows)).toBe(20);
    expect(paybackPeriods(flows)).toBeCloseTo(1.67, 1);
    const a = appraise(flows, 10, 10, 2);
    expect(a.cost_of_delay).toBeGreaterThan(20);
    expect(irrPct([{ period: 0, amount: 5 }])).toBeNull();
  });
  it("gates On-Air on power, fiber, materials and permits", () => {
    expect(readinessGate({ checks: { grid_power: true, optical_fiber: true, materials: true, permits: true } }).on_air_allowed).toBe(true);
    const g = readinessGate({ checks: { grid_power: true, materials: true } });
    expect(g.on_air_allowed).toBe(false); expect(g.missing).toEqual(["optical_fiber", "permits"]);
  });
  it("names workforce demand/supply, skill and succession gaps", () => {
    const [w] = workforceGaps([{ skill: "rf", period: "2027-01", demand_fte: 10, supply_fte: 6, contractor_fte: 2,
      skill_level: 2, required_level: 4, successors: 1, critical_roles: 3 }]);
    expect(w!.gap_fte).toBe(2); expect(w!.skill_gap).toBe(2); expect(w!.succession_gap).toBe(2); expect(w!.status).toBe("short");
  });
  it("scores goals alignment from investment, funding, benefits and project links", () => {
    expect(goalAlignmentScore({ investments: 1, funding_sources: 1, benefits: 1, projects: 1, key_result_progress_pct: 50 }).score).toBe(80);
    expect(goalAlignmentScore({ investments: 0, funding_sources: 0, benefits: 1, projects: 1 }).gaps).toEqual(["investment", "funding"]);
  });
  it("reprioritizes on funding/risk/strategy change as a human-approved proposal", () => {
    const r = reprioritize([
      { project_key: "a", current_rank: 1, value_score: 40, risk_score: 80, strategy_score: 40, funding_available: false },
      { project_key: "b", current_rank: 2, value_score: 90, risk_score: 10, strategy_score: 90, funding_available: true }], "funding");
    expect(r.require_human_approval).toBe(true);
    expect(r.proposals[0]).toMatchObject({ project_key: "b", to_rank: 1, status: "proposed" });
  });
  it("flags benefits leakage and an overdue post-implementation review", () => {
    const h = businessCaseHealth({ planned_benefit: 100, realized_benefit: 50, planned_cost: 80, actual_cost: 88,
      completed_on: "2026-01-01", today: "2026-12-01" });
    expect(h.benefits_leakage_pct).toBe(50); expect(h.leakage_warning).toBe(true); expect(h.pir_status).toBe("overdue");
  });
  it("keeps every section off by default behind the settings switch", async () => {
    const svc = new PmoGovernanceService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: false }, version: 0 } }] } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await expect(svc.listBusinessCases(auth)).rejects.toMatchObject({ status: 404 });
    await expect(svc.goalsAlignment(auth)).rejects.toMatchObject({ status: 404 });
  });
});

describe('PMO governance (9922)', () => {
  const flows = [{ period: 0, amount: -1000 }, { period: 1, amount: 400 }, { period: 2, amount: 400 }, { period: 3, amount: 400 }];
  it('computes NPV, IRR and payback', () => {
    expect(npvFeatures(flows, 0)).toBe(200);
    expect(npvFeatures(flows, 10)).toBeCloseTo(-5.26, 1);
    expect(irr(flows)).toBeGreaterThan(9);
    expect(irr(flows)).toBeLessThan(10);
    expect(irr([{ period: 0, amount: 100 }])).toBeNull();
    expect(paybackPeriodsFeatures(flows)).toBe(3);
  });
  it('decides delegation and tolerance by exception', () => {
    expect(delegationDecision(null, 10).allowed).toBe(false);
    expect(delegationDecision({ limit_amount: 500, requires_second_approval_above: 200 }, 300))
      .toEqual({ allowed: true, second_approval_required: true, reason: 'within_limit' });
    expect(withinTolerance(12, 10, null, null)).toBe(false);
    expect(withinTolerance(-8, 10, 5, 10)).toBe(true);
  });
  it('requires the red narrative, recovery plan and decision', () => {
    expect(redNarrativeErrors({ overall: 'green' }, '', '', '', 80)).toEqual([]);
    expect(redNarrativeErrors({ overall: 'red' }, 'short', '', '', 80))
      .toEqual(['narrative_too_short', 'recovery_plan_required', 'decision_needed_required']);
  });
});
