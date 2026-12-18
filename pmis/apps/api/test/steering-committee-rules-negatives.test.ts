import { describe, expect, it } from "vitest";
import {
  actionEscalation, completenessDeficiencies, decisionErrors, delegationCalc, loosenedKeys,
  nextStage, resolveSteeringSettings, supportedOutcome, tallyVotes, verifyEventChain,
  type Member,
} from "../src/steering-committee/steering-committee.rules";

/**
 * Steering rules, negative paths (item 11): silence never approves, a binding
 * outcome without quorum or supporting votes is refused, loosening a tighter
 * parent setting is named, and completeness gaps are listed, never hidden.
 * Split from steering-committee.test.ts so the pure rules carry their own file.
 */
const today = "2026-12-17";
const member = (user_id: string, role: Member["role"]): Member => ({
  user_id, role, status: "active", term_start: "2026-01-01", term_end: "2027-12-31",
  coi_declared_at: "2026-01-02T00:00:00Z",
});
const members = [member("chair", "chair"), member("m1", "member"), member("m2", "member"), member("m3", "member")];
const cfg = resolveSteeringSettings([null]);

describe("steering rules negatives (item 11)", () => {
  it("no votes: no quorum, no supported outcome, binding approval refused", () => {
    const t = tallyVotes(members, [], cfg, today);
    expect(t.quorum_met).toBe(false);
    expect(t.no_response).toBe(t.seats_total);
    expect(supportedOutcome(t, cfg)).toBeNull();
    expect(decisionErrors("approved", t, [], cfg)).toContain("quorum_not_met");
    expect(decisionErrors("approved", t, [], cfg)).toContain("votes_do_not_support_approval");
    expect(decisionErrors("rejected", t, [], cfg)).toContain("votes_do_not_support_rejection");
  });

  it("conditions only on approval, and conditional approval needs conditions", () => {
    const votes = [
      { seat_user_id: "chair", voter_id: "chair", choice: "approve" as const },
      { seat_user_id: "m1", voter_id: "m1", choice: "approve" as const },
      { seat_user_id: "m2", voter_id: "m2", choice: "approve" as const },
    ];
    const t = tallyVotes(members, votes, cfg, today);
    expect(t.quorum_met).toBe(true);
    expect(decisionErrors("approved_with_conditions", t, [], cfg)).toContain("conditions_required");
    expect(decisionErrors("approved_with_conditions", t, [{ title: "fix" }], cfg)).toEqual([]);
    expect(decisionErrors("deferred", t, [{ title: "fix" }], cfg)).toContain("actions_only_on_approval");
    expect(decisionErrors("advice", tallyVotes(members, [], cfg, today), [], cfg))
      .toContain("advice_needs_advice_votes");
  });

  it("recusal does not count toward quorum and the chair must be represented", () => {
    const votes = [
      { seat_user_id: "chair", voter_id: "chair", choice: "recuse" as const },
      { seat_user_id: "m1", voter_id: "m1", choice: "approve" as const },
      { seat_user_id: "m2", voter_id: "m2", choice: "approve" as const },
      { seat_user_id: "m3", voter_id: "m3", choice: "approve" as const },
    ];
    const t = tallyVotes(members, votes, cfg, today);
    expect(t.recused).toBe(1);
    expect(t.chair_represented).toBe(false);
    expect(t.quorum_met).toBe(false);
  });

  it("loosening a tighter parent is named key by key; tightening is free", () => {
    const parent = resolveSteeringSettings([{ quorum_pct: 75, sign_decision: true, allow_delegation: false }]);
    expect(loosenedKeys(parent, { quorum_pct: 50 })).toContain("quorum_pct");
    expect(loosenedKeys(parent, { sign_decision: false })).toContain("sign_decision");
    expect(loosenedKeys(parent, { allow_delegation: true })).toContain("allow_delegation");
    expect(loosenedKeys(parent, { quorum_pct: 90 })).toEqual([]);
    expect(loosenedKeys(parent, {})).toEqual([]);
  });

  it("delegation: central limit only tightens, kind can always route to committee", () => {
    const withLimit = resolveSteeringSettings([{
      delegation: { pmo_max_amount: 1000, pmo_max_schedule_days: 14, currency: null,
        kinds_always_committee: ["gate_pmbok"], tolerance_pct: 0 },
    }]);
    expect(delegationCalc(withLimit, { kind: "plan", amount: 900 }).exceeds_pmo_delegation).toBe(false);
    expect(delegationCalc(withLimit, { kind: "plan", amount: 900, central_limit: 500 }).reasons)
      .toContain("amount_over_pmo_limit");
    expect(delegationCalc(withLimit, { kind: "gate_pmbok", amount: 1 }).reasons)
      .toContain("kind_always_committee");
  });

  it("completeness, stage return, escalation boundaries and empty chain", () => {
    expect(completenessDeficiencies({
      evidence_pinned: true, deviation_summary: false, risks: false, options: true, recommendation: true,
    })).toEqual(["deviation_summary", "risks"]);
    expect(nextStage("committee", "advice", cfg)).toBe("returned");
    expect(nextStage("committee", "return", cfg)).toBe("returned");
    expect(actionEscalation("2026-12-20", today, cfg)).toBe("due_soon");
    expect(actionEscalation("2026-12-16", today, cfg)).toBe("overdue");
    expect(actionEscalation("2026-12-01", today, cfg)).toBe("escalate");
    expect(verifyEventChain([])).toBe(true);
  });
});
