import { createHash } from "node:crypto";
import { resolveAuthority, type AuthorityMatrix } from "../pmo-governance/authority-matrix.rules";
import { OM_DECISION_KINDS } from "../om/om-governance.rules";

/**
 * Steering committee (item 11, migration 12340): the highest approval
 * authority, two-way. Pure rules shared by the service pre-checks and the
 * journey test; the SQL doors in 12340 enforce the same rules in the
 * database, so a direct API call can never bypass them.
 * Invariants that are not settings: silence is not approval, minutes are not
 * a decision, advice/recommendation/opinion/notification/info-request never
 * activate anything and never enter quorum.
 */
export const MEMBER_ROLES = ["chair", "vice_chair", "member", "sponsor", "pmo_secretary", "presenter", "observer"] as const;
type MemberRole = (typeof MEMBER_ROLES)[number];
export const SUBMISSION_KINDS = ["business_case", "charter", "plan", "report", "risk", "change", "gate_pmbok", "gate_prince2", "document", "other", ...OM_DECISION_KINDS] as const;
export const EVIDENCE_KINDS = ["business_case", "charter", "plan", "report", "risk", "change", "gate", "document", "other"] as const;
type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const VOTE_CHOICES = ["approve", "reject", "veto", "advice", "abstain", "recuse"] as const;
export type VoteChoice = (typeof VOTE_CHOICES)[number];
export const DECISION_OUTCOMES = ["approved", "approved_with_conditions", "rejected", "returned", "advice", "deferred"] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];
export const RESPONSE_KINDS = ["opinion", "recommendation", "notification", "info_request", "info_reply"] as const;
export type ResponseKind = (typeof RESPONSE_KINDS)[number];
const SETTINGS_LAYERS = ["global", "party", "portfolio", "committee", "project", "kind", "role"] as const;
export type SettingsLayer = (typeof SETTINGS_LAYERS)[number];
export const AUTOMATION_FLAGS = [
  "auto_triage", "auto_notify", "auto_close_round", "auto_escalate", "auto_generate_tasks",
  "auto_follow_up", "auto_close_decision", "auto_escalate_exception", "auto_re_present",
  "auto_ack_escalation", "auto_effect_retry", "auto_baseline_effect",
] as const;
type AutomationFlag = (typeof AUTOMATION_FLAGS)[number];
/** Completeness keys (act25): one switch per mandatory file field. A field
 *  switched off is not a deficiency in PMO review or auto-triage. */
const COMPLETENESS_FIELDS = [
  "evidence_pinned", "deviation_summary", "risks", "options", "recommendation",
] as const;
type CompletenessField = (typeof COMPLETENESS_FIELDS)[number];
export type CompletenessSettings = Record<CompletenessField, boolean>;

export interface SteeringSettings {
  enabled: boolean;
  quorum_pct: number;
  quorum_min: number;
  require_chair_for_quorum: boolean;
  sponsor_votes: boolean;
  secretary_votes: boolean;
  require_pmo_review: boolean;
  require_sponsor_review: boolean;
  require_coi_declaration: boolean;
  allow_delegation: boolean;
  allow_alternate: boolean;
  /** Veto (act25): a settings-driven blocking vote. Only seats whose role is
   *  in veto_roles may cast it, personally unless veto_delegable; an active
   *  veto blocks approved/approved_with_conditions and supports rejected.
   *  veto_override_pct null = never overridden; otherwise a weighted
   *  approval share at or above it overrides the veto. */
  veto_enabled: boolean;
  veto_roles: MemberRole[];
  veto_delegable: boolean;
  veto_requires_note: boolean;
  veto_override_pct: number | null;
  decision_due_days: number;
  voting_deadline_days: number;
  ack_deadline_days: number;
  condition_due_days: number;
  reminder_days_before: number;
  escalate_after_days: number;
  membership_warn_days: number;
  sign_decision: boolean;
  sign_minutes: boolean;
  notify_members: boolean;
  show_on_mobile: boolean;
  meeting_mode: "async" | "virtual" | "hybrid" | "physical";
  connect_bridge: ConnectBridgeSettings;
  assurance_level: number;
  assurance_floor: number;
  chair_weight: number;
  tie_break: "none" | "chair";
  vice_chair_can_decide: boolean;
  prevent_self_approval: boolean;
  coi_structural_block: boolean;
  nonbinding_requires_quorum: boolean;
  nonbinding_min_represented: number;
  on_undecided: "re_present" | "escalate" | "close_undecided";
  max_voting_rounds: number;
  require_evidence_acceptance: boolean;
  baseline_effect_required: boolean;
  effect_max_attempts: number;
  effect_retry_minutes: number;
  condition_task_def_id?: string | null;
  condition_task_def_code?: string | null;
  delegation: {
    pmo_max_amount: number | null;
    pmo_max_schedule_days: number | null;
    currency: string | null;
    kinds_always_committee: string[];
    tolerance_pct: number;
  };
  channels: Record<string, unknown>;
  automation: Record<AutomationFlag, boolean>;
  completeness: CompletenessSettings;
}
/**
 * Connect bridge (batch E): the decision file and its quorum round may link
 * to one optional formal Connect meeting, and the signed decision event
 * exits to the external framework channels as alert + link only. The meeting
 * is never required to vote; minutes are evidence only, never approval.
 * Activation only: the admin enters meeting data and framework
 * destination/channel data and switches them on; nothing else is needed.
 */
