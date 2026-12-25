/**
 * Optional Project Board (migration 99950) over the one steering_committees
 * table: a board is a committee with scope_kind='project', a project_id and
 * a parent_committee_id. Pure rules shared by the service pre-checks and the
 * acceptance test; the SQL guard/doors in 99950 enforce the same rules in
 * the database. Off by default (governance.project_board_enabled).
 */
export const BOARD_SCOPE_KINDS = ["global", "portfolio", "project", "party"] as const;
export type BoardScopeKind = (typeof BOARD_SCOPE_KINDS)[number];

/** The seven original steering roles, kept unchanged. */
export const STEERING_MEMBER_ROLES = [
  "chair", "vice_chair", "member", "sponsor", "pmo_secretary", "presenter", "observer",
] as const;
/** The three standard PRINCE2 project-board seats (99950). */
export const PROJECT_BOARD_SEATS = ["executive", "senior_user", "senior_supplier"] as const;
export type ProjectBoardSeat = (typeof PROJECT_BOARD_SEATS)[number];
export const ALL_MEMBER_ROLES = [...STEERING_MEMBER_ROLES, ...PROJECT_BOARD_SEATS] as const;

export const PROJECT_BOARD_EVENTS = [
  "project_board_created", "project_board_updated", "project_board_member_changed",
  "project_board_submission_escalated", "project_board_decision_referred", "project_board_disabled",
] as const;

export const ESCALATION_POLICIES = ["parent_steering", "pmo_then_parent", "manual"] as const;
export type EscalationPolicy = (typeof ESCALATION_POLICIES)[number];

export interface ProjectBoardSettings {
  enabled: boolean;
  default_escalation_policy: EscalationPolicy;
  required_for_high_value: boolean;
}
export const PROJECT_BOARD_DEFAULTS: ProjectBoardSettings = {
  enabled: false, default_escalation_policy: "parent_steering", required_for_high_value: false,
};

export interface BoardCommittee {
  id: string; scope_kind: BoardScopeKind; project_id?: string | null;
  project_code?: string | null; portfolio_id?: string | null; party_key?: string | null;
  parent_committee_id?: string | null; enabled: boolean;
}
export interface BoardMember { user_id: string; role: string; status?: string }

/** Scope consistency, mirroring the 99950 guard trigger. */
export function boardScopeErrors(c: BoardCommittee): string[] {
  const errors: string[] = [];
  // scope_kind defaults to "project" on the legacy committee table: a plain
  // committee is not a board. Only a board linked under a parent steering
  // committee must name its project (mirrors the 99950 guard trigger).
  if (c.scope_kind === "project" && c.parent_committee_id && !c.project_id && !c.project_code) {
    errors.push("project_board_needs_project");
  }
  if (c.scope_kind === "portfolio" && !c.portfolio_id) errors.push("portfolio_committee_needs_portfolio");
  if (c.scope_kind === "party" && !c.party_key) errors.push("party_committee_needs_party");
  if (c.parent_committee_id && c.parent_committee_id === c.id) errors.push("parent_is_self");
  return errors;
}

/** Cycle prevention over the parent chain, mirroring the 99950 guard. */
export function boardParentCycle(committees: BoardCommittee[], id: string, parentId: string | null): boolean {
  const byId = new Map(committees.map((c) => [c.id, c]));
  let cur: string | null = parentId;
  for (let depth = 0; cur && depth < 64; depth++) {
    if (cur === id) return true;
    cur = byId.get(cur)?.parent_committee_id ?? null;
  }
  return cur !== null;
}

/**
 * Seat validation before a board may be enabled: members are registered
 * users chosen by user_id only (project-role suggestion is optional
 * presentation filtering, never a second identity), at least one active
 * executive is required; senior_user, senior_supplier and the optional
 * pmo_secretary may be absent.
 */
export function boardSeatErrors(
  scopeKind: BoardScopeKind, enabled: boolean, members: BoardMember[], isBoard = true,
): string[] {
  const errors: string[] = [];
  for (const m of members) {
    if (!(ALL_MEMBER_ROLES as readonly string[]).includes(m.role)) errors.push(`unknown_role:${m.role}`);
    if (!m.user_id) errors.push("member_needs_user_id");
  }
  if (scopeKind === "project" && enabled && isBoard) {
    const executives = members.filter((m) => m.role === "executive" && (m.status ?? "active") === "active");
    if (executives.length < 1) errors.push("project_board_needs_executive");
  }
  return errors;
}

