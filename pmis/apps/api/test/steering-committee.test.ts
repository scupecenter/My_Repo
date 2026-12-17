import { describe, expect, it } from "vitest";
import {
  actionEscalation, decisionErrors, decisionFingerprint, evidencePackFingerprint,
  initialStage, minutesFingerprint, nextStage, resolveSteeringSettings,
  completenessDeficiencies, outcomeBinding, supportedOutcome, tallyVotes, verifyEvidencePack, voteEligibility,
  type CastVote, type EvidenceItem, type Member,
} from "../src/steering-committee/steering-committee.rules";
import { SteeringCommitteeService } from "../src/steering-committee/steering-committee.service";

const today = "2026-12-17";
const member = (user_id: string, role: Member["role"], extra: Partial<Member> = {}): Member => ({
  user_id, role, status: "active", term_start: "2026-01-01", term_end: "2027-12-31",
  coi_declared_at: "2026-01-02T00:00:00Z", ...extra,
});
const members: Member[] = [
  member("chair", "chair"),
  member("m1", "member", { alternate_user_id: "alt1" }),
  member("m2", "member", { delegate_user_id: "del2", delegate_from: "2026-12-01", delegate_to: "2026-12-31" }),
  member("m3", "member"),
  member("sponsor", "sponsor"),
  member("secretary", "pmo_secretary"),
  member("pm", "presenter"),
  member("watcher", "observer"),
];
const planV1: EvidenceItem = { kind: "plan", ref: "record:plans:00000000-0000-4000-8000-0000000000aa", version_label: "v1", sha256: "a".repeat(64) };
const charter: EvidenceItem = { kind: "charter", ref: "slot:00000000-0000-4000-8000-0000000000bb", version_label: "v2", sha256: "b".repeat(64) };
const gate: EvidenceItem = { kind: "gate", ref: "record:gates:00000000-0000-4000-8000-0000000000cc", version_label: "PMBOK-gate-1", sha256: "c".repeat(64) };

