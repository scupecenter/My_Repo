import { describe, expect, it } from "vitest";
import {
  actionEscalation, completenessDeficiencies, conditionTaskKeys, decisionErrors, decisionReference, delegationCalc, loosenedKeys, parseDecisionReference,
  nextStage, resolveSteeringSettings, supportedOutcome, tallyVotes, verifyEventChain,
  voteEligibility, votingBlockedError, type Member,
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

  it("veto: chair veto blocks approval and conditional approval, supports rejection", () => {
    const votes = [
      { seat_user_id: "chair", voter_id: "chair", choice: "veto" as const },
      { seat_user_id: "m1", voter_id: "m1", choice: "approve" as const },
      { seat_user_id: "m2", voter_id: "m2", choice: "approve" as const },
      { seat_user_id: "m3", voter_id: "m3", choice: "approve" as const },
    ];
    const t = tallyVotes(members, votes, cfg, today);
    expect(t).toMatchObject({ veto: 1, veto_active: true, veto_overridden: false, quorum_met: true });
    expect(supportedOutcome(t, cfg)).toBe("rejected");
    expect(decisionErrors("approved", t, [], cfg)).toContain("veto_blocks_approval");
    expect(decisionErrors("approved_with_conditions", t, [{ title: "fix" }], cfg)).toContain("veto_blocks_approval");
    expect(decisionErrors("rejected", t, [], cfg)).toEqual([]);
    // Eligibility: chair personally with a note; member role and note-less veto refused.
    expect(voteEligibility(members, "chair", cfg, today, true, { choice: "veto", note: "risk" }).ok).toBe(true);
    expect(voteEligibility(members, "chair", cfg, today, true, { choice: "veto", note: "" }))
      .toMatchObject({ ok: false, error: "veto_note_required" });
    expect(voteEligibility(members, "m1", cfg, today, true, { choice: "veto", note: "risk" }))
      .toMatchObject({ ok: false, error: "veto_role_not_allowed" });
    const disabled = resolveSteeringSettings([{ veto_enabled: false }]);
    expect(voteEligibility(members, "chair", disabled, today, true, { choice: "veto", note: "risk" }))
      .toMatchObject({ ok: false, error: "veto_disabled" });
    // Delegate cannot veto unless settings allow it.
    const delegated = members.map((m) => m.user_id === "chair"
      ? { ...m, delegate_user_id: "del-chair", delegate_from: "2026-12-01", delegate_to: "2026-12-31" } : m);
    expect(voteEligibility(delegated, "del-chair", cfg, today, true, { choice: "veto", note: "risk" }))
      .toMatchObject({ ok: false, error: "veto_not_delegable" });
    const delegable = resolveSteeringSettings([{ veto_delegable: true }]);
    expect(voteEligibility(delegated, "del-chair", delegable, today, true, { choice: "veto", note: "risk" }).ok).toBe(true);
    // Override only at the configured weighted approval share; loosening is named.
    const override = resolveSteeringSettings([{ veto_override_pct: 75 }]);
    const t2 = tallyVotes(members, votes, override, today);
    expect(t2).toMatchObject({ veto_active: false, veto_overridden: true });
    expect(supportedOutcome(t2, override)).toBe("approved");
    expect(loosenedKeys(cfg, { veto_enabled: false })).toContain("veto_enabled");
    expect(loosenedKeys(cfg, { veto_override_pct: 75 })).toContain("veto_override_pct");
    expect(loosenedKeys(cfg, { veto_roles: [] })).toContain("veto_roles");
    expect(loosenedKeys(cfg, { veto_roles: ["chair", "sponsor"] })).toEqual([]);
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

  it("completeness keys: a switched-off field is not a deficiency, loosening is named", () => {
    const file = { evidence_pinned: false, deviation_summary: false, risks: false, options: true, recommendation: true };
    expect(completenessDeficiencies(file)).toEqual(["evidence_pinned", "deviation_summary", "risks"]);
    const relaxed = resolveSteeringSettings([{ completeness: { ...cfg.completeness, risks: false } }]);
    expect(relaxed.completeness.risks).toBe(false);
    expect(relaxed.completeness.evidence_pinned).toBe(true);
    expect(completenessDeficiencies(file, relaxed.completeness)).toEqual(["evidence_pinned", "deviation_summary"]);
    expect(loosenedKeys(cfg, { completeness: { ...cfg.completeness, risks: false } }))
      .toContain("completeness.risks");
    expect(loosenedKeys(relaxed, { completeness: { ...relaxed.completeness, risks: true } })).toEqual([]);
    const noTriage = resolveSteeringSettings([{ automation: { ...cfg.automation, auto_triage: false } }]);
    expect(noTriage.automation.auto_triage).toBe(false);
    expect(noTriage.automation.auto_escalate).toBe(true);
  });

  it("disabling the committee mid-round blocks voting and deciding", () => {
    expect(votingBlockedError(cfg, true)).toBeNull();
    expect(votingBlockedError(cfg, false)).toBe("committee_disabled");
    expect(votingBlockedError(resolveSteeringSettings([{ enabled: false }]), true))
      .toBe("committee_disabled");
  });

  it("one decision reference, derived once; conditions map to exactly one task key each", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(decisionReference(id)).toBe(`SC-${id}`);
    expect(parseDecisionReference(`SC-${id}`)).toBe(id);
    expect(parseDecisionReference("SC-typed-by-hand")).toBeNull();
    expect(parseDecisionReference(id)).toBeNull(); // bare id is not the reference
    expect(() => decisionReference("not-a-uuid")).toThrow();
    const keys = conditionTaskKeys(id, 3);
    expect(new Set(keys).size).toBe(3);
    expect(conditionTaskKeys(id, 3)).toEqual(keys); // repeated event: same keys, no second task
    expect(conditionTaskKeys(id, 0)).toEqual([]);
  });
});