interface ConnectBridgeSettings {
  enabled: boolean;
  allow_formal_meeting: boolean;
  /** Locked false: voting and deciding never require a meeting. */
  meeting_required: false;
  default_provider: "none" | "zoom" | "google_meet" | "teams" | "other";
  meeting_duration_minutes: number;
  invite_presenter: boolean;
  invite_sponsor: boolean;
  invite_observers: boolean;
  invite_alternates_delegates: boolean;
  minutes_as_evidence: boolean;
  decision_alert_enabled: boolean;
  external_alert_enabled: boolean;
  /** Locked: no rationale, minutes, evidence or amount leaves the system. */
  alert_payload: "alert_link_only";
  alert_retry_days: number;
  /** Framework channel kinds the admin allows the decision alert to exit on. */
  alert_channels: Array<"webhook" | "email" | "chat" | "whatsapp" | "sms" | "telegram" | "custom">;
  /** Decision events the admin allows out: the decision and its suspension correction. */
  alert_events: Array<"steering_decision" | "steering_decision_suspended">;
}
const DEFAULT_CONNECT_BRIDGE: ConnectBridgeSettings = {
  enabled: true, allow_formal_meeting: true, meeting_required: false,
  default_provider: "none", meeting_duration_minutes: 60,
  invite_presenter: true, invite_sponsor: true, invite_observers: true,
  invite_alternates_delegates: true, minutes_as_evidence: true,
  decision_alert_enabled: true, external_alert_enabled: true,
  alert_payload: "alert_link_only", alert_retry_days: 7,
  alert_channels: ["webhook", "email", "chat", "whatsapp", "sms", "telegram", "custom"],
  alert_events: ["steering_decision", "steering_decision_suspended"],
};
const DEFAULT_STEERING_SETTINGS: SteeringSettings = {
  enabled: true, quorum_pct: 50, quorum_min: 2, require_chair_for_quorum: true,
  sponsor_votes: false, secretary_votes: false,
  require_pmo_review: true, require_sponsor_review: false,
  require_coi_declaration: true, allow_delegation: true, allow_alternate: true,
  veto_enabled: true, veto_roles: ["chair"], veto_delegable: false,
  veto_requires_note: true, veto_override_pct: null,
  decision_due_days: 14, voting_deadline_days: 7, ack_deadline_days: 3,
  condition_due_days: 30, reminder_days_before: 3,
  escalate_after_days: 3, membership_warn_days: 30,
  sign_decision: true, sign_minutes: true, notify_members: true, show_on_mobile: true,
  meeting_mode: "async", connect_bridge: { ...DEFAULT_CONNECT_BRIDGE }, assurance_level: 1, assurance_floor: 0,
  chair_weight: 1, tie_break: "none", vice_chair_can_decide: true,
  prevent_self_approval: true, coi_structural_block: true,
  nonbinding_requires_quorum: false, nonbinding_min_represented: 1,
  on_undecided: "re_present", max_voting_rounds: 3,
  require_evidence_acceptance: false, baseline_effect_required: true,
  effect_max_attempts: 5, effect_retry_minutes: 60,
  delegation: { pmo_max_amount: null, pmo_max_schedule_days: 14, currency: null, kinds_always_committee: ["gate_pmbok", "gate_prince2"], tolerance_pct: 0 },
  channels: { default: ["in_app"] },
  automation: {
    auto_triage: true, auto_notify: true, auto_close_round: true, auto_escalate: true,
    auto_generate_tasks: true, auto_follow_up: true, auto_close_decision: true,
    auto_escalate_exception: true, auto_re_present: true, auto_ack_escalation: true,
    auto_effect_retry: true, auto_baseline_effect: true,
  },
  completeness: {
    evidence_pinned: true, deviation_summary: true, risks: true,
    options: true, recommendation: true,
  },
};
function mergeSettings(base: SteeringSettings, over: Partial<SteeringSettings>): SteeringSettings {
  const out: SteeringSettings = {
    ...base, ...over,
    delegation: { ...base.delegation, ...(over.delegation ?? {}) },
    channels: { ...base.channels, ...(over.channels ?? {}) },
    automation: { ...base.automation, ...(over.automation ?? {}) },
    completeness: { ...base.completeness, ...(over.completeness ?? {}) },
    connect_bridge: { ...base.connect_bridge, ...(over.connect_bridge ?? {}), meeting_required: false, alert_payload: "alert_link_only" },
  };
  return out;
}
/** Scope priority, weakest first: global < party < portfolio < committee < project < kind < role. */
export function resolveSteeringSettings(scopes: Array<Partial<SteeringSettings> | null | undefined>): SteeringSettings {
  let out: SteeringSettings = mergeSettings(DEFAULT_STEERING_SETTINGS, {});
  for (const s of scopes) if (s) out = mergeSettings(out, s);
  out.quorum_pct = Math.min(100, Math.max(1, out.quorum_pct));
  out.quorum_min = Math.max(1, Math.floor(out.quorum_min));
  out.chair_weight = Math.max(1, out.chair_weight);
  if (out.veto_override_pct != null) out.veto_override_pct = Math.min(100, Math.max(51, out.veto_override_pct));
  return out;
}
export interface SettingsSource { layer: SettingsLayer; row_id?: string; is_exception?: boolean; expires_at?: string | null }
export function resolveSteeringSettingsWithSources(
  scopes: Array<{ layer: SettingsLayer; config: Partial<SteeringSettings>; row_id?: string; is_exception?: boolean; expires_at?: string | null } | null | undefined>,
  now: string = new Date().toISOString(),
): { values: SteeringSettings; sources: Record<string, SettingsSource> } {
  let values = mergeSettings(DEFAULT_STEERING_SETTINGS, {});
  const sources: Record<string, SettingsSource> = {};
  for (const k of Object.keys(DEFAULT_STEERING_SETTINGS)) sources[k] = { layer: "global" };
  const ordered = [...scopes].filter(Boolean).sort(
    (x, y) => SETTINGS_LAYERS.indexOf(x!.layer) - SETTINGS_LAYERS.indexOf(y!.layer));
  for (const s of ordered) {
    if (s!.expires_at && s!.expires_at <= now) continue; // expired exception never applies
    values = mergeSettings(values, s!.config);
    for (const k of Object.keys(s!.config)) {
      sources[k] = { layer: s!.layer, row_id: s!.row_id, is_exception: s!.is_exception, expires_at: s!.expires_at };
    }
  }
  values.quorum_pct = Math.min(100, Math.max(1, values.quorum_pct));
  values.quorum_min = Math.max(1, Math.floor(values.quorum_min));
  if (values.veto_override_pct != null) values.veto_override_pct = Math.min(100, Math.max(51, values.veto_override_pct));
  return { values, sources };
}
const HIGHER_TIGHTER = ["quorum_pct", "quorum_min", "assurance_level", "assurance_floor", "chair_weight", "nonbinding_min_represented"] as const;
const LOWER_TIGHTER = ["decision_due_days", "voting_deadline_days", "ack_deadline_days", "condition_due_days", "escalate_after_days", "membership_warn_days", "max_voting_rounds"] as const;
const TRUE_TIGHTER = ["require_chair_for_quorum", "require_pmo_review", "require_sponsor_review", "require_coi_declaration", "sign_decision", "sign_minutes", "prevent_self_approval", "coi_structural_block", "nonbinding_requires_quorum", "baseline_effect_required", "require_evidence_acceptance", "veto_enabled", "veto_requires_note"] as const;
const FALSE_TIGHTER = ["allow_delegation", "allow_alternate", "sponsor_votes", "secretary_votes", "veto_delegable"] as const;
/** Keys a lower scope tries to loosen against its parent; loosening needs a
 *  time-boxed exception with a second approver (enforced in the SQL door). */
