/**
 * Authority & Tolerance Matrix (migration 12705): one settings-engine key
 * (governance.authority_matrix) defines, per decision kind, who approves,
 * who recommends, who is notified, and the financial/time tolerance inside
 * which PMO may decide without the steering committee. Pure rules shared by
 * pmo-governance (decision register enforcement) and steering-committee
 * delegation routing; delegations (absence delegation, #4376) never widen a
 * row: a delegate acts inside the delegator's row limits, enforced by the
 * existing delegation caps. Off by default; while off nothing changes.
 */
export const AUTHORITY_DECISION_KINDS = [
  "business_case", "charter", "plan", "report", "risk", "change",
  "gate", "gate_pmbok", "gate_prince2", "waiver", "reprioritization",
  "investment", "document", "other",
] as const;
type AuthorityDecisionKind = (typeof AUTHORITY_DECISION_KINDS)[number];

interface AuthorityMatrixRow {
  kind: AuthorityDecisionKind;
  /** Roles that may approve inside tolerance (PMO route). */
  approver_roles: string[];
  /** Roles whose recommendation is recorded before approval. */
  recommender_roles: string[];
  /** Roles notified of the decision and of any escalation. */
  notify_roles: string[];
  /** Financial tolerance: PMO may approve up to this amount; null = no PMO limit set (committee). */
  max_amount: number | null;
  currency: string | null;
  /** Time tolerance: PMO may approve schedule movement up to these days; null = committee. */
  max_schedule_days: number | null;
  /** Percentage headroom applied to both tolerances before escalation. */
  tolerance_pct: number;
  /** Always steering committee, whatever the amount or days. */
  always_committee: boolean;
}
export interface AuthorityMatrix { enabled: boolean; rows: AuthorityMatrixRow[] }

/** PMO-13: every role carries its source — committee:<member role> or
 * system:<system role code>. Legacy bare codes are normalised on read:
 * committee member roles gain committee:, pmo_manager becomes the real
 * system role PMO_MANAGER. Unknown codes are refused by
 * authorityMatrixErrors with their row kind. */
export const COMMITTEE_MEMBER_ROLES = ["chair", "vice_chair", "member", "sponsor", "pmo_secretary", "presenter", "observer"] as const;
export const SYSTEM_ROLE_CODES = ["PMO_MANAGER", "SYSTEM_ADMIN", "PROJECT_MANAGER", "PROGRAMME_MANAGER"] as const;
export function normalizeAuthorityRole(role: string): string {
  const r = role.trim();
  if (r.startsWith("committee:") || r.startsWith("system:")) return r;
  if ((COMMITTEE_MEMBER_ROLES as readonly string[]).includes(r)) return `committee:${r}`;
  if (r === "pmo_manager") return "system:PMO_MANAGER";
  if ((SYSTEM_ROLE_CODES as readonly string[]).includes(r)) return `system:${r}`;
  return r;
}
export function authorityRoleKnown(role: string): boolean {
  const r = normalizeAuthorityRole(role);
  if (r.startsWith("committee:")) return (COMMITTEE_MEMBER_ROLES as readonly string[]).includes(r.slice(10));
  if (r.startsWith("system:")) return (SYSTEM_ROLE_CODES as readonly string[]).includes(r.slice(7));
  return false;
}
const normRoles = (roles: string[]): string[] => [...new Set(roles.map(normalizeAuthorityRole))];

const row = (kind: AuthorityDecisionKind, over: Partial<AuthorityMatrixRow> = {}): AuthorityMatrixRow => ({
  kind, approver_roles: ["system:PMO_MANAGER"], recommender_roles: ["committee:pmo_secretary"],
  notify_roles: ["committee:sponsor", "committee:pmo_secretary"], max_amount: null, currency: null,
  max_schedule_days: 14, tolerance_pct: 0, always_committee: false, ...over,
});
export const DEFAULT_AUTHORITY_MATRIX: AuthorityMatrix = {
  enabled: false,
  rows: AUTHORITY_DECISION_KINDS.map((k) => row(k,
    k === "gate_pmbok" || k === "gate_prince2" || k === "gate"
      ? { always_committee: true, approver_roles: ["committee:chair"], max_schedule_days: null }
      : {})),
};

export function authorityMatrixErrors(m: AuthorityMatrix): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of m.rows) {
    if (!AUTHORITY_DECISION_KINDS.includes(r.kind)) errors.push(`unknown_kind:${r.kind}`);
    if (seen.has(r.kind)) errors.push(`duplicate_kind:${r.kind}`);
    seen.add(r.kind);
    if (!r.approver_roles.length) errors.push(`approver_required:${r.kind}`);
    for (const role of [...r.approver_roles, ...r.recommender_roles, ...r.notify_roles]) {
      if (!authorityRoleKnown(role)) errors.push(`unknown_role:${r.kind}:${role}`);
    }
    if (r.max_amount != null && !(r.max_amount >= 0)) errors.push(`max_amount_invalid:${r.kind}`);
    if (r.max_amount != null && !r.currency) errors.push(`currency_required:${r.kind}`);
    if (r.max_schedule_days != null && !(r.max_schedule_days >= 0)) errors.push(`max_schedule_days_invalid:${r.kind}`);
    if (!(r.tolerance_pct >= 0 && r.tolerance_pct <= 100)) errors.push(`tolerance_pct_invalid:${r.kind}`);
  }
  for (const k of AUTHORITY_DECISION_KINDS) if (!seen.has(k)) errors.push(`missing_kind:${k}`);
  return errors;
}

