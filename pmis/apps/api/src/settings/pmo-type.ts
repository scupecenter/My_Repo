/**
 * PMO-13 (decision PMO-D01): the PMO type setting. The canonical definition every PMO item reads
 * (PMO-01/PMO-02/PMO-03 and the rest): the four types, the default, and the governance behavior of each type.
 *
 * The type is a SETTING, not a feature switch. All features and all settings are available in every type —
 * the type changes GOVERNANCE BEHAVIOR ONLY (who approves, whether compliance is mandatory, whether the
 * office manages directly), never the feature set. The type starts in `controlling`, is switchable at any
 * time, and switching loses no feature or setting. The database mirror of this table is pmo_governance()
 * (migration 9629); the API test proves the two agree on all four types. Nothing here gates a feature or
 * a setting by type: gates_features and gates_settings are false for every type, by definition.
 */

export const PMO_TYPES = ["supportive", "controlling", "directive", "strategic"] as const;
export type PmoType = (typeof PMO_TYPES)[number];

/** The global settings key that holds the type (the `settings` table, global layer). */
export const PMO_TYPE_KEY = "pmo.type";

/** The type a fresh system starts in. */
export const PMO_TYPE_DEFAULT: PmoType = "controlling";

/** Who approves: the project itself, the PMO, the PMO deciding outright, or the portfolio board. */
export type PmoApprovalRouting = "project" | "pmo_approval" | "pmo_decides" | "portfolio_board";

/** Who holds the decision rights for the type. */
export type PmoDecisionRights = "project" | "pmo" | "portfolio_board";

export interface PmoGovernance {
  type: PmoType;
  approval_routing: PmoApprovalRouting;
  compliance_mandatory: boolean;
  direct_management: boolean;
  decision_rights: PmoDecisionRights;
  /** Always false: no type ever hides a feature. */
  gates_features: false;
  /** Always false: no type ever hides a setting. */
  gates_settings: false;
}

/**
 * The governance behavior of each type. Supportive advises (the project approves, compliance is guidance,
 * the office does not manage directly); Controlling approves (the PMO approves, compliance is mandatory);
 * Directive decides and manages directly (the PMO decides, compliance is mandatory, the office manages);
 * Strategic oversees the portfolio (the portfolio board approves, compliance is mandatory, the office does
 * not manage directly).
 */
export const PMO_GOVERNANCE: Record<PmoType, PmoGovernance> = {
  supportive: {
    type: "supportive",
    approval_routing: "project",
    compliance_mandatory: false,
    direct_management: false,
    decision_rights: "project",
    gates_features: false,
    gates_settings: false,
  },
  controlling: {
    type: "controlling",
    approval_routing: "pmo_approval",
    compliance_mandatory: true,
    direct_management: false,
    decision_rights: "pmo",
    gates_features: false,
    gates_settings: false,
  },
  directive: {
    type: "directive",
    approval_routing: "pmo_decides",
    compliance_mandatory: true,
    direct_management: true,
    decision_rights: "pmo",
    gates_features: false,
    gates_settings: false,
  },
  strategic: {
    type: "strategic",
    approval_routing: "portfolio_board",
    compliance_mandatory: true,
    direct_management: false,
    decision_rights: "portfolio_board",
    gates_features: false,
    gates_settings: false,
  },
};

/** The governance behavior of one type. */
export function pmoGovernance(type: PmoType): PmoGovernance {
  return PMO_GOVERNANCE[type];
}

export function isPmoType(value: unknown): value is PmoType {
  return typeof value === "string" && (PMO_TYPES as readonly string[]).includes(value);
}

/** Approver roles in rank order (the financial delegation bands use the same four). */
export const PMO_APPROVER_ROLES = ["project_manager", "programme_manager", "pmo", "portfolio_board"] as const;
export type PmoApproverRole = (typeof PMO_APPROVER_ROLES)[number];

/** The role a type routes approval to (mirror of pmo_approver_role in migration 9629). */
export const PMO_APPROVER_ROLE: Record<PmoType, PmoApproverRole> = {
  supportive: "programme_manager",
  controlling: "pmo",
  directive: "pmo",
  strategic: "portfolio_board",
};

