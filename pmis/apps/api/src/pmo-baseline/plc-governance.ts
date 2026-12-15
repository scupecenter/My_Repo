/**
 * PLC governance rules (PLC-063..068, carrier #3914). Pure: no database, no
 * writes. The stored settings (pmo.plc.governance, off by default) are the
 * only source of the responsibility matrix and the decision policy; the
 * assess door never accepts a matrix or a policy from the caller, so none
 * can be forged. A missing matrix row refuses closed, never a default
 * approver. Timeout escalates and never approves (PLC-068).
 */

export type PlcGovernanceScopeType =
  | "project"
  | "stage"
  | "gate"
  | "wbs_package"
  | "record_type";

export interface PlcResponsibilityRow {
  scope_type: PlcGovernanceScopeType;
  scope_ref: string;
  /** Exactly one accountable owner (PLC-063): a single id, never a list. */
  accountable: string;
  executor: string;
  reviewer: string;
  approver: string;
  consultant: string[];
  informed: string[];
  locked?: boolean;
}

export interface PlcGovernanceSettings {
  enabled: boolean;
  matrix: PlcResponsibilityRow[];
  decision: {
    quorum_min: number;
    majority_pct: number;
    veto_roles: string[];
    abstain_counts_toward_quorum: boolean;
    absence_effect: "escalate" | "alternate" | "block";
  };
  separation: {
    creator_cannot_approve: boolean;
    approver_cannot_execute: boolean;
    executor_cannot_verify: boolean;
    exception_requester_cannot_grant: boolean;
  };
  delegation: {
    allow_subdelegation: boolean;
    max_days: number;
    max_amount: number | null;
  };
  alternate: {
    activation: "manual" | "automatic" | "either";
    absence_hours: number;
  };
  revocation: { reassign_to: "accountable" | "alternate" | "committee" };
  escalation: {
    steps: { step: "reminder" | "alternate" | "higher" | "committee"; after_hours: number; reason: string }[];
  };
  /** Unified layers over the one decision quorum; absent = defaults. */
  layers?: PlcGovernanceLayerRule[];
}

export const PLC_GOVERNANCE_SETTINGS_DEFAULT: PlcGovernanceSettings = {
  enabled: false,
  matrix: [],
  decision: {
    quorum_min: 2,
    majority_pct: 50,
    veto_roles: ["accountable"],
    abstain_counts_toward_quorum: false,
    absence_effect: "escalate",
  },
  separation: {
    creator_cannot_approve: true,
    approver_cannot_execute: true,
    executor_cannot_verify: true,
    exception_requester_cannot_grant: true,
  },
  delegation: { allow_subdelegation: false, max_days: 30, max_amount: null },
  alternate: { activation: "either", absence_hours: 24 },
  revocation: { reassign_to: "accountable" },
  escalation: {
    steps: [
      { step: "reminder", after_hours: 24, reason: "decision waiting" },
      { step: "alternate", after_hours: 48, reason: "approver absent" },
      { step: "higher", after_hours: 72, reason: "still undecided" },
      { step: "committee", after_hours: 120, reason: "committee or portfolio owner" },
    ],
  },
};

export interface PlcGovernanceVote {
  voter_id: string;
  role: string;
  vote: "approve" | "reject" | "abstain" | "veto";
  conflict_declared?: boolean;
  delegated_from?: string | null;
  delegation?: {
    scope_ref: string;
    decision_types: string[];
    valid_from: string;
    valid_to: string;
    amount_ceiling: number | null;
    subdelegated?: boolean;
  } | null;
  alternate_for?: string | null;
  alternate?: {
    activation: "manual" | "automatic";
    absent_hours: number;
    scope_ref: string;
  } | null;
}

export interface PlcGovernanceAssessInput {
  settings: PlcGovernanceSettings;
  scopeType: PlcGovernanceScopeType;
  scopeRef: string;
  decisionType: string;
  amount?: number | null;
  creatorId: string;
  executorId: string;
  verifierId?: string | null;
  exceptionRequesterId?: string | null;
  exceptionGranterId?: string | null;
  votes: PlcGovernanceVote[];
  absentIds?: string[];
  revokedIds?: string[];
  /** Voters frozen in the submitted snapshot; revocation still blocks them. */
  snapshotVoterIds?: string[];
  elapsedHours: number;
  now: string;
}

function fail(message: string): never {
  throw new Error(message);
}