/** Stored value merged over defaults row by row, so a partial save never drops a kind. */
export function mergeAuthorityMatrix(stored: Partial<AuthorityMatrix> | null | undefined): AuthorityMatrix {
  const byKind = new Map<AuthorityDecisionKind, AuthorityMatrixRow>();
  for (const r of stored?.rows ?? []) if (!byKind.has(r.kind)) byKind.set(r.kind, r);
  return {
    enabled: stored?.enabled === true,
    rows: DEFAULT_AUTHORITY_MATRIX.rows.map((d) => {
      const merged = { ...d, ...(byKind.get(d.kind) ?? {}), kind: d.kind };
      return { ...merged, approver_roles: normRoles(merged.approver_roles),
        recommender_roles: normRoles(merged.recommender_roles), notify_roles: normRoles(merged.notify_roles) };
    }),
  };
}

export interface AuthorityResolution {
  kind: string; enabled: boolean; route: "pmo" | "steering_committee";
  within_tolerance: boolean; reasons: string[];
  approver_roles: string[]; recommender_roles: string[]; notify_roles: string[];
  max_amount: number | null; currency: string | null; max_schedule_days: number | null;
  amount_over: number | null; schedule_over_days: number | null;
}
export function resolveAuthority(
  matrix: AuthorityMatrix,
  input: { kind: string; amount?: number | null; currency?: string | null; schedule_delta_days?: number | null },
): AuthorityResolution {
  const r = matrix.rows.find((x) => x.kind === input.kind)
    ?? row("other", { always_committee: true, approver_roles: ["committee:chair"] });
  const base = {
    kind: input.kind, enabled: matrix.enabled, approver_roles: r.approver_roles,
    recommender_roles: r.recommender_roles, notify_roles: r.notify_roles,
    max_amount: r.max_amount, currency: r.currency, max_schedule_days: r.max_schedule_days,
    amount_over: null as number | null, schedule_over_days: null as number | null,
  };
  if (!matrix.enabled) return { ...base, route: "pmo", within_tolerance: true, reasons: ["matrix_disabled"] };
  const tol = 1 + r.tolerance_pct / 100;
  const reasons: string[] = [];
  if (r.always_committee) reasons.push("kind_always_committee");
  if (input.amount != null) {
    if (r.max_amount == null) reasons.push("no_pmo_financial_tolerance");
    else if (input.currency && r.currency && input.currency !== r.currency) reasons.push("currency_mismatch");
    else if (input.amount > r.max_amount * tol) {
      reasons.push("amount_over_tolerance");
      base.amount_over = Math.round((input.amount - r.max_amount) * 100) / 100;
    }
  }
  if (input.schedule_delta_days != null) {
    if (r.max_schedule_days == null) reasons.push("no_pmo_time_tolerance");
    else if (input.schedule_delta_days > r.max_schedule_days * tol) {
      reasons.push("schedule_over_tolerance");
      base.schedule_over_days = input.schedule_delta_days - r.max_schedule_days;
    }
  }
  const within = reasons.length === 0;
  return { ...base, route: within ? "pmo" : "steering_committee", within_tolerance: within, reasons };
}

interface ChangeAuthorityResolution extends AuthorityResolution {
  /** Inside the L2 limit the CCB decides; outside it steering must approve. */
  change_route: "l2" | "steering";
  l2_limit: number | null;
  can_execute: false;
}

/**
 * Change-control authority (999695): the authority_matrix 'change' row and
 * the approvals.limits level-2 (L2) cap both bind, the tighter wins. Inside
 * the limit the CCB decides; outside it a steering submission linked to the
 * change record must approve before the change can be approved. Mirrors
 * cc_authority_eval / pmo_change_authority_eval in the database (999695,
 * folded from duplicate #4447 into survivor #4444), which is the enforcement.
 */
export function resolveChangeAuthority(
  matrix: AuthorityMatrix,
  input: { amount?: number | null; currency?: string | null; schedule_delta_days?: number | null; l2_limit?: number | null },
): ChangeAuthorityResolution {
  const base = resolveAuthority(matrix, { kind: "change", ...input });
  // A disabled matrix alone never escalates; an L2 cap still binds.
  const reasons = base.reasons.filter((r) => r !== "matrix_disabled");
  const l2 = input.l2_limit ?? null;
  if (l2 != null && input.amount != null && input.amount > l2
      && !reasons.includes("amount_over_tolerance")) {
    reasons.push("amount_over_l2_limit");
  }
  if (l2 != null && input.amount != null && base.max_amount == null && matrix.enabled
      && reasons.includes("no_pmo_financial_tolerance") && input.amount <= l2) {
    // An L2 cap exists and the amount is inside it: the matrix row alone
    // having no PMO tolerance does not escalate past a satisfied L2 cap.
    reasons.splice(reasons.indexOf("no_pmo_financial_tolerance"), 1);
  }
  const within = reasons.length === 0;
  return {
    ...base, reasons, within_tolerance: within,
    route: within ? "pmo" : "steering_committee",
    change_route: within ? "l2" : "steering", l2_limit: l2, can_execute: false,
  };
}