export interface PmoCanApprove {
  type: PmoType;
  approval_routing: PmoApprovalRouting;
  actor_role: string;
  can_approve: boolean;
  required_role: PmoApproverRole;
  compliance_mandatory: boolean;
  direct_management: boolean;
  fallback_used: boolean;
  second_approver_required: boolean;
  reason_code: "ok" | "routing" | "unknown_role" | "above_band" | "currency_mismatch" | "invalid";
}

export interface PmoDelegationLimits {
  enabled: boolean;
  financial_delegation: {
    enabled: boolean;
    currency: string;
    bands: Record<PmoApproverRole, number>;
    require_second_approver_above: number | null;
  };
}

/**
 * Behavioral can_approve (mirror of pmo_can_approve): routing by type, then the financial
 * delegation band when an amount is given and enforcement is on. A System Admin is always
 * admitted and reported as the fallback. The database door is the authority; this mirror
 * lets the web show the same answer without a round trip.
 */
export function pmoCanApprove(
  type: PmoType,
  actorRole: string,
  amount?: number | null,
  currency?: string | null,
  limits?: PmoDelegationLimits | null,
): PmoCanApprove {
  const gov = PMO_GOVERNANCE[type];
  const routeRole = PMO_APPROVER_ROLE[type];
  const base = {
    type,
    approval_routing: gov.approval_routing,
    actor_role: actorRole,
    required_role: routeRole,
    compliance_mandatory: gov.compliance_mandatory,
    direct_management: gov.direct_management,
    fallback_used: actorRole === "system_admin",
    second_approver_required: false,
  };
  const rank = (r: string) => (r === "system_admin" ? 99 : PMO_APPROVER_ROLES.indexOf(r as PmoApproverRole));
  if (rank(actorRole) < 0) return { ...base, can_approve: false, reason_code: "unknown_role" };
  if (rank(actorRole) < rank(routeRole)) return { ...base, can_approve: false, reason_code: "routing" };
  const fd = limits?.financial_delegation;
  if (amount === undefined || amount === null || !limits?.enabled || !fd?.enabled) {
    return { ...base, can_approve: true, reason_code: "ok" };
  }
  if (currency && currency.toUpperCase() !== fd.currency) {
    return { ...base, can_approve: false, required_role: "portfolio_board", reason_code: "currency_mismatch" };
  }
  const bandRole = actorRole === "system_admin" ? "portfolio_board" : (actorRole as PmoApproverRole);
  const second = fd.require_second_approver_above !== null && amount > fd.require_second_approver_above;
  if (amount <= (fd.bands[bandRole] ?? 0)) {
    return { ...base, can_approve: true, second_approver_required: second, reason_code: "ok" };
  }
  const required = PMO_APPROVER_ROLES.find((r) => amount <= (fd.bands[r] ?? 0)) ?? "portfolio_board";
  return {
    ...base,
    can_approve: false,
    required_role: rank(required) > rank(routeRole) ? required : routeRole,
    second_approver_required: second,
    reason_code: "above_band",
  };
}

/** Mandatory compliance (mirror of pmo_compliance_check): supportive advises, the rest block. */
export function pmoCompliance(
  type: PmoType,
  checks: Array<{ code: string; passed: boolean }>,
  requiredChecks: string[] = [],
  settingsEnabled = false,
): { type: PmoType; mandatory: boolean; ok: boolean; failed: string[]; advisory_failed: string[] } {
  const mandatory = PMO_GOVERNANCE[type].compliance_mandatory;
  const failed = new Set<string>();
  if (settingsEnabled) {
    for (const code of requiredChecks) {
      if (!checks.some((c) => c.code === code && c.passed)) failed.add(code);
    }
  }
  for (const c of checks) if (!c.passed && c.code) failed.add(c.code);
  const list = [...failed];
  return {
    type,
    mandatory,
    ok: mandatory ? list.length === 0 : true,
    failed: list,
    advisory_failed: mandatory ? [] : list,
  };
}