export function loosenedKeys(parent: SteeringSettings, next: Partial<SteeringSettings>): string[] {
  const out: string[] = [];
  for (const k of HIGHER_TIGHTER) if (next[k] !== undefined && Number(next[k]) < Number(parent[k])) out.push(k);
  for (const k of LOWER_TIGHTER) if (next[k] !== undefined && Number(next[k]) > Number(parent[k])) out.push(k);
  for (const k of TRUE_TIGHTER) if (next[k] === false && parent[k] === true) out.push(k);
  for (const k of FALSE_TIGHTER) if (next[k] === true && parent[k] === false) out.push(k);
  if (next.delegation?.pmo_max_amount != null && parent.delegation.pmo_max_amount != null
    && next.delegation.pmo_max_amount > parent.delegation.pmo_max_amount) out.push("delegation.pmo_max_amount");
  if (next.delegation?.pmo_max_schedule_days != null && parent.delegation.pmo_max_schedule_days != null
    && next.delegation.pmo_max_schedule_days > parent.delegation.pmo_max_schedule_days) out.push("delegation.pmo_max_schedule_days");
  // Veto loosening: adding an override, lowering it, or dropping a veto role.
  if (next.veto_override_pct !== undefined
    && ((parent.veto_override_pct == null && next.veto_override_pct != null)
      || (parent.veto_override_pct != null && next.veto_override_pct != null
        && next.veto_override_pct < parent.veto_override_pct))) out.push("veto_override_pct");
  if (next.veto_roles !== undefined && parent.veto_roles.some((r) => !next.veto_roles!.includes(r))) out.push("veto_roles");
  // Completeness loosening: dropping a mandatory file field at a lower scope.
  for (const f of COMPLETENESS_FIELDS) {
    if (next.completeness?.[f] === false && parent.completeness[f] === true) out.push(`completeness.${f}`);
  }
  return out;
}

