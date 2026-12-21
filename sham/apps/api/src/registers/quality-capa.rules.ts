/**
 * Quality failure, NCR/CAPA effectiveness and conditional pass
 * (PMI/PRINCE2 wave; PLC-022 conditional pass, PLC-078 QC/NCR relations,
 * PLC-132 QC surface context). Ownership: the NCR/CAPA register itself is
 * #3099/#971 (GR-2) and incident RCA/CAPA is advanced-ops on main — this
 * carrier owns the failed-inspection side only and creates no parallel
 * register or engine. These are the one verdicts the re-inspection door
 * enforces today and the NCR carrier consumes for closure.
 */
export interface PriorReinspection { code: string; result: string; state: string }
const norm = (v: string | null | undefined): string => (v ?? "").trim().toLowerCase();

/** One failure event, one open follow-up: a second re-inspection while one
 * is pending is a duplicate, and once a linked re-inspection has passed
 * the failure is closed — raising another follow-up for the same event is
 * refused instead of duplicating the NCR/CAPA chain. A failed
 * re-inspection may be followed by the next round. */
export function reinspectionGate(prior: PriorReinspection[]):
  { allowed: boolean; code: "ok" | "reinspection_pending" | "failure_already_closed"; next_round: number } {
  const live = prior.filter((p) => norm(p.state) !== "voided");
  if (live.some((p) => ["", "pending"].includes(norm(p.result)))) {
    return { allowed: false, code: "reinspection_pending", next_round: live.length + 1 };
  }
  if (live.some((p) => ["pass", "passed", "accepted", "approved"].includes(norm(p.result))
      && norm(p.state) === "approved")) {
    return { allowed: false, code: "failure_already_closed", next_round: live.length + 1 };
  }
  return { allowed: true, code: "ok", next_round: live.length + 1 };
}

export interface CapaClosure {
  action_owner_id: string | null;
  raised_by_id: string | null;
  reviewer_id: string | null;
  evidence_refs: string[];
  retest: { record_code: string; result: string; state: string } | null;
  effectiveness_check: string | null;
  effectiveness_due_date: string | null;
  today: string;
}
/** A corrective action does not close on assertion: closure needs named
 * evidence, a passed approved retest (the linked re-inspection), an
 * effectiveness check whose due date has arrived, and a reviewer who is
 * neither the action owner nor the raiser. */
export function capaClosureErrors(c: CapaClosure): string[] {
  const errors: string[] = [];
  if (!c.evidence_refs.some((e) => e.trim().length >= 3)) errors.push("evidence_required");
  if (!c.retest) errors.push("retest_required");
  else if (!["pass", "passed", "accepted"].includes(norm(c.retest.result)) || norm(c.retest.state) !== "approved") {
    errors.push("retest_not_passed");
  }
  if (!(c.effectiveness_check ?? "").trim()) errors.push("effectiveness_check_required");
  if (c.effectiveness_due_date && c.today.slice(0, 10) < c.effectiveness_due_date.slice(0, 10)) {
    errors.push("effectiveness_not_due");
  }
  if (!c.reviewer_id) errors.push("independent_reviewer_required");
  else if (c.reviewer_id === c.action_owner_id || c.reviewer_id === c.raised_by_id) {
    errors.push("reviewer_not_independent");
  }
  return errors;
}

export interface ConditionalPassCondition {
  key: string; owner_id: string | null; due_date: string | null;
  closure_evidence: string | null; closed: boolean;
}
/** PLC-022: a conditional pass generates follow-up conditions with owner,
 * due date and closure evidence; an open condition is never hidden from
 * indicators or the gate. */
export function conditionalPassErrors(conditions: ConditionalPassCondition[]): string[] {
  const errors: string[] = [];
  for (const c of conditions) {
    if (!c.owner_id) errors.push(`condition_owner_required:${c.key}`);
    if (!c.due_date) errors.push(`condition_due_date_required:${c.key}`);
    if (c.closed && !(c.closure_evidence ?? "").trim()) errors.push(`condition_evidence_required:${c.key}`);
  }
  return errors;
}
export function openConditions(conditions: ConditionalPassCondition[]): string[] {
  return conditions.filter((c) => !c.closed).map((c) => c.key);
}

/** Settings of the quality NCR/CAPA chain (ui.features section
 * `quality_capa`, seed below): which severities open an NCR, the SLA in
 * days per severity, whether a critical open NCR blocks acceptance/gate
 * approval, whether the closure reviewer must be independent, and the
 * effectiveness re-check delay. Every switch is read through
 * qualityCapaSettings, so a missing or malformed value is the seed. */
