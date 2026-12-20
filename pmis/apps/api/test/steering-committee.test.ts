import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  actionEscalation, AUTOMATION_FLAGS, conditionEffectKind, decisionErrors, decisionFingerprint,
  delegationCalc, effectKey, eventHash, evidencePackFingerprint, initialStage, loosenedKeys,
  minutesFingerprint, nextStage, resolveSteeringSettings, resolveSteeringSettingsWithSources,
  completenessDeficiencies, outcomeBinding, responseActivates, selfApprovalError, sha256Text,
  supportedOutcome, tallyVotes, undecidedAction, verifyEventChain, verifyEvidencePack, voteEligibility,
  bridgeMeetingParticipants, connectBridgeErrors, decisionAlertPayload, minutesEvidenceEffect, voteWithoutMeeting,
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

describe("steering completion: delegation, settings, deadline, effects", () => {
  it("computes delegation: +30d over a 14d limit is 16 over; +14d stays with PMO", () => {
    const cfg = resolveSteeringSettings([]);
    const over = delegationCalc(cfg, { kind: "change", schedule_delta_days: 30 });
    expect(over).toMatchObject({ exceeds_pmo_delegation: true, schedule_over_days: 16 });
    expect(delegationCalc(cfg, { kind: "change", schedule_delta_days: 14 }).exceeds_pmo_delegation).toBe(false);
    expect(initialStage(cfg, false)).toBe("within_delegation");
    const central = delegationCalc(cfg, { kind: "change", amount: 500, central_limit: 100 });
    expect(central).toMatchObject({ exceeds_pmo_delegation: true, amount_over: 400, pmo_max_amount: 100 });
    const always = resolveSteeringSettings([{ delegation: { ...cfg.delegation, kinds_always_committee: ["risk"] } }]);
    expect(delegationCalc(always, { kind: "risk" }).exceeds_pmo_delegation).toBe(true);
    // Stage gates are higher approval by default: a gate submission with no
    // amount/schedule delta still reaches the committee, never within_delegation.
    for (const kind of ["gate_pmbok", "gate_prince2"]) {
      const gateCalc = delegationCalc(cfg, { kind });
      expect(gateCalc.exceeds_pmo_delegation).toBe(true);
      expect(gateCalc.reasons).toContain("kind_always_committee");
      expect(initialStage(cfg, gateCalc.exceeds_pmo_delegation)).not.toBe("within_delegation");
    }
    expect(delegationCalc(cfg, { kind: "plan" }).exceeds_pmo_delegation).toBe(false);
  });

  it("resolves settings global<party<portfolio<committee<project<kind<role with sources; expired exception ignored", () => {
    const { values, sources } = resolveSteeringSettingsWithSources([
      { layer: "role", config: { quorum_pct: 90 } },
      { layer: "party", config: { quorum_pct: 60, reminder_days_before: 5 } },
      { layer: "portfolio", config: { quorum_pct: 65 } },
      { layer: "committee", config: { quorum_pct: 70 } },
      { layer: "project", config: { quorum_pct: 75 } },
      { layer: "kind", config: { quorum_pct: 80 } },
      { layer: "project", config: { quorum_pct: 10 }, is_exception: true, expires_at: "2020-01-01T00:00:00Z" },
    ], "2026-12-17T00:00:00Z");
    expect(values.quorum_pct).toBe(90);
    expect(sources.quorum_pct?.layer).toBe("role");
    expect(values.reminder_days_before).toBe(5);
    expect(sources.reminder_days_before?.layer).toBe("party");
    const parent = resolveSteeringSettings([]);
    expect(loosenedKeys(parent, { quorum_pct: 25 })).toContain("quorum_pct");
    expect(loosenedKeys(parent, { quorum_pct: 75 })).toEqual([]);
    expect(loosenedKeys(parent, { prevent_self_approval: false })).toContain("prevent_self_approval");
    expect(loosenedKeys(parent, { voting_deadline_days: 30 })).toContain("voting_deadline_days");
  });

  it("refuses late votes, structural presenter votes and alternate over cap", () => {
    const cfg = resolveSteeringSettings([]);
    expect(voteEligibility(members, "m1", cfg, today, true,
      { deadline: "2026-12-17T10:00:00Z", now: "2026-12-17T11:00:00Z", choice: "approve" }))
      .toMatchObject({ ok: false, error: "voting_deadline_passed" });
    const withPresenterSeat = members.map((m) => m.user_id === "m1" ? { ...m } : m);
    expect(voteEligibility(withPresenterSeat, "m1", cfg, today, true,
      { presenter_id: "m1", choice: "approve" })).toMatchObject({ ok: false, error: "structural_conflict_presenter_cannot_vote" });
    expect(voteEligibility(withPresenterSeat, "m1", cfg, today, true,
      { presenter_id: "m1", choice: "recuse" }).ok).toBe(true);
    const capped = members.map((m) => m.user_id === "m1" ? { ...m, alternate_max_amount: 10 } : m);
    expect(voteEligibility(capped, "alt1", cfg, today, true, { amount: 100, kind: "change", choice: "approve" }))
      .toMatchObject({ ok: false, error: "alternate_over_value_cap" });
    const revoked = members.map((m) => m.user_id === "m2" ? { ...m, delegation_revoked_at: "2026-12-16T00:00:00Z" } : m);
    expect(voteEligibility(revoked, "del2", cfg, today, true).ok).toBe(false);
  });

  it("weighted chair vote and tie-break resolve a tie once; without them it stays undecided", () => {
    const votes: CastVote[] = [
      { seat_user_id: "chair", voter_id: "chair", choice: "approve" },
      { seat_user_id: "m1", voter_id: "m1", choice: "reject" },
      { seat_user_id: "m2", voter_id: "m2", choice: "abstain" },
    ];
    const plain = resolveSteeringSettings([]);
    expect(supportedOutcome(tallyVotes(members, votes, plain, today), plain)).toBeNull();
    const weighted = resolveSteeringSettings([{ chair_weight: 2 }]);
    const t = tallyVotes(members, votes, weighted, today);
    expect(t).toMatchObject({ weighted_approve: 2, weighted_reject: 1, no_response: 1 });
    expect(supportedOutcome(t, weighted)).toBe("approved");
    const tie = resolveSteeringSettings([{ tie_break: "chair" }]);
    expect(supportedOutcome(tallyVotes(members, votes, tie, today), tie)).toBe("approved");
  });

  it("advice review returns, responses never activate, self-approval needs a second approver", () => {
    const cfg = resolveSteeringSettings([]);
    expect(nextStage("pmo_review", "advice", cfg)).toBe("returned");
    for (const k of ["opinion", "recommendation", "notification", "info_request", "info_reply"] as const) {
      expect(responseActivates(k)).toBe(false);
    }
    expect(selfApprovalError(cfg, { decider_id: "chair", presenter_id: "chair", outcome: "approved" }))
      .toBe("self_approval_forbidden");
    expect(selfApprovalError(cfg, { decider_id: "chair", presenter_id: "chair", outcome: "approved", second_approver_id: "m1" }))
      .toBeNull();
    expect(selfApprovalError(cfg, { decider_id: "chair", presenter_id: "pm", outcome: "approved" })).toBeNull();
    expect(decisionErrors("advice", tallyVotes(members, [
      { seat_user_id: "chair", voter_id: "chair", choice: "advice" },
    ], cfg, today), [], cfg)).toEqual([]);
  });

  it("undecided rounds re-present then escalate per settings; every automation flag exists", () => {
    const cfg = resolveSteeringSettings([]);
    expect(undecidedAction(cfg, 1)).toBe("re_present");
    expect(undecidedAction(cfg, 3)).toBe("escalate");
    const off = resolveSteeringSettings([{ automation: { ...cfg.automation, auto_re_present: false, auto_escalate: false } }]);
    expect(undecidedAction(off, 1)).toBe("stay_undecided");
    for (const f of AUTOMATION_FLAGS) expect(typeof cfg.automation[f]).toBe("boolean");
    expect(AUTOMATION_FLAGS).toHaveLength(12);
  });

  it("effect keys are decision+kind and the event chain detects tampering", () => {
    expect(effectKey("dec-1", conditionEffectKind("condition", 2))).toBe("dec-1:pmis_task:condition:2");
    expect(sha256Text("change doc +30")).toMatch(/^[0-9a-f]{64}$/);
    const e1 = { seq: 1, submission_id: "sub-1", event: "submitted", actor_id: "pm",
      detail: { stage: "pmo_review" }, created_at: "2026-12-17T10:00:00Z", prev_hash: "0".repeat(64) };
    const h1 = eventHash(e1);
    const e2 = { seq: 2, submission_id: "sub-1", event: "decision_approved", actor_id: "chair",
      detail: { outcome: "approved" }, created_at: "2026-12-17T11:00:00Z", prev_hash: h1 };
    const chain = [{ ...e1, event_hash: h1 }, { ...e2, event_hash: eventHash(e2) }];
    expect(verifyEventChain(chain)).toBe(true);
    const tampered = [{ ...chain[0]!, detail: { stage: "committee" } }, chain[1]!];
    expect(verifyEventChain(tampered)).toBe(false);
  });

  it("wires meeting, effect retry, export and the deep-link screen doors", async () => {
    const calls: string[] = [];
    const svc = new SteeringCommitteeService(
      { tx: { $queryRaw: async (sql: { strings?: string[] }) => { calls.push((sql.strings ?? []).join("?")); return [{ j: { ok: true } }]; } } } as never,
      { requireAnyModuleView: async () => undefined, requireAdmin: async () => undefined } as never,
      { require: async () => undefined } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    const id = "00000000-0000-4000-8000-0000000000aa";
    await svc.screen(auth, id);
    await svc.meeting(auth, id, { reason: "session", mode: "virtual" });
    await svc.retryEffects(auth, id, { reason: "retry delivery" });
    await svc.exportEvents(auth, id);
    await svc.respond(auth, id, { reason: "ask", kind: "info_request", note: "power evidence?" });
    const joined = calls.join(" ");
    for (const door of ["steering_committee_json", "steering_meeting_link", "steering_effects_retry",
      "steering_events_export", "steering_respond"]) {
      expect(joined).toContain(door);
    }
  });
});

describe("steering connect bridge (batch E, grafted)", () => {
  it("connect bridge: optional formal meeting, entitled participants only, vote without meeting", () => {
    const cfg = resolveSteeringSettings([]);
    expect(cfg.connect_bridge).toMatchObject({
      enabled: true, allow_formal_meeting: true, meeting_required: false,
      alert_payload: "alert_link_only", external_alert_enabled: true,
    });
    expect(voteWithoutMeeting(cfg)).toBe(true);
    expect(voteWithoutMeeting(resolveSteeringSettings([{ meeting_mode: "virtual" }]))).toBe(true);
    // Chair organizes: exactly the entitled circle is invited, nobody else.
    const parts = bridgeMeetingParticipants(members, "pm", cfg, today, "chair");
    expect(parts.map((x) => x.user_id).sort()).toEqual(
      ["alt1", "del2", "m1", "m2", "m3", "pm", "secretary", "sponsor", "watcher"]);
    expect(parts.find((x) => x.user_id === "watcher")!.role).toBe("optional");
    expect(parts.find((x) => x.user_id === "alt1")!.role).toBe("optional");
    // Expired members and stale delegates are not invited; observers can be
    // switched off in settings without touching the vote.
    const expired = members.map((m) => m.user_id === "m3" ? { ...m, term_end: "2026-12-16" } : m);
    expect(bridgeMeetingParticipants(expired, "pm", cfg, today, "chair").map((x) => x.user_id)).not.toContain("m3");
    expect(bridgeMeetingParticipants(members, "pm", cfg, "2027-01-05", "chair").map((x) => x.user_id)).not.toContain("del2");
    const noObservers = resolveSteeringSettings([{ connect_bridge: { ...cfg.connect_bridge, invite_observers: false } }]);
    expect(bridgeMeetingParticipants(members, "pm", noObservers, today, "chair").map((x) => x.user_id)).not.toContain("watcher");
    // Scoped bridge settings merge leaf by leaf over the defaults.
    const scoped = resolveSteeringSettings([{ connect_bridge: { ...cfg.connect_bridge, default_provider: "teams", alert_retry_days: 3 } }]);
    expect(scoped.connect_bridge).toMatchObject({ default_provider: "teams", alert_retry_days: 3, meeting_required: false });
  });

  it("connect bridge negatives: required meeting and wider payload are refused, minutes never approve", () => {
    expect(connectBridgeErrors({ meeting_required: true })).toContain("meeting_must_stay_optional");
    expect(connectBridgeErrors({ alert_payload: "full" })).toContain("alert_payload_must_be_alert_link_only");
    expect(connectBridgeErrors({ default_provider: "carrier_pigeon" })).toContain("unknown_meeting_provider");
    expect(connectBridgeErrors({ meeting_duration_minutes: 2 })).toContain("meeting_duration_out_of_range");
    expect(connectBridgeErrors({ alert_retry_days: 365 })).toContain("alert_retry_days_out_of_range");
    expect(connectBridgeErrors({ alert_channels: ["carrier_pigeon"] })).toContain("unknown_alert_channel");
    expect(connectBridgeErrors({ alert_events: ["everything"] })).toContain("unknown_alert_event");
    expect(connectBridgeErrors({})).toEqual([]);
    expect(resolveSteeringSettings([]).connect_bridge.alert_channels)
      .toEqual(["webhook", "email", "chat", "whatsapp", "sms", "telegram", "custom"]);
    expect(resolveSteeringSettings([]).connect_bridge.alert_events)
      .toEqual(["steering_decision", "steering_decision_suspended"]);
    expect(minutesEvidenceEffect()).toEqual({
      evidence_only: true, counts_in_quorum: false, approval: false,
      creates_decision: false, creates_task: false,
    });
  });

  it("connect bridge: decision alert payload is alert + link only, wired through the doors", async () => {
    const payload = decisionAlertPayload({
      decision_id: "dec-1", submission_id: "sub-1", committee_id: "com-1",
      outcome: "approved_with_conditions", title: "Site go-live date change", at: "2026-12-17T10:00:00Z",
    });
    expect(Object.keys(payload).sort()).toEqual(
      ["alert_only", "at", "committee_id", "decision_id", "dedupe_key", "event", "link", "outcome", "submission_id", "title"]);
    expect(payload.dedupe_key).toBe("steering_decision:dec-1");
    expect(payload.link).toBe("/pmo/steering-committee?submission=sub-1&decision=dec-1");
    expect(JSON.stringify(payload)).not.toMatch(/rationale|minutes|evidence|amount/);
    const calls: string[] = [];
    const svc = new SteeringCommitteeService(
      { tx: { $queryRaw: async (sql: { strings?: string[] }) => { calls.push((sql.strings ?? []).join("?")); return [{ j: { ok: true } }]; } } } as never,
      { requireAnyModuleView: async () => undefined, requireAdmin: async () => undefined } as never,
      { require: async () => undefined } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await svc.scheduleMeeting(auth, "00000000-0000-4000-8000-0000000000aa", {
      reason: "formal committee meeting", starts_at: "2026-12-18T10:00:00Z",
      provider: "teams", join_url: "https://teams.example.test/join", idempotency_key: "bridge-meeting-1",
    });
    await svc.captureMinutes(auth, "00000000-0000-4000-8000-0000000000aa", { reason: "capture minutes evidence" });
    expect(calls.join(" ")).toContain("steering_meeting_schedule");
    expect(calls.join(" ")).toContain("steering_meeting_minutes_capture");
    // A non-https join link and a required-meeting setting are refused at the door.
    await expect(svc.scheduleMeeting(auth, "00000000-0000-4000-8000-0000000000aa", {
      reason: "formal committee meeting", starts_at: "2026-12-18T10:00:00Z", join_url: "http://insecure.test/join",
    })).rejects.toBeTruthy();
    await expect(svc.saveSettings(auth, {
      reason: "bridge settings", committee_id: "00000000-0000-4000-8000-0000000000aa",
      config: { connect_bridge: { meeting_required: true } },
    })).rejects.toBeTruthy();
  });

  it("activation settings save accepts the echoed resolved settings and strips the version stamp", async () => {
    const seen: string[] = [];
    const svc = new SteeringCommitteeService(
      { tx: { $queryRaw: async (sql: { strings?: string[]; values?: unknown[] }) => {
        seen.push((sql.strings ?? []).join("?"), JSON.stringify(sql.values ?? []));
        return [{ j: { ok: true } }]; } } } as never,
      { requireAnyModuleView: async () => undefined, requireAdmin: async () => undefined } as never,
      { require: async () => undefined } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    // The screen echoes the resolved settings (with the global version stamp)
    // back on save: accepted, and the stamp never reaches the SQL door.
    await svc.saveSettings(auth, {
      reason: "activation settings", committee_id: "00000000-0000-4000-8000-0000000000aa",
      config: { version: 0, quorum_pct: 60, escalate_after_days: 2 },
    });
    expect(seen.join(" ")).toContain("steering_settings_save");
    expect(seen.join(" ")).toContain("escalate_after_days");
    expect(seen.join(" ")).not.toContain("version");
  });

  it("connect bridge tables are closed: forced RLS, no public grant, guards and one dedup identity", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/12340_steering_committee/migration.sql", import.meta.url), "utf8");
    for (const t of ["steering_meeting_links", "steering_connect_alerts", "steering_connect_alert_deliveries"]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${t}`);
    }
    expect(sql).toContain("'steering_meeting_links','steering_connect_alerts','steering_connect_alert_deliveries'");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON %I FROM PUBLIC");
    expect(sql).toContain("steering_meeting_participants_are_committee_only");
    expect(sql).toContain("steering_decision_is_the_sole_record_use_committee_screen");
    expect(sql).toContain("dedupe_key text NOT NULL UNIQUE");
    expect(sql).toContain("'steering_decision:' || NEW.id::text");
    expect(sql).toContain("alert_channels");
    expect(sql).toContain("alert_events");
    // The mirror copy stays byte-identical.
    const mirror = readFileSync(new URL("../../../db/sql/12340_steering_committee.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
  });

  it("report, risk escalation and decision follow-up are live and scope-filtered (DIRECT-ACT-27)", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/12340_steering_committee/migration.sql", import.meta.url), "utf8");
    for (const k of ["'report'", "'by_stage'", "'by_kind'", "'by_outcome'",
      "'actions_overdue'", "'actions_escalated'", "'ack_overdue'",
      "'risk_escalations'", "'decision_follow_up'", "'report_ready'"]) {
      expect(sql).toContain(k);
    }
    const report = sql.slice(sql.indexOf("'report', jsonb_build_object("),
      sql.indexOf("'settings', (public.steering_settings_resolve_full"));
    expect(report.split("steering_can_see(s, a)").length).toBeGreaterThan(8);
    expect(report).toContain("FROM public.steering_actions ac");
    expect(report).toContain("s.kind = 'risk'");
    expect(report).not.toContain("CREATE TABLE");
  });

  it("act25 screen gaps: veto/completeness seed backfill, disabled stops vote/decide, clear keeps history", async () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/12340_steering_committee/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain('"veto_enabled":true,"veto_roles":["chair"],"veto_delegable":false');
    expect(sql).toContain('"completeness":{"evidence_pinned":true');
    expect(sql).toContain("Backfill (act25)");
    expect(sql).toContain("|| value)");
    expect(sql.split("cfg -> 'completeness' ->> 'risks'").length).toBeGreaterThan(3);
    expect(sql).toContain("'completeness.' || sub");
    expect(sql.split("'detail','committee_disabled'").length - 1).toBe(2);
    expect(sql).toContain("'no_enabled_committee'");
    expect(sql).toContain("'enabled_committee_without_active_chair'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION steering_committee_clear");
    expect(sql).toContain("'decisions_kept', decs, 'evidence_kept', ev");
    expect(sql).toContain("IF subs = 0 THEN");
    const mirror = readFileSync(new URL("../../../db/sql/12340_steering_committee.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
    const calls: string[] = [];
    const svc = new SteeringCommitteeService(
      { tx: { $queryRaw: async (q: { strings?: string[] }) => { calls.push((q.strings ?? []).join("?")); return [{ j: { ok: true } }]; } } } as never,
      { requireAnyModuleView: async () => undefined, requireAdmin: async () => undefined } as never,
      { require: async () => undefined } as never);
    const auth = { user: { id: "00000000-0000-4000-8000-000000000001" } } as never;
    await svc.committeeClear(auth, {
      reason: "clear committee", committee_id: "00000000-0000-4000-8000-0000000000aa",
    });
    await svc.activationTest(auth);
    expect(calls.join(" ")).toContain("steering_committee_clear");
    expect(calls.join(" ")).toContain("steering_activation_test");
    const screen = readFileSync(new URL(
      "../../web/src/pages/SteeringCommittee.tsx", import.meta.url), "utf8");
    for (const k of ["assurance_level", "assurance_floor", "vice_chair_can_decide",
      "baseline_effect_required", "effect_max_attempts", "effect_retry_minutes",
      "condition_task_def_id", "condition_task_def_code"]) {
      // bool/num fields render data-testid steering-cfg-<key>; the two
      // condition-task text fields carry it literally.
      expect(screen).toContain(k);
    }
    for (const k of ["steering-completeness-form", "steering-automation-form",
      "steering-connect-bridge-form", "steering-cfg-channels-default",
      "allow_formal_meeting", "default_provider", "meeting_duration_minutes",
      "invite_presenter", "invite_sponsor", "invite_observers",
      "invite_alternates_delegates", "minutes_as_evidence",
      "decision_alert_enabled", "external_alert_enabled", "alert_retry_days",
      "steering-activation-result", "steering-activation-ok", "steering-committee-clear"]) {
      expect(screen).toContain(k);
    }
    await svc.saveSettings(auth, {
      reason: "completeness keys", committee_id: "00000000-0000-4000-8000-0000000000aa",
      config: { completeness: { risks: false }, automation: { auto_triage: false },
        chair_weight: 2, tie_break: "chair", on_undecided: "escalate", max_voting_rounds: 2,
        ack_deadline_days: 5, membership_warn_days: 10,
        // The eight server settings the screen now edits (act25): assurance,
        // vice-chair decision, baseline effect, effect retry, condition task.
        assurance_level: 2, assurance_floor: 1, vice_chair_can_decide: false,
        baseline_effect_required: false, effect_max_attempts: 3, effect_retry_minutes: 30,
        condition_task_def_id: "00000000-0000-4000-8000-0000000000bb",
        condition_task_def_code: "condition-task",
        // Connect bridge + channels entered on the committee screen.
        connect_bridge: { enabled: true, allow_formal_meeting: false,
          default_provider: "teams", meeting_duration_minutes: 45,
          invite_presenter: true, invite_sponsor: false, invite_observers: false,
          invite_alternates_delegates: true, minutes_as_evidence: true,
          decision_alert_enabled: true, external_alert_enabled: false,
          alert_retry_days: 3 },
        channels: { default: ["in_app", "email"] } },
    });
  });

  it("binds a submission by project identity: foreign site and display-code mismatch are refused", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/12340_steering_committee/migration.sql", import.meta.url), "utf8");
    const submit = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION steering_submit"),
      sql.indexOf("CREATE OR REPLACE FUNCTION steering_review"));
    expect(submit).toContain("SELECT code INTO proj_code FROM public.projects WHERE id = proj_id");
    expect(submit).toContain("'detail','project_not_found'");
    expect(submit).toContain("'detail','project_code_mismatch'");
    expect(submit).toContain("'detail','site_belongs_to_another_project'");
    expect(submit).toContain("steering_settings_resolve_full(cid, proj_code");
    expect(submit).toContain("VALUES (cid, proj_code");
    expect(submit).not.toContain("VALUES (cid, p_body->>'project_code'");
    // Quorum/delegation/conditions/restart guards stay in the same doors.
    expect(sql).toContain("quorum_not_met");
    expect(sql).toContain("conditions_required");
    expect(sql).toContain("idempotency_key_belongs_to_another_submission");
    expect(sql).toContain("ON CONFLICT (effect_key) DO NOTHING");
  });
});
