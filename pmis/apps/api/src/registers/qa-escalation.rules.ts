/**
 * QA_ASSURANCE escalation (gap 6, migration 999713, folded from
 * duplicate #4445 into survivor #4448): a critical NCR/Snag
 * opens/links ONE Corrective Work Order in the existing
 * corrective_work_orders register and escalates to the holders of the
 * QA_ASSURANCE position (seeded by #4405; PROJECT_ASSURANCE /
 * QUALITY_MANAGER are the named fallbacks while no QA_ASSURANCE holder
 * exists). Non-critical severities never escalate. Pure rules; the
 * database door qa_escalate_record() / qa_corrective_escalate() mirrors them and is the enforcer.
 * AI never escalates, closes or approves: can_execute stays false and a
 * human holder acts on the work order (HITL).
 */
export interface QaEscalationSettings {
  enabled: boolean;
  critical_severities: string[];
  create_corrective_work_order: boolean;
  escalate_role: string;
  fallback_roles: string[];
  /** AUTO-15: quality approved -> corrective draft, all configured severities. OFF. */
  corrective_draft_enabled: boolean;
  corrective_severities: string[];
  /** AUTO-15: verified CWO closes the defect outright instead of pending verification. OFF. */
  auto_close_on_verified: boolean;
  can_execute: false;
}

export const DEFAULT_QA_ESCALATION: QaEscalationSettings = {
  enabled: false,
  critical_severities: ["critical"],
  create_corrective_work_order: true,
  escalate_role: "QA_ASSURANCE",
  fallback_roles: ["PROJECT_ASSURANCE", "QUALITY_MANAGER"],
  corrective_draft_enabled: false,
  corrective_severities: ["critical", "high", "medium", "low"],
  auto_close_on_verified: false,
  can_execute: false,
};

const norm = (v: string | null | undefined): string => (v ?? "").trim().toLowerCase();

/** Stored settings merged over the safe defaults; can_execute can never widen. */
export function qaEscalationSettings(stored: unknown): QaEscalationSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const list = (v: unknown, dflt: string[]): string[] =>
    Array.isArray(v) && v.every((x) => typeof x === "string") && v.length ? (v as string[]) : dflt;
  return {
    enabled: s.enabled === true,
    critical_severities: list(s.critical_severities, DEFAULT_QA_ESCALATION.critical_severities),
    create_corrective_work_order: s.create_corrective_work_order !== false,
    escalate_role: typeof s.escalate_role === "string" && s.escalate_role.trim()
      ? s.escalate_role.trim() : DEFAULT_QA_ESCALATION.escalate_role,
    fallback_roles: list(s.fallback_roles, DEFAULT_QA_ESCALATION.fallback_roles),
    corrective_draft_enabled: s.corrective_draft_enabled === true,
    corrective_severities: list(s.corrective_severities, DEFAULT_QA_ESCALATION.corrective_severities),
    auto_close_on_verified: s.auto_close_on_verified === true,
    can_execute: false,
  };
}

export interface QaEscalationVerdict {
  escalate: boolean;
  reason: "critical_ncr" | "critical_snag" | "not_critical" | "not_ncr_or_snag" | "disabled" | "closed";
  role: string;
  fallback_roles: string[];
  create_corrective_work_order: boolean;
  can_execute: false;
}

/** The one verdict: only an open critical NCR/Snag escalates. */
export function qaEscalationVerdict(
  settings: QaEscalationSettings,
  input: { record_type: string | null | undefined; severity: string | null | undefined; status?: string | null },
): QaEscalationVerdict {
  const base = {
    role: settings.escalate_role,
    fallback_roles: settings.fallback_roles,
    create_corrective_work_order: settings.create_corrective_work_order,
    can_execute: false as const,
  };
  if (!settings.enabled) return { ...base, escalate: false, reason: "disabled" };
  const type = norm(input.record_type);
  if (type !== "ncr" && type !== "snag") return { ...base, escalate: false, reason: "not_ncr_or_snag" };
  if (["closed", "verified", "cancelled"].includes(norm(input.status))) {
    return { ...base, escalate: false, reason: "closed" };
  }
  if (!settings.critical_severities.some((x) => norm(x) === norm(input.severity))) {
    return { ...base, escalate: false, reason: "not_critical" };
  }
  return { ...base, escalate: true, reason: type === "ncr" ? "critical_ncr" : "critical_snag" };
}

/** Deterministic idempotency key: one CWO + one escalation per quality record. */
export function qaEscalationKey(entityId: string): string {
  return `qa-escalation:quality:${entityId}`;
}

/** AUTO-15: a corrective draft opens for every configured severity while the switch is on. */
export function correctiveDraftVerdict(
  settings: QaEscalationSettings,
  input: { severity: string | null | undefined; status?: string | null },
): { create: boolean; reason: string; can_execute: false } {
  if (!settings.corrective_draft_enabled) return { create: false, reason: "corrective_draft_off", can_execute: false };
  if (["closed", "verified", "cancelled"].includes(norm(input.status))) {
    return { create: false, reason: "closed", can_execute: false };
  }
  if (!settings.corrective_severities.some((x) => norm(x) === norm(input.severity))) {
    return { create: false, reason: "severity_not_configured", can_execute: false };
  }
  return { create: true, reason: "severity_configured", can_execute: false };
}

/** AUTO-15: only an independent verifier moves the defect; auto-close is its own switch. */
export function cwoClosesDefectVerdict(
  settings: QaEscalationSettings,
  input: { cwo_status: string | null | undefined; verifier_ref?: string | null; executor_ref?: string | null },
): { move: boolean; ncr_status: "Pending verification" | "Closed" | null; reason: string; can_execute: false } {
  if (!["closed", "verified"].includes(norm(input.cwo_status))) {
    return { move: false, ncr_status: null, reason: "cwo_not_closed", can_execute: false };
  }
  const verifier = norm(input.verifier_ref);
  if (!verifier || verifier === norm(input.executor_ref)) {
    return { move: false, ncr_status: null, reason: "independent_verifier_missing", can_execute: false };
  }
  return {
    move: true,
    ncr_status: settings.auto_close_on_verified ? "Closed" : "Pending verification",
    reason: "independent_verifier",
    can_execute: false,
  };
}
