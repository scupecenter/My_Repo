/**
 * Gate assurance register, unified decision register, gate analytics and the
 * evidence pack (migration 11620, P1 points 20 and 25). Pure rules over the stage
 * gates and decision rights this carrier already owns: assurance is recorded per
 * gate criterion with an assurer who is not the submitter (separation of duties),
 * every gate/waiver/reprioritization decision lands in one register shape, and an
 * evidence pack is complete only when every required item is present and hashed.
 * Full settings, off by default, bilingual labels. It lives in
 * pmo-governance/ (the decision-register owner); the pmo/ stage gates
 * import it from here, so pmo-governance/ does not import pmo/ back
 * and no module cycle forms between the two.
 */

export const GATE_ASSURANCE_SETTINGS = {
  enabled: false,
  require_independent_assurer: true,
  assurance_expiry_days: 90,
  evidence_require_hash: true,
  decision_register: { enabled: false, require_rationale: true, require_evidence_link: true },
  labels: { en: "Gate assurance and decision register", ar: "ضمان البوابات وسجل القرارات" },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ 20 gate assurance register

export interface AssuranceRecord {
  gate_key: string;
  criterion_key: string;
  submitted_by: string;
  assured_by: string | null;
  assured_at: string | null; // ISO date
  outcome: "assured" | "assured_with_conditions" | "not_assured" | null;
  conditions: string | null;
}

/** One assurance record checked: independent assurer, outcome, conditions named. */
export function assuranceErrors(
  r: AssuranceRecord,
  cfg: { require_independent_assurer: boolean } = GATE_ASSURANCE_SETTINGS,
): string[] {
  const errors: string[] = [];
  if (!r.assured_by) errors.push("assurer_required");
  if (cfg.require_independent_assurer && r.assured_by && r.assured_by === r.submitted_by) errors.push("assurer_must_be_independent");
  if (!r.outcome) errors.push("outcome_required");
  if (r.outcome === "assured_with_conditions" && !(r.conditions ?? "").trim()) errors.push("conditions_required");
  if (!r.assured_at) errors.push("assured_at_required");
  return errors;
}

/** Assurance coverage of one gate: assured criteria over all criteria, expired named. */
export function assuranceCoverage(
  records: AssuranceRecord[],
  todayIso: string,
  expiryDays: number = GATE_ASSURANCE_SETTINGS.assurance_expiry_days,
): { total: number; assured: number; coverage_pct: number | null; expired: string[]; not_assured: string[] } {
  const expired: string[] = [];
  const notAssured: string[] = [];
  let assured = 0;
  for (const r of records) {
    const ageDays = r.assured_at ? (Date.parse(todayIso) - Date.parse(r.assured_at)) / 86_400_000 : Infinity;
    if (r.outcome === "not_assured" || !r.outcome) notAssured.push(r.criterion_key);
    else if (ageDays > expiryDays) expired.push(r.criterion_key);
    else assured += 1;
  }
  return {
    total: records.length,
    assured,
    coverage_pct: records.length ? round2((100 * assured) / records.length) : null,
    expired,
    not_assured: notAssured,
  };
}

// ------------------------------------------------------------------ 25 unified decision register

type DecisionKind = "gate" | "waiver" | "reprioritization" | "investment" | "other";

export interface DecisionRecord {
  id: string;
  kind: DecisionKind;
  subject_key: string;
  decided_by: string;
  decided_at: string;
  outcome: "approved" | "approved_with_conditions" | "rejected" | "deferred";
  rationale: string;
  evidence_links: string[];
  conditions: string | null;
}

/** One decision shape for gates, waivers, reprioritization and investment alike. */
export function decisionErrors(
  d: DecisionRecord,
  cfg: { require_rationale: boolean; require_evidence_link: boolean } = GATE_ASSURANCE_SETTINGS.decision_register,
): string[] {
  const errors: string[] = [];
  if (!d.decided_by.trim()) errors.push("decided_by_required");
  if (cfg.require_rationale && d.rationale.trim().length < 10) errors.push("rationale_required");
  if (cfg.require_evidence_link && d.evidence_links.length === 0) errors.push("evidence_link_required");
  if (d.outcome === "approved_with_conditions" && !(d.conditions ?? "").trim()) errors.push("conditions_required");
  return errors;
}

/** Gate analytics over the decision register: pass rate, conditions, deferrals, cycle time. */
export function gateAnalytics(decisions: DecisionRecord[]): {
  total: number;
  approved: number;
  approved_with_conditions: number;
  rejected: number;
  deferred: number;
  pass_rate_pct: number | null;
  by_kind: Record<string, number>;
} {
  const gates = decisions.filter((d) => d.kind === "gate");
  const count = (o: DecisionRecord["outcome"]) => gates.filter((d) => d.outcome === o).length;
  const approved = count("approved");
  const withConditions = count("approved_with_conditions");
  const byKind: Record<string, number> = {};
  for (const d of decisions) byKind[d.kind] = (byKind[d.kind] ?? 0) + 1;
  return {
    total: gates.length,
    approved,
    approved_with_conditions: withConditions,
    rejected: count("rejected"),
    deferred: count("deferred"),
    pass_rate_pct: gates.length ? round2((100 * (approved + withConditions)) / gates.length) : null,
    by_kind: byKind,
  };
}

// ------------------------------------------------------------------ 25 evidence pack

export interface EvidenceItem {
  key: string;
  required: boolean;
  present: boolean;
  /** Content hash of the evidence file; required items must carry one. */
  hash: string | null;
}

export function evidencePackCheck(
  items: EvidenceItem[],
  cfg: { evidence_require_hash: boolean } = GATE_ASSURANCE_SETTINGS,
): { complete: boolean; missing: string[]; unhashed: string[]; completeness_pct: number | null } {
  const required = items.filter((i) => i.required);
  const missing = required.filter((i) => !i.present).map((i) => i.key);
  const unhashed = cfg.evidence_require_hash
    ? required.filter((i) => i.present && !(i.hash ?? "").trim()).map((i) => i.key)
    : [];
  const done = required.length - missing.length - unhashed.length;
  return {
    complete: missing.length === 0 && unhashed.length === 0,
    missing,
    unhashed,
    completeness_pct: required.length ? round2((100 * done) / required.length) : null,
  };
}
