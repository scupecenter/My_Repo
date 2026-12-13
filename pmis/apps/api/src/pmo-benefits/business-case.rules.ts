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
  labels: { en: "Business case and post-implementation review", ar: "دراسة الجدوى ومراجعة ما بعد التنفيذ" },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

export interface BusinessCaseOption {
  key: string;
  is_do_nothing: boolean;
  cost: number;
  benefit: number;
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