/** Optional suggestion filter: project members whose project role hints at a seat. */
export function suggestSeatCandidates<T extends { user_id: string; project_role?: string | null }>(
  candidates: T[], seat: ProjectBoardSeat,
): T[] {
  const hints: Record<ProjectBoardSeat, string[]> = {
    executive: ["sponsor", "executive", "owner", "director"],
    senior_user: ["user", "business", "operations", "beneficiary"],
    senior_supplier: ["supplier", "vendor", "contractor", "delivery"],
  };
  return candidates.filter((c) => hints[seat].some((h) => (c.project_role ?? "").toLowerCase().includes(h)));
}

export interface EscalationInput {
  settings: ProjectBoardSettings;
  /** Authority-matrix verdict for the submission kind/amount (4401). */
  withinAuthorityTolerance: boolean;
  ackOverdue: boolean;
  undecidedOrQuorumFailed: boolean;
  hasParentSteering: boolean;
}
export interface EscalationDecision { escalate: boolean; target: "parent_steering" | "pmo" | null; reasons: string[] }

/**
 * The four escalation rules: (1) over the authority-matrix tolerance,
 * (2) high-value board required, (3) acknowledgement overdue,
 * (4) undecided / quorum failed. While the board is off nothing escalates
 * through it; the existing steering escalation path is untouched.
 */
export function boardEscalation(input: EscalationInput): EscalationDecision {
  if (!input.settings.enabled) return { escalate: false, target: null, reasons: ["project_board_disabled"] };
  const reasons: string[] = [];
  if (!input.withinAuthorityTolerance) reasons.push("over_authority_tolerance");
  if (input.settings.required_for_high_value && !input.withinAuthorityTolerance) reasons.push("high_value_board_required");
  if (input.ackOverdue) reasons.push("ack_overdue");
  if (input.undecidedOrQuorumFailed) reasons.push("undecided_or_quorum_failed");
  if (reasons.length === 0) return { escalate: false, target: null, reasons: ["within_board_authority"] };
  if (input.settings.default_escalation_policy === "manual") return { escalate: false, target: null, reasons: [...reasons, "manual_policy"] };
  const target = input.settings.default_escalation_policy === "pmo_then_parent" && !input.hasParentSteering
    ? "pmo" : "parent_steering";
  return { escalate: true, target, reasons };
}

/** Echo guard: a board event re-emitted by a reacting flow is dropped. */
export function boardEventEchoSuppressed(subject: Record<string, unknown>): boolean {
  return subject.echo_source === "project_board";
}
export function boardEventDedupeKey(committeeId: string, event: string, fingerprint: string): string {
  return `project_board:${committeeId}:${event}:${fingerprint}`;
}

/** Zero-Code optional starter: applying it only enables the settings keys
 *  and pre-fills the three standard seats; it creates no parallel table. */
export const PROJECT_BOARD_ZERO_CODE_TEMPLATE = {
  id: "project-board-optional", optional: true,
  name_en: "Optional Project Board", name_ar: "مجلس مشروع اختياري",
  seats: [...PROJECT_BOARD_SEATS, "pmo_secretary"],
  settings: { "governance.project_board_enabled": true },
} as const;

/** PMO Copilot template: read / propose only, never approve or write. */
export const PROJECT_BOARD_COPILOT_TEMPLATE = {
  key: "project_board_brief", mode: "prepare", proposal_only: true,
  prompt_en: "Prepare a Project Board brief from the linked steering submissions. Read and propose only; writing, approving, executing and sending are forbidden.",
  prompt_ar: "حضّر موجز مجلس المشروع من ملفات اللجنة المرتبطة. قراءة واقتراح فقط؛ ممنوع الكتابة والاعتماد والتنفيذ والإرسال.",
} as const;

/** PMO Command Center badge: pending board submissions, 0 while off. */
export function commandCenterBadge(settings: ProjectBoardSettings, pendingBoardSubmissions: number): number {
  return settings.enabled ? pendingBoardSubmissions : 0;
}
