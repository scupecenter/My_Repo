import { describe, expect, it } from "vitest";
import {
  REPRIORITIZATION_SETTINGS,
  decideReprioritization,
  proposeReprioritization,
  reprioritizationDelta,
  type ReprioritizationItem,
} from "../src/pmo-allocation/reprioritization.rules";

const ON = { ...REPRIORITIZATION_SETTINGS, enabled: true };
const item = (id: string, rank: number, score: number, f = 0, r = 0, s = 0): ReprioritizationItem => ({
  id, current_rank: rank, current_score: score, funding_delta_pct: f, risk_delta: r, strategy_delta: s,
});

describe("dynamic reprioritization (P1 point 23)", () => {
  it("is off by default and proposes nothing while disabled", () => {
    expect(REPRIORITIZATION_SETTINGS.enabled).toBe(false);
    expect(proposeReprioritization([item("a", 2, 50, 100, -100, 100)], REPRIORITIZATION_SETTINGS)).toEqual([]);
  });

  it("funding growth, risk drop and strategy alignment raise priority with drivers named", () => {
    const { delta, drivers } = reprioritizationDelta(item("a", 3, 50, 50, -40, 40), ON);
    expect(delta).toBeGreaterThan(0);
    expect(drivers).toContain("funding");
    expect(drivers).toContain("risk");
    expect(drivers).toContain("strategy");
    const proposals = proposeReprioritization(
      [item("top", 1, 80), item("mid", 2, 70), item("riser", 3, 60, 100, -100, 100)],
      ON,
    );
    const riser = proposals.find((p) => p.id === "riser");
    expect(riser).toMatchObject({ from_rank: 3, requires_approval: true, applied: false });
    expect(riser!.to_rank).toBeLessThan(3);
  });

  it("a funding cut with growing risk lowers priority, capped at max_rank_move", () => {
    const items = [item("faller", 1, 90, -100, 100, -100), item("b", 2, 80), item("c", 3, 70), item("d", 4, 60), item("e", 5, 50)];
    const faller = proposeReprioritization(items, ON).find((p) => p.id === "faller");
    expect(faller).toBeDefined();
    expect(faller!.score_delta).toBeLessThan(0);
    expect(faller!.to_rank).toBe(1 + ON.max_rank_move);
  });

  it("small signal changes below the threshold propose no move", () => {
    expect(proposeReprioritization([item("a", 1, 50, 2, 0, 0), item("b", 2, 49)], ON)).toEqual([]);
  });

  it("approval gate: distinct approver, reason, known ids only, nothing applied", () => {
    const proposals = proposeReprioritization([item("top", 1, 80), item("riser", 2, 60, 100, -100, 100)], ON);
    expect(() => decideReprioritization(proposals, { proposer_id: "u1", approver_id: "u1", reason: "ok go", approved_ids: ["riser"] }))
      .toThrow("reprioritization_requires_distinct_approver");
    expect(() => decideReprioritization(proposals, { proposer_id: "u1", approver_id: "u2", reason: "x", approved_ids: ["riser"] }))
      .toThrow("reprioritization_reason_required");
    expect(() => decideReprioritization(proposals, { proposer_id: "u1", approver_id: "u2", reason: "funding confirmed", approved_ids: ["ghost"] }))
      .toThrow("reprioritization_unknown_item");
    const decision = decideReprioritization(proposals, { proposer_id: "u1", approver_id: "u2", reason: "funding confirmed", approved_ids: ["riser"] });
    expect(decision).toMatchObject({ status: "approved_pending_apply", approved_ids: ["riser"], applied: false, next_step: "existing_commit_doors" });
  });
});