/** PLC-063: exact scope row first, then the wildcard row of the same type. */
export function resolvePlcResponsibility(
  settings: PlcGovernanceSettings,
  scopeType: PlcGovernanceScopeType,
  scopeRef: string,
): PlcResponsibilityRow {
  const rows = settings.matrix ?? [];
  const row =
    rows.find((r) => r.scope_type === scopeType && r.scope_ref === scopeRef) ??
    rows.find((r) => r.scope_type === scopeType && r.scope_ref === "*");
  if (!row) {
    fail(
      `no stored responsibility matrix row for ${scopeType}/${scopeRef}; ` +
        "refusing closed rather than inventing an approver (PLC-063)",
    );
  }
  if (!row.accountable || !row.executor || !row.reviewer || !row.approver) {
    fail(
      `responsibility row ${scopeType}/${row.scope_ref} is incomplete: executor, ` +
        "one accountable, reviewer and approver are all required (PLC-063)",
    );
  }
  return row;
}

export function assessPlcGovernanceFromSettings(input: PlcGovernanceAssessInput) {
  const s = input.settings;
  if (!s.enabled) {
    fail("plc governance settings are disabled; enable them in Settings before assessing a decision");
  }
  const row = resolvePlcResponsibility(s, input.scopeType, input.scopeRef);
  const revoked = new Set(input.revokedIds ?? []);
  const snapshot = new Set(input.snapshotVoterIds ?? []);
  const now = Date.parse(input.now);
  if (Number.isNaN(now)) fail("now must be an ISO timestamp");

  const excluded: { voterId: string; reason: string }[] = [];
  const conflicted: string[] = [];
  const delegations: { voterId: string; valid: boolean; reasons: string[] }[] = [];
  const alternateActivations: {
    voterId: string; forId: string; mode: string; valid: boolean;
    visibleScope: "decision_only"; reasons: string[];
  }[] = [];
  const counted: PlcGovernanceVote[] = [];

  for (const v of input.votes) {
    // PLC-067: revocation after submission blocks the holder despite the
    // frozen snapshot; current authority is checked at decision time.
    if (revoked.has(v.voter_id)) {
      excluded.push({
        voterId: v.voter_id,
        reason: snapshot.has(v.voter_id)
          ? "authority revoked after submission; the snapshot does not restore it (PLC-067)"
          : "authority revoked (PLC-067)",
      });
      continue;
    }
    // PLC-065: a declared conflict bars the vote and calls an alternate.
    if (v.conflict_declared) {
      conflicted.push(v.voter_id);
      excluded.push({ voterId: v.voter_id, reason: "declared conflict of interest (PLC-065)" });
      continue;
    }
    if (v.delegated_from) {
      const d = v.delegation;
      const reasons: string[] = [];
      if (!d) reasons.push("delegation terms missing");
      else {
        if (d.scope_ref !== input.scopeRef && d.scope_ref !== "*")
          reasons.push("delegation scope does not cover this decision");
        if (!d.decision_types.includes(input.decisionType) && !d.decision_types.includes("*"))
          reasons.push("delegation does not cover this decision type");
        const from = Date.parse(d.valid_from);
        const to = Date.parse(d.valid_to);
        if (Number.isNaN(from) || Number.isNaN(to) || now < from || now > to)
          reasons.push("delegation is not in force now");
        else if ((to - from) / 86400000 > s.delegation.max_days)
          reasons.push(`delegation exceeds the stored ${s.delegation.max_days}-day ceiling`);
        if (input.amount != null) {
          if (d.amount_ceiling != null && input.amount > d.amount_ceiling)
            reasons.push("amount exceeds the delegation ceiling");
          if (s.delegation.max_amount != null && input.amount > s.delegation.max_amount)
            reasons.push("amount exceeds the stored delegation ceiling");
        }
        // PLC-065: no second delegation without explicit stored permission.
        if (d.subdelegated && !s.delegation.allow_subdelegation)
          reasons.push("sub-delegation is not permitted by the stored settings");
      }
      delegations.push({ voterId: v.voter_id, valid: reasons.length === 0, reasons });
      if (reasons.length > 0) {
        excluded.push({ voterId: v.voter_id, reason: `invalid delegation: ${reasons.join("; ")}` });
        continue;
      }
    }
    if (v.alternate_for) {
      const a = v.alternate;
      const reasons: string[] = [];
      if (!a) reasons.push("alternate terms missing");
      else {
        // PLC-066: pre-named or on-absence alternate, manual or automatic
        // only as the stored setting allows; sees this decision only.
        if (s.alternate.activation !== "either" && a.activation !== s.alternate.activation)
          reasons.push(`alternate activation must be ${s.alternate.activation} by the stored settings`);
        if (a.activation === "automatic" && a.absent_hours < s.alternate.absence_hours)
          reasons.push(`automatic alternate needs ${s.alternate.absence_hours}h absence`);
        if (a.scope_ref !== input.scopeRef && a.scope_ref !== "*")
          reasons.push("alternate scope does not cover this decision");
      }
      alternateActivations.push({
        voterId: v.voter_id, forId: v.alternate_for, mode: a?.activation ?? "unknown",
        valid: reasons.length === 0, visibleScope: "decision_only", reasons,
      });
      if (reasons.length > 0) {
        excluded.push({ voterId: v.voter_id, reason: `invalid alternate: ${reasons.join("; ")}` });
        continue;
      }
    }
    if (v.vote === "veto" && !s.decision.veto_roles.includes(v.role)) {
      excluded.push({ voterId: v.voter_id, reason: `role ${v.role} holds no veto (PLC-064)` });
      continue;
    }
    counted.push(v);
  }

  // PLC-064: separation of creator, approver, executor, verifier and the
  // exception requester/granter, each only as stored.
  const violations: string[] = [];
  const approverIds = counted.filter((v) => v.vote === "approve").map((v) => v.voter_id);
  if (s.separation.creator_cannot_approve && approverIds.includes(input.creatorId))
    violations.push("creator cannot approve their own decision (PLC-064)");
  if (s.separation.approver_cannot_execute && approverIds.includes(input.executorId))
    violations.push("approver cannot execute the decision (PLC-064)");
  if (s.separation.executor_cannot_verify && input.verifierId && input.verifierId === input.executorId)
    violations.push("executor cannot verify their own work (PLC-064)");
  if (
    s.separation.exception_requester_cannot_grant &&
    input.exceptionRequesterId && input.exceptionGranterId &&
    input.exceptionRequesterId === input.exceptionGranterId
  )
    violations.push("exception requester cannot grant their own exception (PLC-064)");

  const approvals = counted.filter((v) => v.vote === "approve").length;
  const rejections = counted.filter((v) => v.vote === "reject").length;
  const abstentions = counted.filter((v) => v.vote === "abstain").length;
  const vetoedBy = counted.filter((v) => v.vote === "veto").map((v) => v.voter_id);
  const quorumCount =
    approvals + rejections + vetoedBy.length +
    (s.decision.abstain_counts_toward_quorum ? abstentions : 0);
  const quorumMet = quorumCount >= s.decision.quorum_min;
  const decided = approvals + rejections;
  const majorityPct = decided === 0 ? 0 : (approvals / decided) * 100;
  const absent = input.absentIds ?? [];

  // PLC-068: graded escalation by elapsed time; a timeout escalates to the
  // next step and never approves.
  const steps = [...(s.escalation.steps ?? [])].sort((a, b) => a.after_hours - b.after_hours);
  const due = steps.filter((st) => input.elapsedHours >= st.after_hours);
  const currentStep = due.length > 0 ? due[due.length - 1] : null;
  const nextStep = steps.find((st) => input.elapsedHours < st.after_hours) ?? null;

  let verdict: "approved" | "rejected" | "pending" | "blocked";
  if (violations.length > 0) verdict = "blocked";
  else if (vetoedBy.length > 0) verdict = "rejected";
  else if (!quorumMet) verdict = absent.length > 0 && s.decision.absence_effect === "block" ? "blocked" : "pending";
  else if (approvals > rejections && majorityPct >= s.decision.majority_pct) verdict = "approved";
  else if (rejections >= approvals) verdict = "rejected";
  else verdict = "pending";

  return {
    writes: false as const,
    matrix: {
      scopeType: row.scope_type,
      scopeRef: row.scope_ref,
      accountable: row.accountable,
      executor: row.executor,
      reviewer: row.reviewer,
      approver: row.approver,
      consultant: row.consultant ?? [],
      informed: row.informed ?? [],
      singleAccountable: true as const,
    },
    decision: {
      verdict,
      quorumMet,
      quorumRequired: s.decision.quorum_min,
      quorumCount,
      countedVoters: counted.map((v) => v.voter_id),
      excluded,
      approvals,
      rejections,
      abstentions,
      abstainCountsTowardQuorum: s.decision.abstain_counts_toward_quorum,
      vetoedBy,
      majorityPct,
      majorityRequiredPct: s.decision.majority_pct,
      absent,
      absenceEffect: s.decision.absence_effect,
    },
    separation: { violations },
    conflictDelegation: {
      conflicted,
      alternateRequiredFor: conflicted,
      delegations,
    },
    alternate: { activations: alternateActivations },
    revocation: {
      revokedVoters: [...revoked].filter((id) => input.votes.some((v) => v.voter_id === id)),
      blockedDespiteSnapshot: [...revoked].filter((id) => snapshot.has(id)),
      reassignTo: s.revocation.reassign_to,
      requiresAuditedDecision: true as const,
    },
    escalation: {
      currentStep: currentStep?.step ?? null,
      currentStepReason: currentStep?.reason ?? null,
      nextStep: nextStep?.step ?? null,
      nextStepAfterHours: nextStep?.after_hours ?? null,
      timeoutApproves: false as const,
      steps,
    },
    mayApprove: verdict === "approved",
  };
}