export interface QualityCapaSettings {
  enabled: boolean;
  ncr_severities: string[];
  sla_days: Record<string, number>;
  critical_blocks_acceptance: boolean;
  independent_reviewer: boolean;
  effectiveness_days: number;
  recheck_required: boolean;
  overdue_escalation_days: number;
  recurrence_escalation_count: number;
  ai_draft_enabled: boolean;
  /** Stored initiation Quality/Acceptance settings (12223). */
  initiation: {
    enabled: boolean; plan_required: boolean;
    min_acceptance_criteria: number; min_qc_checkpoints: number;
    require_measurable_criteria: boolean;
    require_independent_effectiveness_reviewer: boolean;
    ai_draft_enabled: boolean; notify_on_blocked: boolean;
  };
}
export const QUALITY_CAPA_SEED: QualityCapaSettings = {
  enabled: true,
  ncr_severities: ["Critical", "Major"],
  sla_days: { Critical: 7, Major: 14, Minor: 30 },
  critical_blocks_acceptance: true,
  independent_reviewer: true,
  effectiveness_days: 30,
  recheck_required: true,
  overdue_escalation_days: 7,
  recurrence_escalation_count: 3,
  ai_draft_enabled: false,
  initiation: {
    enabled: true, plan_required: true, min_acceptance_criteria: 1,
    min_qc_checkpoints: 1, require_measurable_criteria: true,
    require_independent_effectiveness_reviewer: true,
    ai_draft_enabled: false, notify_on_blocked: true,
  },
};
export function qualityCapaSettings(section: unknown): QualityCapaSettings {
  const o = section && typeof section === "object" && !Array.isArray(section) ? (section as Record<string, unknown>) : {};
  const bool = (k: keyof QualityCapaSettings) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (QUALITY_CAPA_SEED[k] as boolean));
  const days = (v: unknown, seed: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 3650 ? Math.round(v) : seed);
  const slaIn = o.sla_days && typeof o.sla_days === "object" && !Array.isArray(o.sla_days) ? (o.sla_days as Record<string, unknown>) : {};
  const sla: Record<string, number> = {};
  for (const [k, seed] of Object.entries(QUALITY_CAPA_SEED.sla_days)) sla[k] = days(slaIn[k], seed);
  return {
    enabled: bool("enabled"),
    ncr_severities: Array.isArray(o.ncr_severities)
      ? o.ncr_severities.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.trim())
      : [...QUALITY_CAPA_SEED.ncr_severities],
    sla_days: sla,
    critical_blocks_acceptance: bool("critical_blocks_acceptance"),
    independent_reviewer: bool("independent_reviewer"),
    effectiveness_days: days(o.effectiveness_days, QUALITY_CAPA_SEED.effectiveness_days),
    recheck_required: bool("recheck_required"),
    overdue_escalation_days: days(o.overdue_escalation_days, QUALITY_CAPA_SEED.overdue_escalation_days),
    recurrence_escalation_count: Math.min(100, Math.max(1, days(o.recurrence_escalation_count, QUALITY_CAPA_SEED.recurrence_escalation_count))),
    ai_draft_enabled: bool("ai_draft_enabled"),
    initiation: (() => {
      const s = o.initiation && typeof o.initiation === "object" && !Array.isArray(o.initiation)
        ? (o.initiation as Record<string, unknown>) : {};
      const seed = QUALITY_CAPA_SEED.initiation;
      const b = (k: keyof typeof seed) => (typeof s[k] === "boolean" ? (s[k] as boolean) : (seed[k] as boolean));
      const n = (k: "min_acceptance_criteria" | "min_qc_checkpoints") =>
        (typeof s[k] === "number" && Number.isFinite(s[k]) ? Math.min(200, Math.max(0, Math.round(s[k] as number))) : seed[k]);
      return {
        enabled: b("enabled"), plan_required: b("plan_required"),
        min_acceptance_criteria: n("min_acceptance_criteria"),
        min_qc_checkpoints: n("min_qc_checkpoints"),
        require_measurable_criteria: b("require_measurable_criteria"),
        require_independent_effectiveness_reviewer: b("require_independent_effectiveness_reviewer"),
        ai_draft_enabled: b("ai_draft_enabled"), notify_on_blocked: b("notify_on_blocked"),
      };
    })(),
  };
}

/** The one idempotency key of a failure event: the failed record code.
 * One event, one NCR, one open re-inspection — a repeat call answers the
 * existing record instead of duplicating the chain. */
export const failureEventKey = (recordCode: string): string => `quality-failure:${recordCode.trim()}`;

/** True when this severity opens an NCR under the settings. */
export function severityOpensNcr(s: QualityCapaSettings, severity: string | null | undefined): boolean {
  return s.enabled && s.ncr_severities.some((x) => norm(x) === norm(severity));
}

/** The CAPA due date: raised date + the SLA days of the severity. */
export function capaDueDate(s: QualityCapaSettings, severity: string | null | undefined, raisedIso: string): string {
  const key = Object.keys(s.sla_days).find((k) => norm(k) === norm(severity));
  const add = key ? (s.sla_days[key] as number) : 30;
  const d = new Date(`${raisedIso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}

export interface OpenNcr { code: string; severity: string; status: string; state: string }
/** A critical NCR that is not closed/verified blocks acceptance and gate
 * approval for its site (when the setting is on). Closed means the CAPA
 * closure door verified it — never a notification or an Ask answer. */
export function blockingNcrs(s: QualityCapaSettings, ncrs: OpenNcr[]): string[] {
  if (!s.enabled || !s.critical_blocks_acceptance) return [];
  return ncrs
    .filter((n) => norm(n.severity) === "critical" && norm(n.state) !== "voided"
      && !["closed", "verified"].includes(norm(n.status)))
    .map((n) => n.code);
}

/** Closure under the settings: the base verdict, with the independence
 * and retest requirements relaxed only when the admin switched them off. */
export function capaClosureErrorsFor(s: QualityCapaSettings, c: CapaClosure): string[] {
  return capaClosureErrors(c).filter((e) =>
    (s.independent_reviewer || !["independent_reviewer_required", "reviewer_not_independent"].includes(e))
    && (s.recheck_required || !["retest_required", "retest_not_passed"].includes(e)));
}
