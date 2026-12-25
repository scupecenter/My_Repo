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
  can_execute: false;
}

export const DEFAULT_QA_ESCALATION: QaEscalationSettings = {
  enabled: true,
  critical_severities: ["critical"],
  create_corrective_work_order: true,
  escalate_role: "QA_ASSURANCE",
  fallback_roles: ["PROJECT_ASSURANCE", "QUALITY_MANAGER"],
  can_execute: false,
};

const norm = (v: string | null | undefined): string => (v ?? "").trim().toLowerCase();

/** Stored settings merged over the safe defaults; can_execute can never widen. */
export function qaEscalationSettings(stored: unknown): QaEscalationSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const list = (v: unknown, dflt: string[]): string[] =>
    Array.isArray(v) && v.every((x) => typeof x === "string") && v.length ? (v as string[]) : dflt;
  return {
    enabled: s.enabled !== false,
    critical_severities: list(s.critical_severities, DEFAULT_QA_ESCALATION.critical_severities),
    create_corrective_work_order: s.create_corrective_work_order !== false,
    escalate_role: typeof s.escalate_role === "string" && s.escalate_role.trim()
      ? s.escalate_role.trim() : DEFAULT_QA_ESCALATION.escalate_role,
    fallback_roles: list(s.fallback_roles, DEFAULT_QA_ESCALATION.fallback_roles),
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
