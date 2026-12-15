/**
 * Business case, benefits leakage and post-implementation review (migration
 * 11624, P1 point 24) over the benefits register this carrier already owns.
 * A business case is complete only with options, costs, benefits, risks and a
 * recommendation; leakage is planned benefit not realised, by cause; a PIR is
 * due on a configured clock after go-live and closes only with lessons and a
 * benefits verdict. Full settings, off by default, bilingual labels.
 */

export const BUSINESS_CASE_SETTINGS = {
  enabled: false,
  pir_due_days_after_go_live: 90,
  leakage_warn_pct: 20,
  require_options: true,
  require_do_nothing_option: true,
  discount_rate_pct: 8,
  hurdle_rate_pct: 10,
  cost_of_delay_months: 6,
  require_economics_clear_hurdle: false,
  require_sustainability: false,
  require_ethics_review: false,
  require_code_of_conduct: false,
  require_declarations: false,
  require_supplier_criteria: false,
  require_esg_classification: false,
  declaration_cadence_months: 12,
  declaration_overdue_grace_days: 0,
  declaration_min_rate_pct: 100,
  supplier_min_coverage_pct: 100,
  conflict_escalation_days: 5,
  esg_review_cadence_months: 3,
  code_of_conduct_version: "",
  ethics_notify_channels: ["in_app"] as string[],
  /** Indicator categories that must each carry a classified metric. */
  require_esg_categories: [] as string[],
  /** Open conflicts at these severities must be escalated, not left open. */
  conflict_escalation_severities: ["high", "critical"] as string[],
  require_feasibility: false,
  require_funding: false,
  change_materiality_pct: 10,
  require_charter_mandate: false,
  require_assumptions: false,
  sensitivity_pct: 20,
  benefit_review_cadence_months: 3,
  labels: { en: "Business case and post-implementation review", ar: "دراسة الجدوى ومراجعة ما بعد التنفيذ" },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

export interface BusinessCaseOption {
  key: string;
  is_do_nothing: boolean;
  cost: number;
  benefit: number;
  cash_flows?: { year_offset: number; cost: number; benefit: number }[];
}

export interface BusinessCase {
  options: BusinessCaseOption[];
  recommended_key: string | null;
  risks: string[];
  rationale: string;
}

/** Completeness errors of one business case, named in a stable order. */
export function businessCaseErrors(
  bc: BusinessCase,
  cfg: { require_options: boolean; require_do_nothing_option: boolean } = BUSINESS_CASE_SETTINGS,
): string[] {
  const errors: string[] = [];
  if (cfg.require_options && bc.options.length < 2) errors.push("options_required");
  if (cfg.require_do_nothing_option && !bc.options.some((o) => o.is_do_nothing)) errors.push("do_nothing_option_required");
  if (!bc.recommended_key) errors.push("recommendation_required");
  else if (!bc.options.some((o) => o.key === bc.recommended_key)) errors.push("recommendation_not_an_option");
  if (!bc.risks.length) errors.push("risks_required");
  if (bc.rationale.trim().length < 10) errors.push("rationale_required");
  return errors;
}

/** Net value and benefit-cost ratio per option; ratio null at zero cost. */
export function optionEconomics(o: BusinessCaseOption): { net: number; benefit_cost_ratio: number | null } {
  return { net: round2(o.benefit - o.cost), benefit_cost_ratio: o.cost > 0 ? round2(o.benefit / o.cost) : null };
}

export type LeakageCause = "delay" | "scope_cut" | "adoption" | "measurement" | "other";

export interface BenefitLine {
  key: string;
  planned: number;
  realised: number;
  cause: LeakageCause | null;
}

/** Benefits leakage by cause: amount and share, worst first, warning past the threshold. */
export function leakageByCause(
  lines: BenefitLine[],
  warnPct: number = BUSINESS_CASE_SETTINGS.leakage_warn_pct,
): { total_planned: number; total_realised: number; leakage: number; leakage_pct: number | null; warning: boolean; by_cause: { cause: string; amount: number }[] } {
  const totalPlanned = round2(lines.reduce((s, l) => s + l.planned, 0));
  const totalRealised = round2(lines.reduce((s, l) => s + l.realised, 0));
  const leakage = round2(Math.max(0, totalPlanned - totalRealised));
  const leakagePct = totalPlanned > 0 ? round2((100 * leakage) / totalPlanned) : null;
  const byCause = new Map<string, number>();
  for (const l of lines) {
    const lost = Math.max(0, l.planned - l.realised);
    if (lost > 0) byCause.set(l.cause ?? "other", round2((byCause.get(l.cause ?? "other") ?? 0) + lost));
  }
  return {
    total_planned: totalPlanned,
    total_realised: totalRealised,
    leakage,
    leakage_pct: leakagePct,
    warning: leakagePct !== null && leakagePct >= warnPct,
    by_cause: [...byCause.entries()].map(([cause, amount]) => ({ cause, amount })).sort((a, b) => b.amount - a.amount),
  };
}

export interface PirState {
  status: "not_due" | "due" | "overdue" | "closed";
  due_date: string | null;
  errors: string[];
}

/**
 * Post-implementation review clock: due a configured number of days after
 * go-live; closing needs lessons and a benefits verdict.
 */
export function pirState(input: {
  go_live_date: string | null;
  today: string;
  closed_at: string | null;
  lessons: string | null;
  benefits_verdict: "realised" | "partially_realised" | "not_realised" | null;
  due_days?: number;
}): PirState {
  const errors: string[] = [];
  if (input.closed_at) {
    if (!(input.lessons ?? "").trim()) errors.push("lessons_required");
    if (!input.benefits_verdict) errors.push("benefits_verdict_required");
    return { status: "closed", due_date: null, errors };
  }
  if (!input.go_live_date) return { status: "not_due", due_date: null, errors };
  const due = new Date(Date.parse(`${input.go_live_date.slice(0, 10)}T00:00:00Z`) + (input.due_days ?? BUSINESS_CASE_SETTINGS.pir_due_days_after_go_live) * 86_400_000)
    .toISOString().slice(0, 10);
  const today = input.today.slice(0, 10);
  return { status: today > due ? "overdue" : today === due ? "due" : "not_due", due_date: due, errors };
}

/** Value economics (P1 point 15): ROI, NPV, IRR, payback and cost of delay
 * over dated cash flows, judged with the stored discount/hurdle settings. */
export interface CashFlow { year_offset: number; cost: number; benefit: number }
export interface EconomicsSettings {
  discount_rate_pct: number; hurdle_rate_pct: number; cost_of_delay_months: number;
}
export const ECONOMICS_DEFAULTS: EconomicsSettings = {
  discount_rate_pct: 8, hurdle_rate_pct: 10, cost_of_delay_months: 6,
};

/** Flows of an option: its dated cash_flows, else year-0 cost and year-1 benefit. */
export function optionFlows(o: BusinessCaseOption & { cash_flows?: CashFlow[] }): CashFlow[] {
  if (o.cash_flows?.length) return [...o.cash_flows].sort((a, b) => a.year_offset - b.year_offset);
  return [
    { year_offset: 0, cost: o.cost, benefit: 0 },
    { year_offset: 1, cost: 0, benefit: o.benefit },
  ];
}

export function npv(flows: CashFlow[], ratePct: number): number {
  const r = ratePct / 100;
  return round2(flows.reduce((s, f) => s + (f.benefit - f.cost) / Math.pow(1 + r, f.year_offset), 0));
}

/** Internal rate of return in percent by bisection; null when no sign change. */
export function irr(flows: CashFlow[]): number | null {
  const f = (ratePct: number) => flows.reduce(
    (s, x) => s + (x.benefit - x.cost) / Math.pow(1 + ratePct / 100, x.year_offset), 0);
  let lo = -99; let hi = 1000;
  if (f(lo) * f(hi) > 0) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid;
  }
  return round2((lo + hi) / 2);
}