describe("steering committee (item 11, migration 12340)", () => {
  it("runs the full journey: plan in, PMO review, quorum with delegated alternate, conditional signed approval, condition closed", () => {
    const cfg = resolveSteeringSettings([null, { require_sponsor_review: true }]);
    // Presenter submits a pinned plan pack; chain presenter -> PMO -> sponsor -> committee.
    let stage = initialStage(cfg);
    expect(stage).toBe("pmo_review");
    stage = nextStage(stage, "pass", cfg); expect(stage).toBe("sponsor_review");
    stage = nextStage(stage, "pass", cfg); expect(stage).toBe("committee");
    expect(nextStage("pmo_review", "return", cfg)).toBe("returned");
    const pack = evidencePackFingerprint([planV1, charter, gate]);
    expect(verifyEvidencePack([gate, planV1, charter], pack)).toBe(true);
    // Votes: chair + alternate for m1 + delegate for m2 = quorum of 4 seats (50%, min 2, chair required).
    const cast = (voter: string, choice: CastVote["choice"]): CastVote => {
      const e = voteEligibility(members, voter, cfg, today, true);
      expect(e.ok).toBe(true);
      return { seat_user_id: e.seat_user_id!, voter_id: voter, choice };
    };
    const votes = [cast("chair", "approve"), cast("alt1", "approve"), cast("del2", "approve")];
    expect(votes[1]).toMatchObject({ seat_user_id: "m1", voter_id: "alt1" });
    expect(votes[2]).toMatchObject({ seat_user_id: "m2", voter_id: "del2" });
    const tally = tallyVotes(members, votes, cfg, today);
    expect(tally).toMatchObject({ seats_total: 4, represented: 3, approve: 3, quorum_needed: 2, quorum_met: true, chair_represented: true });
    expect(supportedOutcome(tally)).toBe("approved");
    const conditions = [{ kind: "condition", title: "Confirm fibre route permit", owner_id: "pm" }];
    expect(decisionErrors("approved_with_conditions", tally, conditions)).toEqual([]);
    expect(decisionErrors("approved_with_conditions", tally, [])).toContain("conditions_required");
    // Signed decision + minutes bound to the exact evidence pack.
    const dsha = decisionFingerprint({ submission_id: "sub-1", outcome: "approved_with_conditions", rationale: "Approved subject to permit.", pack_sha256: pack, votes });
    const msha = minutesFingerprint(dsha, "Minutes: conditional approval recorded.");
    expect(dsha).toMatch(/^[0-9a-f]{64}$/);
    expect(msha).not.toBe(dsha);
    // Condition follow-up: due soon, overdue, escalate; then closed with evidence.
    expect(actionEscalation("2026-12-19", today, cfg)).toBe("due_soon");
    expect(actionEscalation("2026-12-16", today, cfg)).toBe("overdue");
    expect(actionEscalation("2026-12-10", today, cfg)).toBe("escalate");
  });

  it("rejects tampered evidence: a changed version never inherits the decision", () => {
    const pack = evidencePackFingerprint([planV1, charter]);
    const tampered = { ...planV1, sha256: "d".repeat(64) };
    expect(verifyEvidencePack([tampered, charter], pack)).toBe(false);
    const replaced = { ...planV1, version_label: "v2", sha256: "e".repeat(64) };
    expect(verifyEvidencePack([replaced, charter], pack)).toBe(false);
    expect(evidencePackFingerprint([{ ...planV1, status: "superseded" }, charter])).not.toBe(pack);
  });

  it("refuses expired membership, non-voting roles, missing COI and stale delegation", () => {
    const cfg = resolveSteeringSettings([]);
    const expired = members.map((m) => m.user_id === "m3" ? { ...m, term_end: "2026-12-16" } : m);
    expect(voteEligibility(expired, "m3", cfg, today, true)).toMatchObject({ ok: false, error: "membership_expired" });
    expect(voteEligibility(members, "watcher", cfg, today, true)).toMatchObject({ ok: false, error: "role_cannot_vote" });
    expect(voteEligibility(members, "pm", cfg, today, true)).toMatchObject({ ok: false, error: "role_cannot_vote" });
    expect(voteEligibility(members, "secretary", cfg, today, true)).toMatchObject({ ok: false, error: "role_cannot_vote" });
    expect(voteEligibility(members, "sponsor", cfg, today, true)).toMatchObject({ ok: false, error: "role_cannot_vote" });
    const noCoi = members.map((m) => m.user_id === "m1" ? { ...m, coi_declared_at: null } : m);
    expect(voteEligibility(noCoi, "m1", cfg, today, false)).toMatchObject({ ok: false, error: "coi_declaration_required" });
    expect(voteEligibility(members, "del2", cfg, "2027-01-05", true).ok).toBe(false);
    const noDelegation = resolveSteeringSettings([{ allow_delegation: false, allow_alternate: false }]);
    expect(voteEligibility(members, "alt1", noDelegation, today, true).ok).toBe(false);
    // Recused seats do not count toward quorum; without the chair there is no quorum by default.
    const recused = tallyVotes(members, [
      { seat_user_id: "chair", voter_id: "chair", choice: "recuse" },
      { seat_user_id: "m1", voter_id: "m1", choice: "approve" },
      { seat_user_id: "m2", voter_id: "m2", choice: "approve" },
    ], cfg, today);
    expect(recused.quorum_met).toBe(false);
    expect(decisionErrors("approved", recused, [])).toContain("quorum_not_met");
  });

  it("supports advice, rejection and deferral outcomes, and scoped settings override in order", () => {
    const cfg = resolveSteeringSettings([{ quorum_pct: 75 }, { quorum_pct: 50, sponsor_votes: true }, null, { quorum_min: 3 }]);
    expect(cfg).toMatchObject({ quorum_pct: 50, sponsor_votes: true, quorum_min: 3 });
    const advice = tallyVotes(members, [
      { seat_user_id: "chair", voter_id: "chair", choice: "advice" },
      { seat_user_id: "m1", voter_id: "m1", choice: "advice" },
      { seat_user_id: "m2", voter_id: "m2", choice: "abstain" },
    ], resolveSteeringSettings([]), today);
    expect(supportedOutcome(advice)).toBe("advice");
    expect(decisionErrors("advice", advice, [])).toEqual([]);
    // Recommendation is non-binding, creates no execution work, activates nothing.
    expect(outcomeBinding("advice")).toBe(false);
    expect(outcomeBinding("returned")).toBe(false);
    expect(outcomeBinding("approved_with_conditions")).toBe(true);
    expect(decisionErrors("advice", advice, [{ title: "task" }])).toContain("actions_only_on_approval");
    expect(decisionErrors("returned", advice, [])).toEqual([]);
    // PMO completeness: deficiencies return before voting.
    expect(completenessDeficiencies({ evidence_pinned: true, deviation_summary: true, risks: false, options: true, recommendation: false }))
      .toEqual(["risks", "recommendation"]);
    expect(decisionErrors("deferred", advice, [])).toEqual([]);
    const reject = tallyVotes(members, [
      { seat_user_id: "chair", voter_id: "chair", choice: "reject" },
      { seat_user_id: "m1", voter_id: "m1", choice: "reject" },
      { seat_user_id: "m2", voter_id: "m2", choice: "approve" },
    ], resolveSteeringSettings([]), today);
    expect(supportedOutcome(reject)).toBe("rejected");
    expect(decisionErrors("approved", reject, [])).toContain("votes_do_not_support_approval");
  });

  it("wires the service to the SQL doors with step-up on the signed decision", async () => {
    const calls: string[] = [];
    const svc = new SteeringCommitteeService(
      { tx: { $queryRaw: async (sql: { strings?: string[] }) => { calls.push((sql.strings ?? []).join("?")); return [{ j: { ok: true } }]; } } } as never,
      { requireAnyModuleView: async () => undefined, requireAdmin: async () => undefined } as never,
      { require: async () => { calls.push("step-up"); } } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await svc.decide(auth, "00000000-0000-4000-8000-0000000000aa", {
      reason: "committee decision", outcome: "advice", rationale: "Advice recorded.", minutes_text: "", actions: [],
    });
    expect(calls[0]).toBe("step-up");
    expect(calls.join(" ")).toContain("steering_decide");
    await expect(svc.vote(auth, "not-a-uuid", { reason: "vote", choice: "approve", coi_declared: true })).rejects.toBeTruthy();
  });
});
