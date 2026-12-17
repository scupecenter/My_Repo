import { createHash } from "node:crypto";

/**
 * Steering committee (item 11, migration 12340): the highest approval
 * authority, two-way. Pure rules shared by the service pre-checks and the
 * journey test; the SQL doors in 12340 enforce the same rules in the
 * database, so a direct API call can never bypass them.
 */
export const MEMBER_ROLES = ["chair", "member", "sponsor", "pmo_secretary", "presenter", "observer"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const SUBMISSION_KINDS = ["business_case", "charter", "plan", "report", "risk", "change", "gate_pmbok", "gate_prince2", "document", "other"] as const;
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number];
export const EVIDENCE_KINDS = ["business_case", "charter", "plan", "report", "risk", "change", "gate", "document", "other"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const VOTE_CHOICES = ["approve", "reject", "advice", "abstain", "recuse"] as const;
export type VoteChoice = (typeof VOTE_CHOICES)[number];
export const DECISION_OUTCOMES = ["approved", "approved_with_conditions", "rejected", "returned", "advice", "deferred"] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

export interface SteeringSettings {
  enabled: boolean;
  quorum_pct: number;              // share of voting seats that must be represented
  quorum_min: number;              // absolute floor of represented seats
  require_chair_for_quorum: boolean;
  sponsor_votes: boolean;
  secretary_votes: boolean;
  require_pmo_review: boolean;
  require_sponsor_review: boolean;
  require_coi_declaration: boolean;
  allow_delegation: boolean;
  allow_alternate: boolean;
  decision_due_days: number;
  condition_due_days: number;
  reminder_days_before: number;
  escalate_after_days: number;
  membership_warn_days: number;
  sign_decision: boolean;
  sign_minutes: boolean;
  notify_members: boolean;
  show_on_mobile: boolean;
}
export const DEFAULT_STEERING_SETTINGS: SteeringSettings = {
  enabled: true, quorum_pct: 50, quorum_min: 2, require_chair_for_quorum: true,
  sponsor_votes: false, secretary_votes: false,
  require_pmo_review: true, require_sponsor_review: false,
  require_coi_declaration: true, allow_delegation: true, allow_alternate: true,
  decision_due_days: 14, condition_due_days: 30, reminder_days_before: 3,
  escalate_after_days: 3, membership_warn_days: 30,
  sign_decision: true, sign_minutes: true, notify_members: true, show_on_mobile: true,
};
/** Scope priority, weakest first: global < committee < project/party < decision kind. */
export function resolveSteeringSettings(scopes: Array<Partial<SteeringSettings> | null | undefined>): SteeringSettings {
  const out: SteeringSettings = { ...DEFAULT_STEERING_SETTINGS };
  for (const s of scopes) if (s) for (const k of Object.keys(DEFAULT_STEERING_SETTINGS) as Array<keyof SteeringSettings>) {
    if (s[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = s[k];
  }
  out.quorum_pct = Math.min(100, Math.max(1, out.quorum_pct));
  out.quorum_min = Math.max(1, Math.floor(out.quorum_min));
  return out;
}

export interface Member {
  user_id: string; role: MemberRole; status: "active" | "suspended" | "ended";
  term_start: string; term_end: string | null;
  alternate_user_id?: string | null;
  delegate_user_id?: string | null; delegate_from?: string | null; delegate_to?: string | null;
  coi_declared_at?: string | null;
}
const day = (iso: string) => iso.slice(0, 10);
export function membershipActive(m: Member, today: string): boolean {
  return m.status === "active" && day(m.term_start) <= day(today) && (m.term_end === null || day(m.term_end) >= day(today));
}
export function membershipExpired(m: Member, today: string): boolean {
  return m.term_end !== null && day(m.term_end) < day(today);
}
export function roleVotes(role: MemberRole, cfg: SteeringSettings): boolean {
  if (role === "chair" || role === "member") return true;
  if (role === "sponsor") return cfg.sponsor_votes;
  if (role === "pmo_secretary") return cfg.secretary_votes;
  return false; // presenter and observer never vote
}
export interface VoteEligibility { ok: boolean; seat_user_id: string | null; via: "self" | "alternate" | "delegate" | null; error: string | null }
/**
 * Who may cast a vote, and for which seat. An alternate or a time-boxed
 * delegate represents the member's seat (one seat, one vote); an expired or
 * suspended membership can neither vote nor be represented.
 */
export function voteEligibility(members: Member[], voterId: string, cfg: SteeringSettings, today: string, coiDeclared: boolean): VoteEligibility {
  const own = members.find((m) => m.user_id === voterId);
  if (own && roleVotes(own.role, cfg)) {
    if (!membershipActive(own, today)) return { ok: false, seat_user_id: null, via: null, error: membershipExpired(own, today) ? "membership_expired" : "membership_inactive" };
    if (cfg.require_coi_declaration && !coiDeclared && !own.coi_declared_at) return { ok: false, seat_user_id: null, via: null, error: "coi_declaration_required" };
    return { ok: true, seat_user_id: own.user_id, via: "self", error: null };
  }
  for (const m of members) {
    if (!roleVotes(m.role, cfg) || !membershipActive(m, today)) continue;
    if (cfg.allow_alternate && m.alternate_user_id === voterId)
      return { ok: true, seat_user_id: m.user_id, via: "alternate", error: null };
    if (cfg.allow_delegation && m.delegate_user_id === voterId && m.delegate_from && m.delegate_to
      && day(m.delegate_from) <= day(today) && day(m.delegate_to) >= day(today))
      return { ok: true, seat_user_id: m.user_id, via: "delegate", error: null };
  }
  if (own) return { ok: false, seat_user_id: null, via: null, error: "role_cannot_vote" };
  return { ok: false, seat_user_id: null, via: null, error: "not_a_voting_member" };
}

export interface CastVote { seat_user_id: string; voter_id: string; choice: VoteChoice }
export interface Tally { seats_total: number; represented: number; approve: number; reject: number; advice: number; abstain: number; recused: number; quorum_needed: number; quorum_met: boolean; chair_represented: boolean }
export function tallyVotes(members: Member[], votes: CastVote[], cfg: SteeringSettings, today: string): Tally {
  const seats = members.filter((m) => roleVotes(m.role, cfg) && membershipActive(m, today));
  const seatIds = new Set(seats.map((m) => m.user_id));
  const bySeat = new Map<string, CastVote>();
  for (const v of votes) if (seatIds.has(v.seat_user_id)) bySeat.set(v.seat_user_id, v);
  const count = (c: VoteChoice) => [...bySeat.values()].filter((v) => v.choice === c).length;
  const represented = [...bySeat.values()].filter((v) => v.choice !== "recuse").length;
  const quorum_needed = Math.max(cfg.quorum_min, Math.ceil((seats.length * cfg.quorum_pct) / 100));
  const chair = seats.find((m) => m.role === "chair");
  const chair_represented = !!chair && bySeat.has(chair.user_id) && bySeat.get(chair.user_id)!.choice !== "recuse";
  return {
    seats_total: seats.length, represented,
    approve: count("approve"), reject: count("reject"), advice: count("advice"),
    abstain: count("abstain"), recused: count("recuse"),
    quorum_needed, chair_represented,
    quorum_met: represented >= quorum_needed && (!cfg.require_chair_for_quorum || chair_represented),
  };
}
/** The outcome the votes support; advice/deferred are chair-recorded, never a silent approval. */
export function supportedOutcome(t: Tally): DecisionOutcome | null {
  if (!t.quorum_met) return null;
  if (t.approve > t.reject && t.approve > 0) return "approved";
  if (t.reject >= t.approve && t.reject > 0) return "rejected";
  if (t.advice > 0) return "advice";
  return null;
}
export function decisionErrors(outcome: DecisionOutcome, t: Tally, conditions: unknown[]): string[] {
  const errors: string[] = [];
  if (!t.quorum_met) errors.push("quorum_not_met");
  const supported = supportedOutcome(t);
  if (outcome === "approved" || outcome === "approved_with_conditions") {
    if (supported !== "approved") errors.push("votes_do_not_support_approval");
  } else if (outcome === "rejected") {
    if (supported !== "rejected") errors.push("votes_do_not_support_rejection");
  }
  if (outcome === "approved_with_conditions" && conditions.length === 0) errors.push("conditions_required");
  // A recommendation (advice), return, deferral or rejection creates no
  // execution work and never activates a project: actions exist only on an
  // approval (tasks/directions) or a conditional approval (conditions).
  if (conditions.length > 0 && outcome !== "approved_with_conditions" && outcome !== "approved")
    errors.push("actions_only_on_approval");
  return errors;
}

export interface EvidenceItem { kind: EvidenceKind; ref: string; version_label: string; sha256: string; status?: string }
export const SHA256_RE = /^[0-9a-f]{64}$/;
/** Fingerprint of the exact evidence pack a decision rests on. Any tampered
 *  version changes it, so a decision never silently inherits a changed pack. */
export function evidencePackFingerprint(items: EvidenceItem[]): string {
  const lines = items.filter((i) => (i.status ?? "current") === "current")
    .map((i) => `${i.kind}|${i.ref}|${i.version_label}|${i.sha256.toLowerCase()}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}
export function verifyEvidencePack(items: EvidenceItem[], expectedPackSha256: string): boolean {
  return SHA256_RE.test(expectedPackSha256) && evidencePackFingerprint(items) === expectedPackSha256.toLowerCase();
}
export function decisionFingerprint(input: { submission_id: string; outcome: DecisionOutcome; rationale: string; pack_sha256: string; votes: CastVote[] }): string {
  const votes = input.votes.map((v) => `${v.seat_user_id}:${v.voter_id}:${v.choice}`).sort().join(",");
  return createHash("sha256").update([input.submission_id, input.outcome, input.rationale.trim(), input.pack_sha256, votes].join("\n")).digest("hex");
}
export function minutesFingerprint(decisionSha256: string, minutesText: string): string {
  return createHash("sha256").update(`${decisionSha256}\n${minutesText.trim()}`).digest("hex");
}
/** Chain stage after a review act: presenter -> PMO -> sponsor (when required) -> committee. */
export function nextStage(stage: string, act: "pass" | "return" | "advice", cfg: SteeringSettings): string {
  if (act === "return") return "returned";
  if (stage === "pmo_review") return cfg.require_sponsor_review ? "sponsor_review" : "committee";
  if (stage === "sponsor_review") return "committee";
  return stage;
}
export function initialStage(cfg: SteeringSettings): string {
  if (cfg.require_pmo_review) return "pmo_review";
  if (cfg.require_sponsor_review) return "sponsor_review";
  return "committee";
}
export function actionEscalation(dueAt: string, today: string, cfg: SteeringSettings): "open" | "due_soon" | "overdue" | "escalate" {
  const ms = Date.parse(day(dueAt)) - Date.parse(day(today));
  const days = Math.round(ms / 86400000);
  if (days < -cfg.escalate_after_days) return "escalate";
  if (days < 0) return "overdue";
  if (days <= cfg.reminder_days_before) return "due_soon";
  return "open";
}

/** Binding outcomes change the subject's state; advice is a non-binding
 *  recommendation back to the raising level and activates nothing. */
export function outcomeBinding(outcome: DecisionOutcome): boolean {
  return outcome === "approved" || outcome === "approved_with_conditions" || outcome === "rejected";
}
/** PMO raises only what exceeds its delegation, with a complete file:
 *  deficiencies return to the presenter before any vote. */
export interface Completeness { evidence_pinned: boolean; deviation_summary: boolean; risks: boolean; options: boolean; recommendation: boolean }
export function completenessDeficiencies(c: Completeness): string[] {
  return (Object.keys(c) as Array<keyof Completeness>).filter((k) => !c[k]);
}