/** Payback in years, interpolated inside the crossing year; null if never. */
export function paybackYears(flows: CashFlow[], ratePct = 0): number | null {
  const r = ratePct / 100;
  let cum = 0; let prevOffset = 0;
  for (const f of [...flows].sort((a, b) => a.year_offset - b.year_offset)) {
    const net = (f.benefit - f.cost) / Math.pow(1 + r, f.year_offset);
    if (cum < 0 && cum + net >= 0 && net > 0) {
      return round2(prevOffset + ((f.year_offset - prevOffset) * -cum) / net);
    }
    cum += net; prevOffset = f.year_offset;
    if (cum >= 0 && f.year_offset === 0) return 0;
  }
  return cum >= 0 ? round2(prevOffset) : null;
}

export interface OptionEconomics {
  key: string; total_cost: number; total_benefit: number; net: number;
  benefit_cost_ratio: number | null; roi_pct: number | null;
  npv: number; irr_pct: number | null;
  payback_years: number | null; discounted_payback_years: number | null;
  cost_of_delay: number; clears_hurdle: boolean;
}

/** Full economics of one option; cost of delay is NPV lost by shifting every
 * flow later by the configured months (never negative). */
export function optionValueEconomics(
  o: BusinessCaseOption & { cash_flows?: CashFlow[] },
  cfg: EconomicsSettings = ECONOMICS_DEFAULTS,
): OptionEconomics {
  const flows = optionFlows(o);
  const totalCost = round2(flows.reduce((s, f) => s + f.cost, 0));
  const totalBenefit = round2(flows.reduce((s, f) => s + f.benefit, 0));
  const value = npv(flows, cfg.discount_rate_pct);
  const delayed = flows.map((f) => ({ ...f, year_offset: f.year_offset + cfg.cost_of_delay_months / 12 }));
  const irrPct = irr(flows);
  return {
    key: o.key, total_cost: totalCost, total_benefit: totalBenefit,
    net: round2(totalBenefit - totalCost),
    benefit_cost_ratio: totalCost > 0 ? round2(totalBenefit / totalCost) : null,
    roi_pct: totalCost > 0 ? round2((100 * (totalBenefit - totalCost)) / totalCost) : null,
    npv: value, irr_pct: irrPct,
    payback_years: paybackYears(flows),
    discounted_payback_years: paybackYears(flows, cfg.discount_rate_pct),
    cost_of_delay: round2(Math.max(0, value - npv(delayed, cfg.discount_rate_pct))),
    clears_hurdle: value > 0 && (irrPct === null || irrPct >= cfg.hurdle_rate_pct),
  };
}

/** Every option judged and ranked by NPV, best first; the recommendation and
 * whether it is the NPV-best option are named, never silently changed. */
export function businessCaseEconomics(
  bc: BusinessCase & { options: (BusinessCaseOption & { cash_flows?: CashFlow[] })[] },
  cfg: EconomicsSettings = ECONOMICS_DEFAULTS,
): { options: OptionEconomics[]; best_key: string | null; recommended_is_best: boolean } {
  const options = bc.options.map((o) => optionValueEconomics(o, cfg))
    .sort((a, b) => b.npv - a.npv);
  return {
    options,
    best_key: options[0]?.key ?? null,
    recommended_is_best: !!bc.recommended_key && options[0]?.key === bc.recommended_key,
  };
}

/** Sustainability and ethics (PMI/PRINCE2 wave, PLC-058..060/069/088/139
 * anchors): a sustainability number is never accepted on its own. Every
 * metric names its unit, its source (measurement, document or register
 * record) and the decision it informs; an ethics review is cleared only
 * with conflicts declared, a named reviewer and a recorded decision, and
 * a blocked review stops approval. No parallel engine: these verdicts sit
 * on the one business case beside economics, leakage and PIR, and the
 * database doors enforce the same rules. Off by default in settings. */
