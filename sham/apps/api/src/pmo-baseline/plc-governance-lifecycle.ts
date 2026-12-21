/**
 * PLC-063..071 persisted lifecycle (carrier #3914, migration 12078).
 * Pure state-machine helpers over the stored-settings assess rules in
 * plc-governance.ts / plc-finance.ts: a decision is opened with the
 * matrix and policy snapshot frozen at submission, votes are recorded
 * one by one and re-assessed from the persisted votes plus the CURRENT
 * revocations (PLC-067: current authority at decision time), a timeout
 * escalates one graded step and never approves (PLC-068), and a
 * tolerance deviation is registered against the frozen baseline,
 * opens a decision on breach or splitting and is settled only by an
 * explicit decision of someone other than the requester (PLC-070/071).
 * Nothing here writes; the SQL doors in migration 12078 persist.
 */

export type PlcDecisionStatus = "open" | "approved" | "rejected" | "blocked" | "escalated";
export type PlcDeviationStatus = "within_tolerance" | "escalated" | "stopped" | "decided" | "closed";

/** Verdict of the stored-settings assess -> persisted decision status. */
export function plcDecisionStatusFromVerdict(
  verdict: "approved" | "rejected" | "pending" | "blocked",
  escalationStep: string | null,
): PlcDecisionStatus {
  if (verdict === "approved") return "approved";
  if (verdict === "rejected") return "rejected";
  if (verdict === "blocked") return "blocked";
  return escalationStep ? "escalated" : "open";
}

/** A settled decision never reopens silently; only open/escalated vote. */
export function plcDecisionAcceptsVote(status: string): boolean {
  return status === "open" || status === "escalated";
}

export interface PlcEscalationStep {
  step: "reminder" | "alternate" | "higher" | "committee";
  after_hours: number;
  reason: string;
}

/**
 * PLC-068: the graded step due at `now` for a decision opened at
 * `openedAt`. Returns the highest due step, or null. Escalation is
 * the only effect of a timeout; it never approves.
 */
export function plcEscalationDue(
  openedAt: string,
  steps: PlcEscalationStep[],
  now: string,
): { step: string; reason: string; elapsed_hours: number; timeout_approves: false } | null {
  const opened = Date.parse(openedAt);
  const at = Date.parse(now);
  if (!Number.isFinite(opened) || !Number.isFinite(at) || at < opened) return null;
  const elapsed = (at - opened) / 3_600_000;
  const due = [...steps]
    .sort((a, b) => a.after_hours - b.after_hours)
    .filter((s) => elapsed >= s.after_hours);
  if (due.length === 0) return null;
  const current = due[due.length - 1];
  if (!current) return null;
  return {
    step: current.step,
    reason: current.reason,
    elapsed_hours: Math.round(elapsed * 100) / 100,
    timeout_approves: false,
  };
}

/**
 * PLC-070/071: register status from the tolerance assessment. Inside
 * tolerance the project manager manages and reports; a forecast breach
 * or detected splitting escalates before commitment; an actual breach
 * stops anything that would increase it until a decision.
 */
export function plcDeviationStatus(input: {
  verdict: string;
  splittingDetected: boolean;
}): { status: PlcDeviationStatus; may_commit: boolean; opens_decision: boolean } {
  if (input.verdict === "actual_breach_stop_increasing_until_decision") {
    return { status: "stopped", may_commit: false, opens_decision: true };
  }
  if (input.verdict === "forecast_breach_escalate_before_commitment" || input.splittingDetected) {
    return { status: "escalated", may_commit: false, opens_decision: true };
  }
  return { status: "within_tolerance", may_commit: true, opens_decision: false };
}

/**
 * PLC-070: settling an escalated/stopped deviation needs an explicit
 * approved decision by someone other than the requester. Silence,
 * timeout and rejection release nothing.
 */
export function plcDeviationSettleRefusal(input: {
  status: string;
  decision: "approved" | "rejected" | "pending" | "timed_out" | null;
  requesterId: string;
  deciderId: string | null;
}): string | null {
  if (input.status === "within_tolerance" || input.status === "closed") return null;
  if (input.status === "decided") return "deviation is already decided; a new deviation opens a new decision";
  if (input.decision !== "approved") {
    return "deviation stays blocked; silence, timeout and rejection are never approval (PLC-070)";
  }
  if (!input.deciderId) return "an approving decider must be named (PLC-070)";
  if (input.deciderId === input.requesterId) {
    return "the requester never approves their own escalation (PLC-070)";
  }
  return null;
}

/**
 * PLC-065/066/067: who may record a vote for a decision. The voter
 * themself, a delegate holding a live delegation from the voter, or an
 * active alternate for the voter; a revoked holder never votes, even
 * if they were in the submitted snapshot.
 */
export function plcVoteRecorderRefusal(input: {
  actorId: string;
  voterId: string;
  delegatedFrom?: string | null;
  alternateFor?: string | null;
  revokedIds: string[];
  actorIsAdmin: boolean;
}): string | null {
  if (input.revokedIds.includes(input.voterId)) {
    return "authority revoked; the submitted snapshot does not restore it (PLC-067)";
  }
  if (input.actorIsAdmin) return null;
  if (input.actorId === input.voterId) return null;
  if (input.delegatedFrom && input.delegatedFrom === input.voterId) return null;
  if (input.alternateFor && input.alternateFor === input.voterId) return null;
  return "a vote is recorded by the voter, their live delegate or their active alternate only (PLC-065/066)";
}
