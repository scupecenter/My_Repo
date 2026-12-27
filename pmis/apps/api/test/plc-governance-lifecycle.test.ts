import { describe, expect, it } from "vitest";
import {
  plcDecisionAcceptsVote,
  plcDecisionStatusFromVerdict,
  plcDeviationSettleRefusal,
  plcDeviationStatus,
  plcEscalationDue,
  plcVoteRecorderRefusal,
} from "../src/pmo-baseline/plc-governance-lifecycle";

const steps = [
  { step: "reminder" as const, after_hours: 24, reason: "decision waiting" },
  { step: "alternate" as const, after_hours: 48, reason: "approver absent" },
  { step: "higher" as const, after_hours: 72, reason: "still undecided" },
  { step: "committee" as const, after_hours: 120, reason: "committee or portfolio owner" },
];

describe("PLC-063..068 decision lifecycle", () => {
  it("maps verdicts to persisted statuses; pending escalates only with a due step", () => {
    expect(plcDecisionStatusFromVerdict("approved", null)).toBe("approved");
    expect(plcDecisionStatusFromVerdict("rejected", "higher")).toBe("rejected");
    expect(plcDecisionStatusFromVerdict("blocked", null)).toBe("blocked");
    expect(plcDecisionStatusFromVerdict("pending", null)).toBe("open");
    expect(plcDecisionStatusFromVerdict("pending", "alternate")).toBe("escalated");
  });

  it("only open or escalated decisions accept votes", () => {
    expect(plcDecisionAcceptsVote("open")).toBe(true);
    expect(plcDecisionAcceptsVote("escalated")).toBe(true);
    expect(plcDecisionAcceptsVote("approved")).toBe(false);
    expect(plcDecisionAcceptsVote("blocked")).toBe(false);
  });

  it("PLC-068: timeout escalates one graded step and never approves", () => {
    const opened = "2026-12-14T00:00:00.000Z";
    expect(plcEscalationDue(opened, steps, "2026-12-14T12:00:00.000Z")).toBeNull();
    const due = plcEscalationDue(opened, steps, "2026-12-17T01:00:00.000Z");
    expect(due?.step).toBe("higher");
    expect(due?.timeout_approves).toBe(false);
    expect(plcEscalationDue(opened, steps, "2026-12-20T00:00:00.000Z")?.step).toBe("committee");
  });

  it("PLC-065/066/067: voter, live delegate or active alternate records; revoked never votes", () => {
    const base = { revokedIds: [] as string[], actorIsAdmin: false };
    expect(plcVoteRecorderRefusal({ ...base, actorId: "u1", voterId: "u1" })).toBeNull();
    expect(plcVoteRecorderRefusal({ ...base, actorId: "u2", voterId: "u1", delegatedFrom: "u1" })).toBeNull();
    expect(plcVoteRecorderRefusal({ ...base, actorId: "u2", voterId: "u1", alternateFor: "u1" })).toBeNull();
    expect(plcVoteRecorderRefusal({ ...base, actorId: "u2", voterId: "u1" })).toContain("PLC-065/066");
    expect(
      plcVoteRecorderRefusal({ actorId: "u1", voterId: "u1", revokedIds: ["u1"], actorIsAdmin: true }),
    ).toContain("PLC-067");
  });
});

describe("PLC-069..071 deviation lifecycle", () => {
  it("inside tolerance manages and reports; forecast or splitting escalates; actual stops", () => {
    expect(plcDeviationStatus({ verdict: "within_tolerance_pm_manages_and_reports", splittingDetected: false }))
      .toEqual({ status: "within_tolerance", may_commit: true, opens_decision: false });
    expect(plcDeviationStatus({ verdict: "within_tolerance_pm_manages_and_reports", splittingDetected: true }))
      .toEqual({ status: "escalated", may_commit: false, opens_decision: true });
    expect(plcDeviationStatus({ verdict: "forecast_breach_escalate_before_commitment", splittingDetected: false }).status)
      .toBe("escalated");
    expect(plcDeviationStatus({ verdict: "actual_breach_stop_increasing_until_decision", splittingDetected: false }))
      .toEqual({ status: "stopped", may_commit: false, opens_decision: true });
  });

  it("PLC-070: only an explicit approval by a non-requester settles", () => {
    const base = { status: "stopped", requesterId: "pm1" };
    expect(plcDeviationSettleRefusal({ ...base, decision: null, deciderId: null })).toContain("never approval");
    expect(plcDeviationSettleRefusal({ ...base, decision: "timed_out", deciderId: "boss" })).toContain("never approval");
    expect(plcDeviationSettleRefusal({ ...base, decision: "approved", deciderId: "pm1" })).toContain("own escalation");
    expect(plcDeviationSettleRefusal({ ...base, decision: "approved", deciderId: "boss" })).toBeNull();
    expect(plcDeviationSettleRefusal({ status: "within_tolerance", decision: null, requesterId: "pm1", deciderId: null })).toBeNull();
  });
});