export interface SustainabilityMetric {
  key: string;
  value: number | null;
  unit: string;
  source: string;
  decision: string;
  baseline?: number | null;
  target?: number | null;
  /** Completion: a targeted metric is owned, dated and evidenced. */
  owner_id?: string | null;
  target_date?: string | null;
  review_date?: string | null;
  evidence_ref?: string | null;
  status?: "planned" | "on_track" | "at_risk" | "achieved" | "missed";
  category?: "environmental" | "social" | "governance" | "supplier";
  threshold?: number | null;
  direction?: "at_most" | "at_least";
  supplier_criterion?: string;
  /** PMI-08 classification: impact area is `category`; lifecycle stage,
   * direction of impact, measurement method, factor and period make an
   * environmental/social figure auditable, never a bare classification. */
  lifecycle_stage?: "initiation" | "design" | "build" | "operate" | "decommission";
  impact_direction?: "positive" | "negative" | "neutral";
  measurement_method?: string;
  factor_ref?: string | null;
  period?: string | null;
}
export interface CodeOfConduct {
  version: string;
  effective_date?: string | null;
  owner_id?: string | null;
  document_ref?: string | null;
}
export interface EthicsDeclaration {
  person_id: string;
  role: string;
  code_version: string;
  declared_at?: string | null;
  due_date: string;
  next_due_date?: string | null;
  conflict_status: "none" | "declared";
  evidence_ref?: string | null;
}
export interface ConflictOfInterest {
  id: string;
  person_id: string;
  related_party_type: "supplier" | "user" | "organisation";
  related_party_id?: string | null;
  related_party_ref?: string | null;
  description: string;
  declared: boolean;
  discovered_via?: string | null;
  severity: "low" | "medium" | "high" | "critical";
  owner_id?: string | null;
  status: "open" | "escalated" | "mitigated" | "closed";
  escalated_to_id?: string | null;
  escalated_at?: string | null;
  due_date?: string | null;
  decision?: string | null;
}
export interface SupplierCriterion {
  key: string;
  label: string;
  category: "environmental" | "social" | "governance" | "supplier";
  weight: number;
  threshold?: number | null;
  unit?: string | null;
  method: string;
  required?: boolean;
}
export interface SupplierAssessment {
  supplier_id: string;
  criterion_key: string;
  score?: number | null;
  verdict: "pass" | "conditional" | "fail" | "not_assessed";
  assessed_by?: string | null;
  assessed_at?: string | null;
  evidence_ref?: string | null;
  valid_until?: string | null;
}
export interface EthicsReview {
  status: "not_started" | "in_review" | "cleared" | "blocked";
  reviewer_id: string | null;
  conflicts_declared: boolean;
  decision: string;
  declaration_due_date?: string | null;
  code_of_conduct_ack?: boolean;
  /** PMI-08 register on the one business case (no parallel engine): the
   * versioned code, periodic per-person declarations, conflict records
   * with escalation owner, defined supplier criteria and assessments of
   * existing suppliers (external_parties). Every save is audited with
   * actor, reason and before/after snapshot by the database door. */
  code_of_conduct?: CodeOfConduct | null;
  declarations?: EthicsDeclaration[];
  conflicts?: ConflictOfInterest[];
  supplier_criteria?: SupplierCriterion[];
  supplier_assessments?: SupplierAssessment[];
  escalation_owner_id?: string | null;
}
export interface EthicsSettings {
  require_ethics_review?: boolean;
  require_code_of_conduct?: boolean;
  require_declarations?: boolean;
  require_supplier_criteria?: boolean;
  declaration_cadence_months?: number;
  declaration_overdue_grace_days?: number;
  declaration_min_rate_pct?: number;
  supplier_min_coverage_pct?: number;
  conflict_escalation_days?: number;
  code_of_conduct_version?: string;
  ethics_notify_channels?: string[];
  require_esg_categories?: string[];
  conflict_escalation_severities?: string[];
  esg_review_cadence_months?: number;
  today?: string;
}
const addDays = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const addMonths = (iso: string, months: number): string => {
  const d = new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`));
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};
/** Undeclared conflicts are detected, not trusted: a conflict record the
 * person did not declare, a "none" declaration contradicted by a conflict
 * record, or a supplier assessor conflicted with that supplier. */
export function undeclaredConflicts(review: EthicsReview | null): ConflictOfInterest[] {
  if (!review) return [];
  const noneDeclared = new Set((review.declarations ?? [])
    .filter((d) => d.conflict_status === "none").map((d) => d.person_id));
  const assessorConflict = new Set((review.supplier_assessments ?? [])
    .filter((a) => a.assessed_by && (review.conflicts ?? []).some((c) =>
      c.person_id === a.assessed_by && c.related_party_id === a.supplier_id
      && c.status !== "closed" && c.status !== "mitigated"))
    .map((a) => `${a.assessed_by}:${a.supplier_id}`));
  return (review.conflicts ?? []).filter((c) => c.status !== "closed" && c.status !== "mitigated" && (
    !c.declared || noneDeclared.has(c.person_id)
    || (c.related_party_id !== null && c.related_party_id !== undefined
      && assessorConflict.has(`${c.person_id}:${c.related_party_id}`))));
}
/** Auditable aggregate of the register: who declared which code version,
 * what is overdue, which conflicts are undeclared/escalated and supplier
 * coverage against the defined criteria. One source for the case surface,
 * the sustainability report and Ask; counts are never re-entered. */
export function ethicsRegisterAggregate(review: EthicsReview | null, cfg: EthicsSettings = {}) {
  const today = cfg.today ?? new Date().toISOString().slice(0, 10);
  const grace = cfg.declaration_overdue_grace_days ?? 0;
  const cadence = cfg.declaration_cadence_months ?? 12;
  const declarations = review?.declarations ?? [];
  const complete = declarations.filter((d) => !!d.declared_at && d.code_version.trim().length > 0
    && d.role.trim().length > 0 && (d.evidence_ref ?? "").trim().length >= 3);
  const dueOf = (d: EthicsDeclaration) =>
    d.declared_at ? (d.next_due_date ?? addMonths(d.declared_at, cadence)) : d.due_date;
  const overdue = declarations.filter((d) => {
    const due = dueOf(d);
    return due && addDays(due, grace) < today;
  });
  const declarationsDue = declarations.map((d) => ({
    person_id: d.person_id, role: d.role, code_version: d.code_version,
    declared_at: d.declared_at ?? null, due_date: d.due_date,
    next_due_date: dueOf(d) ?? null,
    overdue: !!dueOf(d) && addDays(dueOf(d) as string, grace) < today,
  }));
  const undeclared = undeclaredConflicts(review);
  const conflicts = review?.conflicts ?? [];
  const escalated = conflicts.filter((c) => c.status === "escalated" || !!c.escalated_at);
  const criteria = review?.supplier_criteria ?? [];
  const assessments = (review?.supplier_assessments ?? [])
    .filter((a) => a.verdict !== "not_assessed" && (!a.valid_until || a.valid_until >= today));
  const suppliers = new Set((review?.supplier_assessments ?? []).map((a) => a.supplier_id));
  const requiredKeys = criteria.filter((c) => c.required !== false).map((c) => c.key);
  const fullyAssessed = [...suppliers].filter((id) => requiredKeys.length > 0
    && requiredKeys.every((k) => assessments.some((a) => a.supplier_id === id && a.criterion_key === k)));
  const severities = cfg.conflict_escalation_severities?.length
    ? cfg.conflict_escalation_severities : ["high", "critical"];
  const escalationDue = conflicts.filter((c) => (c.status === "open")
    && (severities.includes(c.severity) || !c.declared
      || (!!c.due_date && addDays(c.due_date, -(cfg.conflict_escalation_days ?? 5)) <= today)));
  return {
    code_version: review?.code_of_conduct?.version ?? null,
    declarations_total: declarations.length,
    declarations_complete: complete.length,
    declaration_rate: declarations.length ? round2((100 * complete.length) / declarations.length) : null,
    declarations_overdue: overdue.length,
    declarations_overdue_refs: overdue.map((d) => `${d.person_id}:${d.code_version}:${d.due_date}`),
    declarations_due: declarationsDue,
    conflicts_total: conflicts.length,
    conflicts_undeclared: undeclared.length,
    conflicts_undeclared_refs: undeclared.map((c) => c.id),
    conflicts_escalated: escalated.length,
    conflicts_open: conflicts.filter((c) => c.status === "open" || c.status === "escalated").length,
    supplier_criteria_defined: criteria.length,
    supplier_total: suppliers.size,
    supplier_assessed: fullyAssessed.length,
    supplier_coverage: suppliers.size ? round2((100 * fullyAssessed.length) / suppliers.size) : null,
    supplier_failed: assessments.filter((a) => a.verdict === "fail").length,
    supplier_conditional: assessments.filter((a) => a.verdict === "conditional").length,
    conflicts_escalation_due: escalationDue.length,
    conflicts_escalation_due_refs: escalationDue.map((c) => c.id),
    escalation_required: undeclared.length > 0 || overdue.length > 0 || escalationDue.length > 0,
    escalation_owner_id: review?.escalation_owner_id ?? review?.reviewer_id ?? null,
    notify_channels: cfg.ethics_notify_channels?.length ? cfg.ethics_notify_channels : ["in_app"],
    auditable: true as const,
  };
}
export function ethicsRegisterErrors(review: EthicsReview | null, cfg: EthicsSettings = {}): string[] {
  const errors: string[] = [];
  if (!review) {
    if (cfg.require_code_of_conduct) errors.push("code_of_conduct_required");
    if (cfg.require_declarations) errors.push("declarations_required");
    if (cfg.require_supplier_criteria) errors.push("supplier_criteria_required");
    return errors;
  }
  const agg = ethicsRegisterAggregate(review, cfg);
  const code = review.code_of_conduct;
  if (cfg.require_code_of_conduct && (!code?.version?.trim() || !code.owner_id || !code.effective_date
    || (code.document_ref ?? "").trim().length < 3)) errors.push("code_of_conduct_required");
  if (cfg.code_of_conduct_version?.trim() && code && code.version !== cfg.code_of_conduct_version.trim()) {
    errors.push("code_of_conduct_version_mismatch");
  }
  const seenPerson = new Set<string>();
  for (const d of review.declarations ?? []) {
    if (!d.person_id?.trim() || !d.role?.trim() || !d.code_version?.trim() || !d.due_date) {
      errors.push(`declaration_incomplete:${d.person_id || "?"}`);
    }
    if (code && d.code_version !== code.version) errors.push(`declaration_code_version_mismatch:${d.person_id}`);
    const k = `${d.person_id}:${d.code_version}`;
    if (seenPerson.has(k)) errors.push(`declaration_duplicate:${d.person_id}`);
    seenPerson.add(k);
    if (d.declared_at && d.declared_at.slice(0, 10) > (cfg.today ?? new Date().toISOString().slice(0, 10))) {
      errors.push(`declaration_in_future:${d.person_id}`);
    }
    if (cfg.require_declarations && d.declared_at
      && (d.evidence_ref ?? "").trim().length < 3) {
      errors.push(`declaration_evidence_required:${d.person_id}`);
    }
  }
  if (cfg.require_declarations && !(review.declarations ?? []).length) errors.push("declarations_required");
  if (agg.declarations_overdue > 0) errors.push("declarations_overdue");
  if (cfg.require_declarations && agg.declaration_rate !== null
    && agg.declaration_rate < (cfg.declaration_min_rate_pct ?? 100)) errors.push("declaration_rate_below_threshold");
  for (const c of review.conflicts ?? []) {
    if (!c.id?.trim() || !c.person_id?.trim() || c.description.trim().length < 3) {
      errors.push(`conflict_incomplete:${c.id || "?"}`);
    }
    if ((c.status === "open" || c.status === "escalated") && !c.owner_id && !review.escalation_owner_id) {
      errors.push(`conflict_owner_required:${c.id}`);
    }
    if (c.status === "escalated" && (!c.escalated_to_id || !c.escalated_at)) {
      errors.push(`conflict_escalation_incomplete:${c.id}`);
    }
    if ((c.status === "mitigated" || c.status === "closed") && (c.decision ?? "").trim().length < 3) {
      errors.push(`conflict_decision_required:${c.id}`);
    }
  }
  if (agg.conflicts_undeclared > 0) errors.push("conflict_undeclared_escalation_required");
  for (const id of agg.conflicts_escalation_due_refs) {
    if (!agg.conflicts_undeclared_refs.includes(id)) {
      errors.push(`conflict_escalation_due:${id}`);
    }
  }
  const criteria = review.supplier_criteria ?? [];
  if (cfg.require_supplier_criteria && !criteria.length) errors.push("supplier_criteria_required");
  const seenCrit = new Set<string>();
  let weight = 0;
  for (const c of criteria) {
    if (!c.key?.trim() || !c.label?.trim() || c.method.trim().length < 3 || !(c.weight > 0)
      || ((c.threshold ?? null) !== null && !(c.unit ?? "").trim())) {
      errors.push(`supplier_criterion_incomplete:${c.key || "?"}`);
    }
    if (seenCrit.has(c.key)) errors.push(`supplier_criterion_duplicate:${c.key}`);
    seenCrit.add(c.key); weight += c.weight || 0;
  }
  if (criteria.length && Math.abs(weight - 100) > 0.01) errors.push("supplier_criteria_weights_must_total_100");
  for (const a of review.supplier_assessments ?? []) {
    if (!seenCrit.has(a.criterion_key)) errors.push(`supplier_assessment_unknown_criterion:${a.criterion_key}`);
    if (a.verdict !== "not_assessed" && (!a.assessed_by || !a.assessed_at
      || (a.evidence_ref ?? "").trim().length < 3)) {
      errors.push(`supplier_assessment_incomplete:${a.supplier_id}:${a.criterion_key}`);
    }
    const crit = criteria.find((c) => c.key === a.criterion_key);
    if (crit && (crit.threshold ?? null) !== null && (a.score ?? null) !== null
      && (a.score as number) < (crit.threshold as number) && a.verdict === "pass") {
      errors.push(`supplier_assessment_below_threshold:${a.supplier_id}:${a.criterion_key}`);
    }
  }
  if (cfg.require_supplier_criteria && criteria.length && agg.supplier_total === 0) {
    errors.push("supplier_assessments_required");
  }
  if (cfg.require_supplier_criteria
    && (agg.supplier_coverage ?? 0) < (cfg.supplier_min_coverage_pct ?? 100)
    && agg.supplier_total > 0) {
    errors.push("supplier_coverage_below_threshold");
  }
  if (agg.supplier_failed > 0) errors.push("supplier_assessment_failed");
  return [...new Set(errors)];
}
export function sustainabilityErrors(
  metrics: SustainabilityMetric[],
  cfg: { require_sustainability: boolean; require_esg_classification?: boolean;
    require_esg_categories?: string[]; esg_review_cadence_months?: number;
    today?: string } = BUSINESS_CASE_SETTINGS,
): string[] {
  const errors: string[] = [];
  if (cfg.require_sustainability && !metrics.length) errors.push("sustainability_required");
  const seen = new Set<string>();
  for (const m of metrics) {
    if (!m.key.trim()) errors.push("sustainability_key_required");
    else if (seen.has(m.key)) errors.push(`sustainability_duplicate:${m.key}`);
    seen.add(m.key);
    if (m.value !== null && !Number.isFinite(m.value)) errors.push(`sustainability_value_invalid:${m.key}`);
    if (m.value !== null && !m.unit.trim()) errors.push(`sustainability_unit_required:${m.key}`);
    if (m.value !== null && m.source.trim().length < 3) errors.push(`sustainability_source_required:${m.key}`);
    if (m.value !== null && m.decision.trim().length < 3) errors.push(`sustainability_decision_required:${m.key}`);
    if ((m.baseline ?? null) !== null && m.source.trim().length < 3) errors.push(`sustainability_source_required:${m.key}`);
    if ((m.target ?? null) !== null && m.decision.trim().length < 3) errors.push(`sustainability_decision_required:${m.key}`);
    if ((m.target ?? null) !== null) {
      if (!(m.owner_id ?? "").trim()) errors.push(`sustainability_owner_required:${m.key}`);
      if (!m.target_date) errors.push(`sustainability_target_date_required:${m.key}`);
      if ((m.evidence_ref ?? "").trim().length < 3) errors.push(`sustainability_evidence_required:${m.key}`);
    }
    if (cfg.require_esg_classification && m.value !== null
      && (!m.category || !m.lifecycle_stage || !m.impact_direction
        || (m.measurement_method ?? "").trim().length < 3
        || !(m.period ?? "").trim()
        || ((m.category === "environmental") && (m.factor_ref ?? "").trim().length < 3))) {
      errors.push(`sustainability_classification_incomplete:${m.key}`);
    }
    if (cfg.require_esg_classification && m.value !== null && !m.review_date) {
      errors.push(`sustainability_review_required:${m.key}`);
    }
    if (cfg.require_esg_classification && m.review_date && m.status !== "achieved"
      && m.review_date < (cfg.today ?? new Date().toISOString().slice(0, 10))) {
      errors.push(`sustainability_review_overdue:${m.key}`);
    }
    if (m.review_date && m.target_date && m.review_date > m.target_date && m.status !== "achieved") {
      errors.push(`sustainability_review_after_target:${m.key}`);
    }
  }
  for (const cat of cfg.require_esg_categories ?? []) {
    if (!metrics.some((m) => m.category === cat && m.value !== null)) {
      errors.push(`sustainability_category_required:${cat}`);
    }
  }
  return [...new Set(errors)];
}
export function ethicsErrors(
  review: EthicsReview | null,
  cfg: { require_ethics_review: boolean } = BUSINESS_CASE_SETTINGS,
): string[] {
  if (!review) return cfg.require_ethics_review ? ["ethics_review_required"] : [];
  const errors: string[] = [];
  if (review.status === "blocked") errors.push("ethics_blocked");
  if (cfg.require_ethics_review && review.status !== "cleared" && review.status !== "blocked") {
    errors.push("ethics_review_not_cleared");
  }
  if (review.status === "cleared") {
    if (!review.conflicts_declared) errors.push("ethics_conflicts_not_declared");
    if (!review.reviewer_id) errors.push("ethics_reviewer_required");
    if (review.decision.trim().length < 3) errors.push("ethics_decision_required");
  }
  return errors;
}
/** One verdict for the case surface, reports and Ask/AI consumers. */
export function sustainabilityEthicsVerdict(
  metrics: SustainabilityMetric[],
  review: EthicsReview | null,
  cfg: { require_sustainability: boolean; require_ethics_review: boolean; today?: string }
    & EthicsSettings & { require_esg_classification?: boolean } = BUSINESS_CASE_SETTINGS,
): { errors: string[]; metrics: number; sourced_metrics: number; ethics_status: string; approvable: boolean;
     breaches: string[]; supplier_criteria: number; declaration_overdue: boolean; escalation_to: string | null;
     by_category: Record<string, number>; ethics_register: ReturnType<typeof ethicsRegisterAggregate>;
     impact: Array<Record<string, unknown>> } {
  const register = ethicsRegisterAggregate(review, cfg);
  const errors = [...sustainabilityErrors(metrics, cfg), ...ethicsErrors(review, cfg),
    ...ethicsRegisterErrors(review, cfg)];
  const breaches = metrics.filter((m) => m.value !== null && (m.threshold ?? null) !== null &&
    ((m.direction ?? "at_most") === "at_most" ? m.value > (m.threshold as number) : m.value < (m.threshold as number)))
    .map((m) => m.key);
  const today = cfg.today ?? new Date().toISOString().slice(0, 10);
  const declarationOverdue = !!review?.declaration_due_date && review.declaration_due_date < today &&
    review.status !== "cleared";
  if (declarationOverdue) errors.push("ethics_declaration_overdue");
  if (review?.status === "cleared" && review.code_of_conduct_ack === false) errors.push("code_of_conduct_not_acknowledged");
  return {
    errors: [...new Set(errors)],
    metrics: metrics.length,
    sourced_metrics: metrics.filter((m) => m.value === null || (m.source.trim().length >= 3 && m.decision.trim().length >= 3)).length,
    ethics_status: review?.status ?? "not_started",
    approvable: errors.length === 0,
    breaches,
    supplier_criteria: register.supplier_criteria_defined
      || metrics.filter((m) => (m.supplier_criterion ?? "").trim().length >= 3).length,
    declaration_overdue: declarationOverdue || register.declarations_overdue > 0,
    escalation_to: register.escalation_required
      ? (register.escalation_owner_id ?? "sponsor")
      : breaches.length || declarationOverdue || review?.status === "blocked" ? "sponsor" : null,
    by_category: metrics.reduce<Record<string, number>>((acc, m) => {
      const k = m.category ?? "unclassified"; acc[k] = (acc[k] ?? 0) + 1; return acc;
    }, {}),
    // Measured impact, never a bare classification: each figure keeps its
    // unit, source, factor, method, period and decision, with deviation
    // against baseline and target computed here (null when not computable).
    impact: metrics.map((m) => {
      const dev = (ref: number | null | undefined) =>
        m.value !== null && ref !== null && ref !== undefined && ref !== 0
          ? round2((100 * (m.value - ref)) / Math.abs(ref)) : null;
      return {
        key: m.key, category: m.category ?? null,
        lifecycle_stage: m.lifecycle_stage ?? null,
        impact_direction: m.impact_direction ?? null,
        value: m.value, unit: m.unit, source: m.source, decision: m.decision,
        baseline: m.baseline ?? null, target: m.target ?? null,
        deviation_vs_baseline_pct: dev(m.baseline),
        deviation_vs_target_pct: dev(m.target),
        threshold: m.threshold ?? null, direction: m.direction ?? "at_most",
        measurement_method: m.measurement_method ?? null,
        factor_ref: m.factor_ref ?? null, period: m.period ?? null,
        owner_id: m.owner_id ?? null, target_date: m.target_date ?? null,
        review_date: m.review_date ?? null,
        next_review_date: m.review_date
          ? addMonths(m.review_date, cfg.esg_review_cadence_months ?? 3) : null,
        evidence_ref: m.evidence_ref ?? null, status: m.status ?? null,
      };
    }),
    ethics_register: register,
  };
}


/** ------------------------------------------------------------------
 * Project initiation completion (single owner: this carrier).
 *
 * The demand/intake copy in the path carrier carries only a requested
 * amount and, on acceptance, a funding amount. It is a consumer, never
 * a second business case: options, feasibility, assumptions, funding
 * detail, benefit measures and the approved baseline live here and are
 * read through the contract below. Nothing in the consumer may store
 * its own copy of these fields.
 * ------------------------------------------------------------------ */
export const BUSINESS_CASE_CONSUMPTION_CONTRACT = {
  owner: "pmo_business_cases",
  source_paths: ["/pmo-business-cases", "/pmo-business-cases/{id}", "/pmo-business-cases/leakage-register"],
  consumer_reads: ["id", "project_id", "portfolio_code", "status", "recommended_key",
    "approved_baseline", "benefit_dashboard", "feasibility", "funding"],
  consumer_must_not_store: ["options", "assumptions", "benefit_lines", "sustainability_metrics"],
  demand_fields_stay_in_consumer: ["requested_amount", "funding_amount"],
} as const;

export interface BusinessCaseAssumption {
  key: string; text: string; owner_id?: string | null;
  validate_by?: string | null; status?: "open" | "validated" | "invalidated";
}
export interface BusinessCaseFunding {
  source: string; amount: number; currency: string;
  secured: boolean; tranche?: string | null; available_from?: string | null;
}
export type FeasibilityDimension =
  "technical" | "commercial" | "financial" | "operational" | "legal" | "environmental" | "schedule";
export interface FeasibilityAssessment {
  dimension: FeasibilityDimension;
  verdict: "feasible" | "feasible_with_conditions" | "not_feasible" | "not_assessed";
  evidence: string; conditions?: string | null; assessed_by?: string | null; assessed_at?: string | null;
}
export interface InitiationCase extends BusinessCase {
  assumptions?: BusinessCaseAssumption[];
  funding?: BusinessCaseFunding | null;
  feasibility?: FeasibilityAssessment[];
  benefit_lines?: BenefitMeasure[];
}

/** Feasibility/options completeness: every option described, exactly one
 * do-nothing, assumptions owned and dated, funding named and covering the
 * recommended option, and no dimension left not_feasible/not_assessed when
 * the stored settings require a full feasibility pass. */
export function feasibilityErrors(
  bc: InitiationCase,
  cfg: { require_feasibility?: boolean; require_funding?: boolean } = {},
): string[] {
  const errors: string[] = [];
  const doNothing = bc.options.filter((o) => o.is_do_nothing);
  if (doNothing.length > 1) errors.push("do_nothing_option_not_unique");
  const keys = new Set<string>();
  for (const o of bc.options) {
    if (keys.has(o.key)) errors.push(`option_duplicate:${o.key}`);
    keys.add(o.key);
  }
  for (const a of bc.assumptions ?? []) {
    if (!a.key.trim() || a.text.trim().length < 3) errors.push(`assumption_incomplete:${a.key || "?"}`);
    if (a.status === "invalidated") errors.push(`assumption_invalidated:${a.key}`);
  }
  if (cfg.require_funding) {
    const f = bc.funding;
    if (!f || f.source.trim().length < 3 || !(f.amount > 0) || !/^[A-Z]{3}$/.test(f.currency)) {
      errors.push("funding_required");
    } else {
      const rec = bc.options.find((o) => o.key === bc.recommended_key);
      if (rec && f.amount < rec.cost) errors.push("funding_below_recommended_cost");
      if (!f.secured) errors.push("funding_not_secured");
    }
  }
  if (cfg.require_feasibility) {
    const dims: FeasibilityDimension[] =
      ["technical", "commercial", "financial", "operational", "legal", "environmental", "schedule"];
    for (const d of dims) {
      const a = (bc.feasibility ?? []).find((x) => x.dimension === d);
      if (!a || a.verdict === "not_assessed") errors.push(`feasibility_not_assessed:${d}`);
      else if (a.verdict === "not_feasible") errors.push(`feasibility_not_feasible:${d}`);
      else if (a.evidence.trim().length < 3) errors.push(`feasibility_evidence_required:${d}`);
      else if (a.verdict === "feasible_with_conditions" && (a.conditions ?? "").trim().length < 3) {
        errors.push(`feasibility_conditions_required:${d}`);
      }
    }
  }
  return [...new Set(errors)];
}

/** One benefit measure: what is measured, from which baseline, to which
 * target, by when, owned by whom and read from which source. `planned`
 * stays the expected value so leakage keeps one meaning. */
export interface BenefitMeasure extends BenefitLine {
  measure?: string; unit?: string;
  baseline_value?: number | null; baseline_date?: string | null;
  target_value?: number | null; target_date?: string | null;
  owner_id?: string | null; source?: string;
}
export function benefitMeasureErrors(lines: BenefitMeasure[]): string[] {
  const errors: string[] = [];
  for (const l of lines) {
    const complete = (l.measure ?? "").trim().length >= 3 && (l.unit ?? "").trim().length >= 1
      && l.baseline_value != null && !!l.baseline_date
      && (l.target_value ?? l.planned) != null && !!l.target_date
      && !!(l.owner_id ?? "").trim() && (l.source ?? "").trim().length >= 3;
    if (!complete) errors.push(`benefit_measure_incomplete:${l.key}`);
    if (l.baseline_date && l.target_date && l.target_date < l.baseline_date) {
      errors.push(`benefit_target_before_baseline:${l.key}`);
    }
  }
  return errors;
}

/** PMO/dashboard read model: expected, realised and deviation per benefit
 * and in total. Deviation is realised minus expected; a benefit with no
 * expected value reports a null percentage, never zero. */
export function benefitRealizationDashboard(lines: BenefitMeasure[]) {
  const items = lines.map((l) => {
    const expected = round2(l.target_value ?? l.planned);
    const realised = round2(l.realised);
    const deviation = round2(realised - expected);
    return {
      key: l.key, measure: l.measure ?? null, unit: l.unit ?? null,
      baseline_value: l.baseline_value ?? null, baseline_date: l.baseline_date ?? null,
      expected, target_date: l.target_date ?? null, realised, deviation,
      deviation_pct: expected !== 0 ? round2((100 * deviation) / Math.abs(expected)) : null,
      status: deviation >= 0 ? "on_or_above_target" : "below_target",
      owner_id: l.owner_id ?? null, source: l.source ?? null, cause: l.cause,
    };
  });
  const expected = round2(items.reduce((s, i) => s + i.expected, 0));
  const realised = round2(items.reduce((s, i) => s + i.realised, 0));
  const deviation = round2(realised - expected);
  return {
    items,
    totals: {
      expected, realised, deviation,
      deviation_pct: expected !== 0 ? round2((100 * deviation) / Math.abs(expected)) : null,
      below_target: items.filter((i) => i.deviation < 0).length,
    },
  };
}

/** Approved baseline + change control. Approval freezes a snapshot; a
 * later change is a change request with an impact assessment against
 * that frozen baseline, which is preserved verbatim. A material change
 * (cost, benefit or funding moving past the stored threshold, or the
 * recommendation changing) needs gate reaffirmation before it applies. */
export interface ApprovedBaseline {
  version: number; approved_by: string | null; approved_at: string | null;
  snapshot: Record<string, unknown>;
}
export function assessBusinessCaseChange(input: {
  baseline: ApprovedBaseline | null;
  current: { recommended_key: string | null; options: BusinessCaseOption[]; funding?: BusinessCaseFunding | null };
  proposed: { recommended_key: string | null; options: BusinessCaseOption[]; funding?: BusinessCaseFunding | null };
  change_request: { reference: string; reason: string; requested_by: string } | null;
  materiality_pct?: number;
}) {
  const errors: string[] = [];
  if (!input.baseline) errors.push("approved_baseline_required");
  if (!input.change_request || input.change_request.reference.trim().length < 3
    || input.change_request.reason.trim().length < 3 || !input.change_request.requested_by.trim()) {
    errors.push("change_request_required");
  }
  const totals = (x: typeof input.current) => {
    const rec = x.options.find((o) => o.key === x.recommended_key);
    return { cost: rec?.cost ?? 0, benefit: rec?.benefit ?? 0, funding: x.funding?.amount ?? 0 };
  };
  const before = totals(input.current);
  const after = totals(input.proposed);
  const pct = (a: number, b: number) => (a === 0 ? (b === 0 ? 0 : 100) : round2((100 * Math.abs(b - a)) / Math.abs(a)));
  const impact = {
    cost_delta: round2(after.cost - before.cost), cost_delta_pct: pct(before.cost, after.cost),
    benefit_delta: round2(after.benefit - before.benefit), benefit_delta_pct: pct(before.benefit, after.benefit),
    funding_delta: round2(after.funding - before.funding), funding_delta_pct: pct(before.funding, after.funding),
    recommendation_changed: input.current.recommended_key !== input.proposed.recommended_key,
  };
  const threshold = input.materiality_pct ?? 10;
  const material = impact.recommendation_changed
    || impact.cost_delta_pct > threshold || impact.benefit_delta_pct > threshold
    || impact.funding_delta_pct > threshold;
  return {
    errors,
    impact,
    material,
    requires_gate_reaffirmation: material,
    baseline_preserved: true,
    baseline_version: input.baseline?.version ?? null,
    may_apply: errors.length === 0 && !material,
  };
}

/** Gate reaffirmation: the gate re-confirms the (possibly changed) case
 * only with a named gate, a decision maker who is not the change
 * requester, and the baseline version it reaffirmed. */
export function gateReaffirmationErrors(input: {
  gate: string; decided_by: string; requested_by: string;
  decision: "reaffirmed" | "rejected" | "deferred"; baseline_version: number | null;
}): string[] {
  const errors: string[] = [];
  if (input.gate.trim().length < 3) errors.push("gate_required");
  if (!input.decided_by.trim()) errors.push("gate_decider_required");
  if (input.decided_by && input.decided_by === input.requested_by) errors.push("gate_decider_is_requester");
  if (input.baseline_version == null) errors.push("baseline_version_required");
  return errors;
}

/* ------------------------------------------------------------------ */
/* INIT-02: Business Case, feasibility, Charter/Mandate, benefits,    */
/* tolerance/financial limits, roles (decisions 317-320), gate review */
/* and AI/Ask draft support. One case, one generated Charter view:    */
/* no parallel register, document copy or finance engine. The         */
/* financial tolerance contract itself lives in carrier #3914         */
/* (plc-finance); this module carries the case-side limits and the    */
/* verdict the PMO dashboard, reports and Ask consume.                */
/* ------------------------------------------------------------------ */

export interface SponsorAssignment {
  user_id: string;
  lead: boolean;
  deputy_id?: string | null;
}
export interface CharterMandate {
  purpose: string;
  scope_in: string;
  scope_out?: string;
  governance?: string;
  mandate: string;
  /** One Executive: board chair and Business Case owner (decision 318). */
  executive_id: string | null;
  /** Senior User owns benefits and acceptance. */
  senior_user_id: string | null;
  /** Senior Supplier owns feasibility, resources and quality. */
  senior_supplier_id: string | null;
  pm_id: string | null;
  board_quorum?: number | null;
  tolerances: { cost_pct: number; time_pct: number; benefit_pct: number; risk_pct: number };
  financial: { budget_cap: number; contingency_pct: number; approval_limit: number; currency: string };
  delegation?: { delegate_id: string; scope: string; expires_at?: string | null } | null;
  signed_by_sponsor?: boolean;
  signed_at?: string | null;
}
export interface Initiation {
  problem_statement?: string;
  opportunity?: string;
  assumptions?: { key: string; text: string; source: string; owner_role: string }[];
  /** Every project has a Sponsor; several may serve, exactly one lead. */
  sponsors?: SponsorAssignment[];
  charter?: CharterMandate | null;
}
export interface InitiationCfg {
  require_charter_mandate: boolean;
  require_assumptions: boolean;
}

/** Named completeness errors for the initiation package, stable order. */
export function initiationErrors(init: Initiation | null | undefined, cfg: InitiationCfg = BUSINESS_CASE_SETTINGS): string[] {
  const errors: string[] = [];
  const i = init ?? {};
  const sponsors = i.sponsors ?? [];
  if (sponsors.length && sponsors.filter((s) => s.lead).length !== 1) errors.push("sponsor_lead_required");
  if (new Set(sponsors.map((s) => s.user_id)).size !== sponsors.length) errors.push("sponsor_duplicate");
  if (cfg.require_assumptions) {
    if ((i.problem_statement ?? "").trim().length < 10 && (i.opportunity ?? "").trim().length < 10) {
      errors.push("problem_or_opportunity_required");
    }
    if (!(i.assumptions ?? []).length) errors.push("assumptions_required");
    for (const a of i.assumptions ?? []) {
      if (a.text.trim().length < 3 || a.source.trim().length < 3) errors.push(`assumption_source_required:${a.key}`);
    }
  }
  if (cfg.require_charter_mandate) {
    const c = i.charter;
    if (!sponsors.length) errors.push("sponsor_required");
    if (!c) errors.push("charter_mandate_required");
    else {
      if (c.purpose.trim().length < 10) errors.push("charter_purpose_required");
      if (c.scope_in.trim().length < 3) errors.push("charter_scope_required");
      if (c.mandate.trim().length < 10) errors.push("mandate_required");
      if (!c.executive_id) errors.push("executive_required");
      if (!c.senior_user_id) errors.push("senior_user_required");
      if (!c.senior_supplier_id) errors.push("senior_supplier_required");
      if (!c.pm_id) errors.push("pm_required");
      if (c.executive_id && c.executive_id === c.pm_id) errors.push("executive_must_not_be_pm");
      if (!(c.financial.budget_cap > 0)) errors.push("budget_cap_required");
      if (!(c.financial.approval_limit > 0) || c.financial.approval_limit > c.financial.budget_cap) {
        errors.push("approval_limit_invalid");
      }
      for (const [k, v] of Object.entries(c.tolerances)) {
        if (!Number.isFinite(v) || v < 0 || v > 100) errors.push(`tolerance_invalid:${k}`);
      }
      if (!c.signed_by_sponsor) errors.push("charter_not_signed_by_sponsor");
    }
  }
  return [...new Set(errors)];
}

/**
 * The Charter/Mandate as a generated view of the one case (never a second
 * document to keep in sync): the lead Sponsor signs and delegates authority
 * to the PM inside the stated tolerances and financial limits; the
 * Executive chairs the board and owns the Business Case; Senior User owns
 * benefits/acceptance; Senior Supplier owns feasibility/resources/quality.
 * A Controlling PMO governs above the PM but never overrides the Sponsor,
 * the board or independent acceptance.
 */
export function charterMandateView(title: string, init: Initiation | null | undefined,
  recommendedKey: string | null): Record<string, unknown> | null {
  const c = init?.charter;
  if (!c) return null;
  const lead = (init?.sponsors ?? []).find((s) => s.lead) ?? null;
  return {
    title, generated_from: "business_case", recommended_key: recommendedKey,
    purpose: c.purpose, scope_in: c.scope_in, scope_out: c.scope_out ?? "",
    governance: c.governance ?? "", mandate: c.mandate,
    roles: {
      lead_sponsor_id: lead?.user_id ?? null, sponsor_deputy_id: lead?.deputy_id ?? null,
      sponsors: init?.sponsors ?? [],
      executive_id: c.executive_id, board_chair: "executive", business_case_owner: "executive",
      senior_user_id: c.senior_user_id, benefits_and_acceptance_owner: "senior_user",
      senior_supplier_id: c.senior_supplier_id, feasibility_resources_quality_owner: "senior_supplier",
      pm_id: c.pm_id, board_quorum: c.board_quorum ?? null,
    },
    pm_authority: { tolerances: c.tolerances, financial: c.financial,
      delegated_by: "lead_sponsor", signed_by_sponsor: c.signed_by_sponsor === true, signed_at: c.signed_at ?? null },
    delegation: c.delegation ?? null,
    pmo_controlling: { governs_above_pm: true, overrides_sponsor: false,
      overrides_board: false, overrides_independent_acceptance: false },
    escalation: { within_tolerance: "pm_manages_and_reports",
      forecast_breach: "escalate_to_sponsor_and_board_before_commitment",
      actual_breach: "stop_increase_until_board_decision", silence_is_approval: false },
  };
}

/** Sensitivity of the recommended option: NPV range when cost/benefit move
 * by the stored percent, and the benefit scale at which NPV breaks even. */
export function sensitivityAnalysis(o: BusinessCaseOption & { cash_flows?: CashFlow[] },
  cfg: EconomicsSettings = ECONOMICS_DEFAULTS, pct: number = BUSINESS_CASE_SETTINGS.sensitivity_pct):
  { pct: number; base_npv: number; downside_npv: number; upside_npv: number; break_even_benefit_scale: number | null } {
  const flows = optionFlows(o);
  const scale = (costF: number, benF: number) => flows.map((f) => ({ ...f, cost: f.cost * costF, benefit: f.benefit * benF }));
  const p = Math.min(100, Math.max(0, pct)) / 100;
  const pvCost = npv(scale(1, 0), cfg.discount_rate_pct);
  const pvBenefit = npv(scale(0, 1), cfg.discount_rate_pct);
  return {
    pct, base_npv: npv(flows, cfg.discount_rate_pct),
    downside_npv: npv(scale(1 + p, 1 - p), cfg.discount_rate_pct),
    upside_npv: npv(scale(1 - p, 1 + p), cfg.discount_rate_pct),
    break_even_benefit_scale: pvBenefit > 0 ? round2(-pvCost / pvBenefit) : null,
  };
}

/** Case-side tolerance/financial verdict; the commitment contract that
 * consumes these limits is #3914 plc-finance. Forecast breach escalates
 * before commitment; budget-cap breach stops increase until a decision. */
export function toleranceFinancialVerdict(init: Initiation | null | undefined,
  forecast: { cost: number; benefit: number; base_cost: number; base_benefit: number }):
  { verdict: "within_tolerance" | "escalate_before_commitment" | "stop_until_decision" | "unavailable";
    cost_deviation_pct: number | null; benefit_deviation_pct: number | null; escalate_to: string | null; reasons: string[] } {
  const c = init?.charter;
  if (!c) return { verdict: "unavailable", cost_deviation_pct: null, benefit_deviation_pct: null,
    escalate_to: null, reasons: ["charter_mandate_missing"] };
  const dev = (actual: number, base: number) => base > 0 ? round2((100 * (actual - base)) / base) : null;
  const costDev = dev(forecast.cost, forecast.base_cost);
  const benDev = dev(forecast.benefit, forecast.base_benefit);
  const reasons: string[] = [];
  if (forecast.cost > c.financial.budget_cap) reasons.push("budget_cap_breach");
  if (costDev !== null && costDev > c.tolerances.cost_pct) reasons.push("cost_tolerance_breach");
  if (benDev !== null && benDev < -c.tolerances.benefit_pct) reasons.push("benefit_tolerance_breach");
  if (reasons.includes("budget_cap_breach")) {
    return { verdict: "stop_until_decision", cost_deviation_pct: costDev, benefit_deviation_pct: benDev,
      escalate_to: "executive_board", reasons };
  }
  if (reasons.length) {
    return { verdict: "escalate_before_commitment", cost_deviation_pct: costDev, benefit_deviation_pct: benDev,
      escalate_to: "lead_sponsor", reasons };
  }
  return { verdict: "within_tolerance", cost_deviation_pct: costDev, benefit_deviation_pct: benDev,
    escalate_to: null, reasons };
}

/** Duplicate unification key: one case per project, else portfolio + title. */
export function duplicateCaseKey(c: { project_id?: string | null; portfolio_code?: string | null; title_en: string }): string {
  if (c.project_id) return `project:${c.project_id}`;
  const title = c.title_en.trim().toLowerCase().replace(/\s+/g, " ");
  return `portfolio:${(c.portfolio_code ?? "").trim().toLowerCase()}:${title}`;
}
export function findDuplicateCases<T extends { id: string; status: string; project_id?: string | null;
  portfolio_code?: string | null; title_en: string }>(cases: T[]): { key: string; ids: string[] }[] {
  const byKey = new Map<string, string[]>();
  for (const c of cases.filter((x) => x.status !== "rejected")) {
    const k = duplicateCaseKey(c);
    byKey.set(k, [...(byKey.get(k) ?? []), c.id]);
  }
  return [...byKey.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => ({ key, ids }));
}

/** Gate re-review of feasibility/benefits at each gate: continue only when
 * the case is approved, leakage is inside the warning threshold, the
 * sustainability/ethics gate is approvable and tolerance holds. */
export function gateReviewVerdict(input: { status: string; leakage_warning: boolean;
  sustainability_approvable: boolean; tolerance_verdict: string; pir_status: string }):
  { verdict: "continue" | "conditional" | "stop" | "not_started"; reasons: string[]; escalate_to: string | null } {
  const reasons: string[] = [];
  if (input.status !== "approved") return { verdict: "not_started", reasons: ["case_not_approved"], escalate_to: null };
  if (!input.sustainability_approvable) reasons.push("sustainability_ethics_gate");
  if (input.tolerance_verdict === "stop_until_decision") reasons.push("tolerance_stop");
  if (reasons.length) return { verdict: "stop", reasons, escalate_to: "executive_board" };
  if (input.leakage_warning) reasons.push("benefits_leakage_warning");
  if (input.tolerance_verdict === "escalate_before_commitment") reasons.push("tolerance_escalation");
  if (input.pir_status === "overdue") reasons.push("pir_overdue");
  if (reasons.length) return { verdict: "conditional", reasons, escalate_to: "lead_sponsor" };
  return { verdict: "continue", reasons, escalate_to: null };
}

/**
 * AI/Ask Fully Supporting, draft only (INIT-AI): analysis and a Draft
 * Business Case / initiation package under the requesting user's own
 * permissions, every proposed value carrying its source (or explicitly
 * unavailable, never invented), a before/after Diff per hunk, and
 * Review/Approve by role. AI never approves, submits, sends or activates.
 */
export function aiBusinessCaseDraftProposal(input: {
  actor_permissions: string[];
  hunks: { field: string; before: unknown; after: unknown; source: string | null; confidence: number }[];
  idempotency_key: string;
}): { draft_only: true; can_approve: false; can_submit: false; can_send: false; can_activate: false;
     errors: string[]; diff: typeof input.hunks; unavailable_fields: string[];
     review_roles: string[]; approve_roles: string[]; idempotency_key: string; undo_before_approval: true } {
  const errors: string[] = [];
  if (!input.actor_permissions.includes("benefits_realization:view") &&
      !input.actor_permissions.includes("admin.settings:view")) errors.push("actor_permission_required");
  if (!input.actor_permissions.includes("draft:edit")) errors.push("draft_edit_permission_required");
  if (!input.idempotency_key.trim()) errors.push("idempotency_key_required");
  const unavailable = input.hunks.filter((h) => !h.source).map((h) => h.field);
  for (const h of input.hunks) {
    if (h.confidence < 0 || h.confidence > 1) errors.push(`confidence_invalid:${h.field}`);
  }
  return {
    draft_only: true, can_approve: false, can_submit: false, can_send: false, can_activate: false,
    errors: [...new Set(errors)], diff: input.hunks, unavailable_fields: unavailable,
    review_roles: ["senior_user", "senior_supplier", "pmo_controlling"],
    approve_roles: ["executive", "lead_sponsor"],
    idempotency_key: input.idempotency_key, undo_before_approval: true,
  };
}

/** PMO/Dashboard summary over the enriched cases: counts by status and
 * gate verdict, leakage warnings, sustainability breaches, duplicates. */
export function pmoDashboardSummary(cases: { status: string;
  leakage?: { warning: boolean }; sustainability?: { approvable: boolean; breaches?: string[] };
  gate_review?: { verdict: string }; pir?: { status: string } }[],
  duplicates: { key: string; ids: string[] }[] = []): Record<string, unknown> {
  const count = (f: (c: (typeof cases)[number]) => boolean) => cases.filter(f).length;
  return {
    total: cases.length,
    by_status: { draft: count((c) => c.status === "draft"), submitted: count((c) => c.status === "submitted"),
      approved: count((c) => c.status === "approved"), rejected: count((c) => c.status === "rejected") },
    gate: { continue: count((c) => c.gate_review?.verdict === "continue"),
      conditional: count((c) => c.gate_review?.verdict === "conditional"),
      stop: count((c) => c.gate_review?.verdict === "stop") },
    leakage_warnings: count((c) => c.leakage?.warning === true),
    sustainability_blocked: count((c) => c.sustainability?.approvable === false),
    sustainability_breaches: cases.reduce((s, c) => s + (c.sustainability?.breaches?.length ?? 0), 0),
    pir_overdue: count((c) => c.pir?.status === "overdue"),
    duplicates,
  };
}