/** Computed delegation: a manual exceeds flag never decides the route. */
export interface DelegationCalc {
  exceeds_pmo_delegation: boolean; reasons: string[];
  amount_over: number | null; schedule_over_days: number | null;
  pmo_max_amount: number | null; pmo_max_schedule_days: number | null;
}
export function delegationCalc(
  cfg: SteeringSettings,
  input: { kind: string; amount?: number | null; schedule_delta_days?: number | null; central_limit?: number | null },
  authorityMatrix?: AuthorityMatrix,
): DelegationCalc {
  // Authority & Tolerance Matrix (12705): when enabled its per-kind row is
  // the tolerance; the global delegation limits below remain the fallback.
  if (authorityMatrix?.enabled) {
    const a = resolveAuthority(authorityMatrix, input);
    return { exceeds_pmo_delegation: a.route === "steering_committee", reasons: a.reasons,
      amount_over: a.amount_over, schedule_over_days: a.schedule_over_days,
      pmo_max_amount: a.max_amount, pmo_max_schedule_days: a.max_schedule_days };
  }
  const d = cfg.delegation;
  let maxAmount = d.pmo_max_amount;
  if (input.central_limit != null) maxAmount = maxAmount == null ? input.central_limit : Math.min(maxAmount, input.central_limit);
  const tol = 1 + (d.tolerance_pct ?? 0) / 100;
  const reasons: string[] = [];
  if (d.kinds_always_committee.includes(input.kind)) reasons.push("kind_always_committee");
  if (input.amount != null && maxAmount != null && input.amount > maxAmount * tol) reasons.push("amount_over_pmo_limit");
  if (input.schedule_delta_days != null && d.pmo_max_schedule_days != null
    && input.schedule_delta_days > d.pmo_max_schedule_days * tol) reasons.push("schedule_over_pmo_limit");
  return {
    exceeds_pmo_delegation: reasons.length > 0, reasons,
    amount_over: input.amount != null && maxAmount != null ? Math.max(input.amount - maxAmount, 0) : null,
    schedule_over_days: input.schedule_delta_days != null && d.pmo_max_schedule_days != null
      ? Math.max(input.schedule_delta_days - d.pmo_max_schedule_days, 0) : null,
    pmo_max_amount: maxAmount, pmo_max_schedule_days: d.pmo_max_schedule_days,
  };
}

