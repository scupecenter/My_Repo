/**
 * Exception and benefit (PMO8-20261214-04): manage-by-exception over the
 * benefits register this carrier owns. A forecast breach of any agreed
 * tolerance (time, cost, scope, quality, risk, benefit) raises an exception
 * to the next governance level with a complete exception report; a benefit
 * shortfall is an exception in its own right, owned by the benefit owner.
 * Nothing here approves anything: the report proposes, a human decides.
 * Reporting is safe-on by default; enforcement stays an admin choice.
 */
export const EXCEPTION_BENEFIT_SETTINGS = {
  enabled: true,
  require_exception_report_on_breach: true,
  benefit_shortfall_warn_pct: 10,
  benefit_shortfall_exception_pct: 20,
  decision_due_days: 5,
  labels: { en: "Exception and benefit", ar: "الاستثناء والمنفعة" },
} as const;

export type ToleranceDimension = "time" | "cost" | "scope" | "quality" | "risk" | "benefit";
export type ExceptionLevel = "within_tolerance" | "stage" | "project" | "board";

export interface ToleranceForecast {
  dimension: ToleranceDimension;
  tolerance_pct: number;
  forecast_variance_pct: number;
}

export interface ExceptionVerdict {
  level: ExceptionLevel;
  breached: ToleranceDimension[];
  worst_breach_pct: number;
  exception_report_required: boolean;
  auto_approved: false;
  owner_role: "project_manager" | "executive" | "board";
}

/** Breach of tolerance escalates one level per doubling of the worst breach. */
export function evaluateException(
  forecasts: ToleranceForecast[],
  cfg: { require_exception_report_on_breach: boolean } = EXCEPTION_BENEFIT_SETTINGS,
): ExceptionVerdict {
  const breached = forecasts.filter((f) => Math.abs(f.forecast_variance_pct) > Math.abs(f.tolerance_pct));
  const worst = breached.reduce((m, f) => Math.max(m, Math.abs(f.forecast_variance_pct) - Math.abs(f.tolerance_pct)), 0);
  const level: ExceptionLevel = !breached.length ? "within_tolerance" : worst >= 20 ? "board" : worst >= 10 ? "project" : "stage";
  return {
    level,
    breached: breached.map((f) => f.dimension),
    worst_breach_pct: Math.round(worst * 100) / 100,
    exception_report_required: breached.length > 0 && cfg.require_exception_report_on_breach,
    auto_approved: false,
    owner_role: level === "board" ? "board" : level === "project" ? "executive" : "project_manager",
  };
}

export interface BenefitForecast { planned: number; forecast_realised: number; owner_id: string | null }

/** Benefit shortfall: warning past the warn line, exception past the exception line. */
export function benefitException(
  b: BenefitForecast,
  cfg: { benefit_shortfall_warn_pct: number; benefit_shortfall_exception_pct: number } = EXCEPTION_BENEFIT_SETTINGS,
): { shortfall_pct: number | null; status: "on_track" | "warning" | "exception"; errors: string[] } {
  const errors: string[] = [];
  if (!b.owner_id) errors.push("benefit_owner_required");
  if (b.planned <= 0) return { shortfall_pct: null, status: "on_track", errors };
  const shortfall = Math.round(((100 * Math.max(0, b.planned - b.forecast_realised)) / b.planned) * 100) / 100;
  return {
    shortfall_pct: shortfall,
    status: shortfall >= cfg.benefit_shortfall_exception_pct ? "exception" : shortfall >= cfg.benefit_shortfall_warn_pct ? "warning" : "on_track",
    errors,
  };
}

export interface ExceptionReport {
  cause: string;
  impact: string;
  options: string[];
  recommendation: string;
  benefit_impact: string;
  decision_needed_by: string | null;
}

/** An exception report is complete only with cause, impact, options,
 *  recommendation, benefit impact and a decision date. */
export function exceptionReportErrors(r: ExceptionReport): string[] {
  const errors: string[] = [];
  if (r.cause.trim().length < 10) errors.push("cause_required");
  if (r.impact.trim().length < 10) errors.push("impact_required");
  if (r.options.length < 2) errors.push("options_required");
  if (r.recommendation.trim().length < 10) errors.push("recommendation_required");
  if (!r.benefit_impact.trim()) errors.push("benefit_impact_required");
  if (!r.decision_needed_by) errors.push("decision_date_required");
  return errors;
}
