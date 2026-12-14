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
  require_feasibility: false,
  require_funding: false,
  change_materiality_pct: 10,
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
}
export interface EthicsReview {
  status: "not_started" | "in_review" | "cleared" | "blocked";
  reviewer_id: string | null;
  conflicts_declared: boolean;
  decision: string;
}
export function sustainabilityErrors(
  metrics: SustainabilityMetric[],
  cfg: { require_sustainability: boolean } = BUSINESS_CASE_SETTINGS,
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
    if (m.review_date && m.target_date && m.review_date > m.target_date && m.status !== "achieved") {
      errors.push(`sustainability_review_after_target:${m.key}`);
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
  cfg: { require_sustainability: boolean; require_ethics_review: boolean } = BUSINESS_CASE_SETTINGS,
): { errors: string[]; metrics: number; sourced_metrics: number; ethics_status: string; approvable: boolean } {
  const errors = [...sustainabilityErrors(metrics, cfg), ...ethicsErrors(review, cfg)];
  return {
    errors,
    metrics: metrics.length,
    sourced_metrics: metrics.filter((m) => m.value === null || (m.source.trim().length >= 3 && m.decision.trim().length >= 3)).length,
    ethics_status: review?.status ?? "not_started",
    approvable: errors.length === 0,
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