/** ------------------------------------------------------------------
 * Unified governance layers over the existing quorum (initiation).
 *
 * Portfolio, programme, project, stage and gate are layers of ONE
 * governance contract, not five engines: the stored decision policy
 * above (quorum_min, majority, veto, abstention, absence) is the only
 * quorum, and a layer only raises the quorum floor and names the scope
 * whose responsibility row decides. The external approval-quorum areas
 * (funding/demand/gate areas owned by the path carrier) are referenced
 * by area name as a contract, never re-implemented here; change control
 * stays with its carrier. A missing layer configuration falls back to
 * the stored policy unchanged, never to an invented approver.
 * ------------------------------------------------------------------ */
export type PlcGovernanceLayer = "portfolio" | "programme" | "project" | "stage" | "gate";
export interface PlcGovernanceLayerRule {
  layer: PlcGovernanceLayer;
  /** Amount ceiling for this layer; null means no ceiling at this layer. */
  amount_ceiling: number | null;
  /** Quorum floor at this layer; the effective quorum is max(policy, floor). */
  quorum_floor: number;
  /** External approval-quorum area referenced as a contract, if any. */
  quorum_area_ref?: string | null;
}
export const PLC_GOVERNANCE_LAYERS_DEFAULT: PlcGovernanceLayerRule[] = [
  { layer: "gate", amount_ceiling: null, quorum_floor: 2, quorum_area_ref: "pmo_stage_gate" },
  { layer: "stage", amount_ceiling: null, quorum_floor: 2, quorum_area_ref: null },
  { layer: "project", amount_ceiling: null, quorum_floor: 2, quorum_area_ref: null },
  { layer: "programme", amount_ceiling: null, quorum_floor: 3, quorum_area_ref: null },
  { layer: "portfolio", amount_ceiling: null, quorum_floor: 3, quorum_area_ref: "pmo_demand" },
];
const LAYER_SCOPE: Record<PlcGovernanceLayer, PlcGovernanceScopeType> = {
  portfolio: "record_type", programme: "record_type", project: "project",
  stage: "stage", gate: "gate",
};
/** Resolve the deciding layer for an amount: the lowest layer whose
 * ceiling covers it, escalating upward past every exceeded ceiling. */