export interface Member {
  user_id: string; role: MemberRole; status: "active" | "suspended" | "ended";
  term_start: string; term_end: string | null;
  alternate_user_id?: string | null; alternate_max_amount?: number | null;
  delegate_user_id?: string | null; delegate_from?: string | null; delegate_to?: string | null;
  delegate_max_amount?: number | null; delegate_kinds?: string[];
  delegation_revoked_at?: string | null;
  coi_declared_at?: string | null;
}
const day = (iso: string) => iso.slice(0, 10);
function membershipActive(m: Member, today: string): boolean {
  return m.status === "active" && day(m.term_start) <= day(today) && (m.term_end === null || day(m.term_end) >= day(today));
}
function membershipExpired(m: Member, today: string): boolean {
  return m.term_end !== null && day(m.term_end) < day(today);
}
function roleVotes(role: MemberRole, cfg: SteeringSettings): boolean {
  if (role === "chair" || role === "vice_chair" || role === "member") return true;
  if (role === "sponsor") return cfg.sponsor_votes;
  if (role === "pmo_secretary") return cfg.secretary_votes;
  return false;
}
export interface VoteEligibility { ok: boolean; seat_user_id: string | null; via: "self" | "alternate" | "delegate" | null; error: string | null }
export function voteEligibility(
  members: Member[], voterId: string, cfg: SteeringSettings, today: string, coiDeclared: boolean,
  subject?: { presenter_id?: string; amount?: number | null; kind?: string; choice?: VoteChoice; deadline?: string | null; now?: string; note?: string },
): VoteEligibility {
  if (subject?.deadline && subject.now && subject.now > subject.deadline) {
    return { ok: false, seat_user_id: null, via: null, error: "voting_deadline_passed" };
  }
  if (cfg.coi_structural_block && subject?.presenter_id === voterId
    && subject.choice && subject.choice !== "recuse" && subject.choice !== "abstain") {
    return { ok: false, seat_user_id: null, via: null, error: "structural_conflict_presenter_cannot_vote" };
  }
  const isVeto = subject?.choice === "veto";
  if (isVeto && !cfg.veto_enabled) return { ok: false, seat_user_id: null, via: null, error: "veto_disabled" };
  if (isVeto && cfg.veto_requires_note && !(subject?.note ?? "").trim()) {
    return { ok: false, seat_user_id: null, via: null, error: "veto_note_required" };
  }
  const own = members.find((m) => m.user_id === voterId);
  if (own && (roleVotes(own.role, cfg) || (isVeto && cfg.veto_roles.includes(own.role)))) {
    if (!membershipActive(own, today)) return { ok: false, seat_user_id: null, via: null, error: membershipExpired(own, today) ? "membership_expired" : "membership_inactive" };
    if (isVeto && !cfg.veto_roles.includes(own.role)) return { ok: false, seat_user_id: null, via: null, error: "veto_role_not_allowed" };
    if (cfg.require_coi_declaration && !coiDeclared && !own.coi_declared_at && subject?.choice !== "recuse") {
      return { ok: false, seat_user_id: null, via: null, error: "coi_declaration_required" };
    }
    return { ok: true, seat_user_id: own.user_id, via: "self", error: null };
  }
  for (const m of members) {
    if (!(roleVotes(m.role, cfg) || (isVeto && cfg.veto_roles.includes(m.role))) || !membershipActive(m, today)) continue;
    if (cfg.allow_alternate && m.alternate_user_id === voterId) {
      if (isVeto && !cfg.veto_delegable) return { ok: false, seat_user_id: null, via: null, error: "veto_not_delegable" };
      if (isVeto && !cfg.veto_roles.includes(m.role)) return { ok: false, seat_user_id: null, via: null, error: "veto_role_not_allowed" };
      if (m.alternate_max_amount != null && subject?.amount != null && subject.amount > m.alternate_max_amount) {
        return { ok: false, seat_user_id: null, via: null, error: "alternate_over_value_cap" };
      }
      return { ok: true, seat_user_id: m.user_id, via: "alternate", error: null };
    }
    if (cfg.allow_delegation && m.delegate_user_id === voterId && !m.delegation_revoked_at
      && m.delegate_from && m.delegate_to
      && day(m.delegate_from) <= day(today) && day(m.delegate_to) >= day(today)) {
      if (isVeto && !cfg.veto_delegable) return { ok: false, seat_user_id: null, via: null, error: "veto_not_delegable" };
      if (isVeto && !cfg.veto_roles.includes(m.role)) return { ok: false, seat_user_id: null, via: null, error: "veto_role_not_allowed" };
      if (m.delegate_max_amount != null && subject?.amount != null && subject.amount > m.delegate_max_amount) {
        return { ok: false, seat_user_id: null, via: null, error: "delegate_over_value_cap" };
      }
      if (m.delegate_kinds?.length && subject?.kind && !m.delegate_kinds.includes(subject.kind)) {
        return { ok: false, seat_user_id: null, via: null, error: "delegate_kind_not_allowed" };
      }
      return { ok: true, seat_user_id: m.user_id, via: "delegate", error: null };
    }
  }
  if (own) return { ok: false, seat_user_id: null, via: null, error: "role_cannot_vote" };
  return { ok: false, seat_user_id: null, via: null, error: "not_a_voting_member" };
}

export interface CastVote { seat_user_id: string; voter_id: string; choice: VoteChoice }
export interface Tally {
  seats_total: number; represented: number; approve: number; reject: number; veto: number;
  veto_active: boolean; veto_overridden: boolean; advice: number;
  abstain: number; recused: number; no_response: number; quorum_needed: number;
  quorum_met: boolean; chair_represented: boolean; chair_choice: VoteChoice | null;
  weighted_approve: number; weighted_reject: number;
}
export function tallyVotes(members: Member[], votes: CastVote[], cfg: SteeringSettings, today: string): Tally {
  const seats = members.filter((m) => (roleVotes(m.role, cfg)
    || (cfg.veto_enabled && cfg.veto_roles.includes(m.role))) && membershipActive(m, today));
  const seatIds = new Set(seats.map((m) => m.user_id));
  const chair = seats.find((m) => m.role === "chair");
  const bySeat = new Map<string, CastVote>();
  for (const v of votes) if (seatIds.has(v.seat_user_id)) bySeat.set(v.seat_user_id, v);
  const count = (c: VoteChoice) => [...bySeat.values()].filter((v) => v.choice === c).length;
  const represented = [...bySeat.values()].filter((v) => v.choice !== "recuse").length;
  const quorum_needed = Math.max(cfg.quorum_min, Math.ceil((seats.length * cfg.quorum_pct) / 100));
  const chairVote = chair ? bySeat.get(chair.user_id) : undefined;
  const chair_represented = !!chairVote && chairVote.choice !== "recuse";
  const weight = (v: CastVote) => (chair && v.seat_user_id === chair.user_id ? Math.max(1, cfg.chair_weight) : 1);
  const weighted = (c: VoteChoice) => [...bySeat.values()].filter((v) => v.choice === c)
    .reduce((sum, v) => sum + weight(v), 0);
  const veto = count("veto");
  const weighted_veto = weighted("veto");
  const veto_overridden = veto > 0 && cfg.veto_override_pct != null && weighted("approve") > 0
    && weighted("approve") * 100 >= cfg.veto_override_pct * (weighted("approve") + weighted("reject") + weighted_veto);
  return {
    seats_total: seats.length, represented,
    approve: count("approve"), reject: count("reject"), veto,
    veto_active: veto > 0 && !veto_overridden, veto_overridden, advice: count("advice"),
    abstain: count("abstain"), recused: count("recuse"),
    no_response: Math.max(seats.length - represented - count("recuse"), 0),
    quorum_needed, chair_represented, chair_choice: chairVote?.choice ?? null,
    weighted_approve: weighted("approve"), weighted_reject: weighted("reject"),
    quorum_met: represented >= quorum_needed && (!cfg.require_chair_for_quorum || chair_represented),
  };
}
/** The outcome the votes support; a tie stays undecided unless the chair
 *  tie-break is configured. No response is neither approval nor abstention. */
