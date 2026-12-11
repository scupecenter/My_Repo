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