export function resolvePlcGovernanceLayer(input: {
  settings: PlcGovernanceSettings & { layers?: PlcGovernanceLayerRule[] };
  startLayer: PlcGovernanceLayer;
  amount?: number | null;
}) {
  const rules = input.settings.layers?.length
    ? input.settings.layers : PLC_GOVERNANCE_LAYERS_DEFAULT;
  const order: PlcGovernanceLayer[] = ["gate", "stage", "project", "programme", "portfolio"];
  let idx = order.indexOf(input.startLayer);
  const amount = input.amount ?? null;
  const escalatedFrom: PlcGovernanceLayer[] = [];
  while (idx < order.length - 1) {
    const rule = rules.find((r) => r.layer === order[idx]);
    if (rule?.amount_ceiling != null && amount != null && amount > rule.amount_ceiling) {
      escalatedFrom.push(order[idx]!);
      idx += 1;
    } else break;
  }
  const layer = order[idx]!;
  const rule = rules.find((r) => r.layer === layer)
    ?? PLC_GOVERNANCE_LAYERS_DEFAULT.find((r) => r.layer === layer)!;
  const policy = input.settings.decision;
  return {
    layer,
    scope_type: LAYER_SCOPE[layer],
    escalated_from: escalatedFrom,
    quorum_area_ref: rule.quorum_area_ref ?? null,
    /** The one existing quorum, floored by the layer; no second engine. */
    quorum: {
      quorum_min: Math.max(policy.quorum_min, rule.quorum_floor),
      majority_pct: policy.majority_pct,
      veto_roles: policy.veto_roles,
      abstain_counts_toward_quorum: policy.abstain_counts_toward_quorum,
      absence_effect: policy.absence_effect,
      source: "pmo.plc.governance.decision",
    },
  };
}