export function supportedOutcome(t: Tally, cfg: SteeringSettings = DEFAULT_STEERING_SETTINGS): DecisionOutcome | null {
  if (!t.quorum_met) return null;
  if (t.veto_active) return "rejected";
  if (t.weighted_approve > t.weighted_reject && t.approve > 0) return "approved";
  if (t.weighted_reject > t.weighted_approve && t.reject > 0) return "rejected";
  if (t.weighted_approve === t.weighted_reject && cfg.tie_break === "chair") {
    if (t.chair_choice === "approve" && t.approve > 0) return "approved";
    if (t.chair_choice === "reject" && t.reject > 0) return "rejected";
  }
  if (t.advice > 0) return "advice";
  return null;
}
export function decisionErrors(
  outcome: DecisionOutcome, t: Tally, conditions: unknown[],
  cfg: SteeringSettings = DEFAULT_STEERING_SETTINGS,
): string[] {
  const errors: string[] = [];
  const binding = outcome === "approved" || outcome === "approved_with_conditions" || outcome === "rejected";
  if (binding && !t.quorum_met) errors.push("quorum_not_met");
  if (!binding && cfg.nonbinding_requires_quorum && !t.quorum_met) errors.push("quorum_not_met");
  if (!binding && t.represented < cfg.nonbinding_min_represented) errors.push("nonbinding_min_represented_not_met");
  const supported = supportedOutcome(t, cfg);
  if ((outcome === "approved" || outcome === "approved_with_conditions") && t.veto_active) {
    errors.push("veto_blocks_approval");
  }
  if (outcome === "approved" || outcome === "approved_with_conditions") {
    if (supported !== "approved") errors.push("votes_do_not_support_approval");
  } else if (outcome === "rejected") {
    if (supported !== "rejected") errors.push("votes_do_not_support_rejection");
  } else if (outcome === "advice" && t.advice === 0 && t.approve === 0) {
    errors.push("advice_needs_advice_votes");
  }
  if (outcome === "approved_with_conditions" && conditions.length === 0) errors.push("conditions_required");
  if (conditions.length > 0 && outcome !== "approved_with_conditions" && outcome !== "approved") {
    errors.push("actions_only_on_approval");
  }
  return errors;
}
/** The presenter-chair never approves alone; break-glass needs a second approver. */
export function selfApprovalError(
  cfg: SteeringSettings,
  input: { decider_id: string; presenter_id: string; outcome: DecisionOutcome; second_approver_id?: string | null },
): string | null {
  if (!cfg.prevent_self_approval) return null;
  if (input.decider_id !== input.presenter_id) return null;
  if (input.outcome !== "approved" && input.outcome !== "approved_with_conditions") return null;
  if (!input.second_approver_id || input.second_approver_id === input.decider_id
    || input.second_approver_id === input.presenter_id) return "self_approval_forbidden";
  return null;
}

