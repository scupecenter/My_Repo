import { describe, expect, it } from "vitest";
import {
  VALUE_CONTROL_SETTINGS,
  benefitsLeakage,
  costOfDelay,
  earlyWarning,
  healthIndex,
  infraReadinessGate,
  reprioritizationProposals,
  roiPct,
  towerExceptionState,
  towerOwnerGaps,
  valueScore,
} from "../src/pmo-features/pmo-value-control.rules";

describe("value and control rules (11615)", () => {
  it("is off by default with bilingual labels", () => {
    expect(VALUE_CONTROL_SETTINGS.enabled).toBe(false);
    expect(VALUE_CONTROL_SETTINGS.labels.ar).toBeTruthy();
  });
  it("computes ROI, cost of delay, leakage and value score", () => {
    expect(roiPct(1500, 1000)).toBe(50);
    expect(roiPct(100, 0)).toBeNull();
    expect(costOfDelay({ weeklyBenefit: 100, delayWeeks: 3, fixedPenalty: 50 })).toBe(350);
    expect(benefitsLeakage(1000, 750)).toEqual({ amount: 250, pct: 25 });
    expect(valueScore({ roiPct: 50, weeklyCostOfDelay: 100, weeklyBenefit: 100 })).toBe(75);
  });
  it("warns early with named signals and explains the health index", () => {
    const w = earlyWarning({ spi: 0.8, forecastSlipDays: 20, costOverrunPct: 0, dqScore: 95, openCriticalRisks: 0 });
    expect(w).toEqual({ level: "warning", signals: ["spi_below_floor", "forecast_slip"] });
    expect(earlyWarning({ spi: 1, forecastSlipDays: 0, costOverrunPct: 0, dqScore: 100, openCriticalRisks: 0 }).level).toBe("none");
    const h = healthIndex([
      { key: "schedule", score: 80, weight: 30 },
      { key: "cost", score: 60, weight: 25 },
      { key: "scope", score: null, weight: 20 },
      { key: "risk", score: 90, weight: 15 },
      { key: "quality", score: 100, weight: 10 },
    ]);
    expect(h.score).toBe(79.38);
    expect(h.band).toBe("amber");
    expect(h.missing).toEqual(["scope"]);
    expect(h.contributions.find((c) => c.key === "schedule")?.contribution).toBe(30);
    expect(healthIndex([{ key: "cost", score: null, weight: 25 }]).band).toBe("unknown");
  });
  it("runs the control-tower ack SLA and escalation clock", () => {
    const e = { id: "x1", owner_id: "u1", raised_at: "2026-12-10T00:00:00Z", acknowledged_at: null, resolved_at: null, escalation_level: 0 };
    const s = towerExceptionState(e, "2026-12-14T00:00:00Z");
    expect(s.ack_overdue).toBe(true);
    expect(s.escalation_due).toBe(true);
    expect(s.next_escalation_level).toBe(1);
    expect(towerOwnerGaps([{ ...e, owner_id: null }])).toEqual(["x1"]);
    expect(towerExceptionState({ ...e, resolved_at: "2026-12-11T00:00:00Z" }, "2026-12-14T00:00:00Z").status).toBe("resolved");
  });
  it("gates On-Air on infra readiness, waiver named and reported", () => {
    expect(infraReadinessGate({ grid_power_ready: true, optical_fiber_ready: true, hoto_complete: null, waiver: null }).allowed).toBe(true);
    const blocked = infraReadinessGate({ grid_power_ready: false, optical_fiber_ready: null, hoto_complete: null, waiver: null });
    expect(blocked).toEqual({ allowed: false, missing: ["grid_power", "optical_fiber"], waived: false });
    const waived = infraReadinessGate({ grid_power_ready: false, optical_fiber_ready: true, hoto_complete: null, waiver: { approved_by: "u1", reason: "temporary supply approved" } });
    expect(waived).toEqual({ allowed: true, missing: ["grid_power"], waived: true });
  });
  it("proposes reprioritization only past the delta, always human-approved", () => {
    const proposals = reprioritizationProposals([
      { id: "a", current_rank: 1, value_score: 40, previous_value_score: 60 },
      { id: "b", current_rank: 2, value_score: 80, previous_value_score: 50 },
      { id: "c", current_rank: 3, value_score: 41, previous_value_score: 40 },
    ]);
    expect(proposals).toContainEqual({ id: "b", from_rank: 2, to_rank: 1, score_delta: 30, requires_human_approval: true });
    expect(proposals.find((p) => p.id === "c")).toBeUndefined();
  });
});