export interface EvidenceItem { kind: EvidenceKind; ref: string; version_label: string; sha256: string; status?: string }
const SHA256_RE = /^[0-9a-f]{64}$/;
export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
export function evidencePackFingerprint(items: EvidenceItem[]): string {
  const lines = items.filter((i) => (i.status ?? "current") === "current")
    .map((i) => `${i.kind}|${i.ref}|${i.version_label}|${i.sha256.toLowerCase()}`).sort((a, b) => a.localeCompare(b));
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}
export function verifyEvidencePack(items: EvidenceItem[], expectedPackSha256: string): boolean {
  return SHA256_RE.test(expectedPackSha256) && evidencePackFingerprint(items) === expectedPackSha256.toLowerCase();
}
export function decisionFingerprint(input: { submission_id: string; outcome: DecisionOutcome; rationale: string; pack_sha256: string; votes: CastVote[] }): string {
  const votes = input.votes.map((v) => `${v.seat_user_id}:${v.voter_id}:${v.choice}`).sort((a, b) => a.localeCompare(b)).join(",");
  return createHash("sha256").update([input.submission_id, input.outcome, input.rationale.trim(), input.pack_sha256, votes].join("\n")).digest("hex");
}
export function minutesFingerprint(decisionSha256: string, minutesText: string): string {
  return createHash("sha256").update(`${decisionSha256}\n${minutesText.trim()}`).digest("hex");
}
/** One external effect, one key: decision_id + effect_kind. */
export function effectKey(decisionId: string, effectKind: string): string {
  return `${decisionId}:${effectKind}`;
}
export function conditionEffectKind(kind: string, index: number): string {
  return `pmis_task:${kind}:${index}`;
}
/** Hash-chained event register: tampering with a detail breaks verification. */
export interface ChainEvent {
  seq: number; submission_id: string; event: string; actor_id: string | null;
  detail: unknown; created_at: string; prev_hash: string; event_hash: string;
}
export function eventHash(e: Omit<ChainEvent, "event_hash">): string {
  return sha256Text([e.prev_hash, String(e.seq), e.submission_id, e.event,
    e.actor_id ?? "", JSON.stringify(e.detail), e.created_at].join("|"));
}
export function verifyEventChain(events: ChainEvent[]): boolean {
  let prev = "0".repeat(64);
  for (const e of [...events].sort((x, y) => x.seq - y.seq)) {
    if (e.prev_hash !== prev) return false;
    // SQL stores detail as jsonb text; the pure check re-hashes the canonical
    // detail the caller supplies, so a tampered detail fails here too.
    if (eventHash(e) !== e.event_hash) return false;
    prev = e.event_hash;
  }
  return true;
}
/** Chain stage after a review act. Advice returns to the presenter as a
 *  recommendation; it never advances as a pass. */
export function nextStage(stage: string, act: "pass" | "return" | "advice", cfg: SteeringSettings): string {
  if (act === "return" || act === "advice") return "returned";
  if (stage === "pmo_review") return cfg.require_sponsor_review ? "sponsor_review" : "committee";
  if (stage === "sponsor_review") return "committee";
  return stage;
}
export function initialStage(cfg: SteeringSettings, exceedsDelegation = true): string {
  if (!exceedsDelegation) return "within_delegation";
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
/** What the tick does with an expired round, from the frozen settings. */
export function undecidedAction(
  cfg: SteeringSettings, round: number,
): "re_present" | "escalate" | "stay_undecided" {
  if (!cfg.automation.auto_close_round) return "stay_undecided";
  if (cfg.on_undecided === "re_present" && cfg.automation.auto_re_present && round < cfg.max_voting_rounds) {
    return "re_present";
  }
  if (cfg.automation.auto_escalate) return "escalate";
  return "stay_undecided";
}
export function outcomeBinding(outcome: DecisionOutcome): boolean {
  return outcome === "approved" || outcome === "approved_with_conditions" || outcome === "rejected";
}
/** Responses are registered and notified only: no quorum, no activation. */
export function responseActivates(kind: ResponseKind): boolean {
  void kind;
  return false;
}
export interface Completeness { evidence_pinned: boolean; deviation_summary: boolean; risks: boolean; options: boolean; recommendation: boolean }
export function completenessDeficiencies(
  c: Completeness, required?: Partial<CompletenessSettings> | null,
): string[] {
  return COMPLETENESS_FIELDS.filter((k) => required?.[k] !== false && !c[k]);
}
/** Disabling the committee (row or settings switch) mid-round stops voting
 *  and deciding at once; the SQL vote/decide doors enforce the same check. */
export function votingBlockedError(
  cfg: Pick<SteeringSettings, "enabled">, committeeEnabled: boolean,
): "committee_disabled" | null {
  return committeeEnabled && cfg.enabled ? null : "committee_disabled";
}

/** Bridge settings that would contradict the contract are refused, never
 * silently applied: a required meeting, a wider external payload, an unknown
 * provider, or an out-of-range duration/retry window. */
export function connectBridgeErrors(b: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if ((b as Record<string, unknown>).meeting_required === true) errors.push("meeting_must_stay_optional");
  if (b.alert_payload !== undefined && b.alert_payload !== "alert_link_only") errors.push("alert_payload_must_be_alert_link_only");
  if (b.default_provider !== undefined && !["none", "zoom", "google_meet", "teams", "other"].includes(String(b.default_provider)))
    errors.push("unknown_meeting_provider");
  if (b.meeting_duration_minutes !== undefined
      && (!Number.isInteger(b.meeting_duration_minutes) || (b.meeting_duration_minutes as number) < 5 || (b.meeting_duration_minutes as number) > 1440))
    errors.push("meeting_duration_out_of_range");
  if (b.alert_channels !== undefined && (!Array.isArray(b.alert_channels)
      || b.alert_channels.some((c) => !["webhook", "email", "chat", "whatsapp", "sms", "telegram", "custom"].includes(String(c)))))
    errors.push("unknown_alert_channel");
  if (b.alert_events !== undefined && (!Array.isArray(b.alert_events)
      || b.alert_events.some((e) => !["steering_decision", "steering_decision_suspended"].includes(String(e)))))
    errors.push("unknown_alert_event");
  if (b.alert_retry_days !== undefined
      && (!Number.isInteger(b.alert_retry_days) || (b.alert_retry_days as number) < 0 || (b.alert_retry_days as number) > 90))
    errors.push("alert_retry_days_out_of_range");
  return errors;
}
/** Voting and deciding never require the formal meeting: absent, cancelled
 * or finished, the quorum round proceeds on the committee screen. */
export function voteWithoutMeeting(cfg: SteeringSettings): boolean {
  return cfg.connect_bridge.meeting_required === false;
}
export interface MeetingParticipant { user_id: string; role: "required" | "optional" }
/** Exactly the entitled circle sits in the formal meeting: active members in
 * term, the presenter, and alternates/delegates of voting seats. Scheduling
 * can never widen who can read the decision file. */
export function bridgeMeetingParticipants(
  members: Member[], presenterId: string, cfg: SteeringSettings, today: string, organizerId: string,
): MeetingParticipant[] {
  const b = cfg.connect_bridge;
  const byId = new Map<string, MeetingParticipant>();
  const add = (user_id: string, role: MeetingParticipant["role"]) => {
    if (!user_id || user_id === organizerId) return;
    const cur = byId.get(user_id);
    if (!cur || (cur.role === "optional" && role === "required")) byId.set(user_id, { user_id, role });
  };
  for (const m of members) {
    if (!membershipActive(m, today)) continue;
    if (m.role === "chair" || m.role === "vice_chair" || m.role === "member" || m.role === "pmo_secretary") add(m.user_id, "required");
    else if (m.role === "sponsor" && b.invite_sponsor) add(m.user_id, "required");
    else if (m.role === "observer" && b.invite_observers) add(m.user_id, "optional");
    else if (m.role === "presenter" && b.invite_presenter) add(m.user_id, "required");
    if (b.invite_alternates_delegates && (m.role === "chair" || m.role === "vice_chair" || m.role === "member")) {
      if (m.alternate_user_id) add(m.alternate_user_id, "optional");
      if (m.delegate_user_id && m.delegate_from && m.delegate_to
          && day(m.delegate_from) <= day(today) && day(m.delegate_to) >= day(today))
        add(m.delegate_user_id, "optional");
    }
  }
  if (b.invite_presenter) add(presenterId, "required");
  return [...byId.values()].sort((x, y) => x.role.localeCompare(y.role) || x.user_id.localeCompare(y.user_id));
}
/** Meeting minutes are evidence only: they never count in quorum, never
 * approve, and never create a decision or a task. */
export function minutesEvidenceEffect(): {
  evidence_only: true; counts_in_quorum: false; approval: false;
  creates_decision: false; creates_task: false;
} {
  return { evidence_only: true, counts_in_quorum: false, approval: false, creates_decision: false, creates_task: false };
}
/** The external decision alert: alert + link only. No rationale, minutes,
 * evidence, amount or recipient leaves the system through any channel. */
export function decisionAlertPayload(input: {
  decision_id: string; submission_id: string; committee_id: string;
  outcome: string; title: string; at: string;
}): Record<string, unknown> {
  return {
    event: "steering_decision",
    title: `Steering committee decision: ${input.title} (${input.outcome})`.slice(0, 300),
    outcome: input.outcome, decision_id: input.decision_id,
    submission_id: input.submission_id, committee_id: input.committee_id,
    link: `/pmo/steering-committee?submission=${input.submission_id}&decision=${input.decision_id}`,
    at: input.at, alert_only: true,
    // The one dedup identity across every program: a consumer that already
    // delivered under this key never emits the decision again.
    dedupe_key: `steering_decision:${input.decision_id}`,
  };
}

/**
 * The one decision reference (decision 429): 'SC-' + the decision id, derived
 * in the database as steering_decisions.decision_ref. Downstream readers
 * (committee-policy report, project links, condition tasks) read this exact
 * reference; nobody mints a second number or types one by hand.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function decisionReference(decisionId: string): string {
  if (!UUID_RE.test(decisionId)) throw new Error("decision id is a uuid");
  return `SC-${decisionId.toLowerCase()}`;
}
export function parseDecisionReference(ref: string): string | null {
  const m = /^SC-([0-9a-f-]{36})$/i.exec((ref ?? "").trim());
  const id = m?.[1];
  return id && UUID_RE.test(id) ? id.toLowerCase() : null;
}
/** Conditions become exactly one task each: the effect key is the dedupe door. */
export function conditionTaskKeys(decisionId: string, conditionCount: number): string[] {
  if (!Number.isInteger(conditionCount) || conditionCount < 0) throw new Error("condition count");
  return Array.from({ length: conditionCount }, (_, i) => `${decisionReference(decisionId)}:${conditionEffectKind("condition", i)}`);
}

