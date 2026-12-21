/**
 * Telecom metrics dictionary additions + goal investment completeness (migration 11613,
 * P1 points 14 and 22). The dictionary rows seeded by 11613 into pmo_metric_definitions
 * mirror TELECOM_METRICS below one for one: one source, bilingual names, the formula in
 * words, and whether the value recomputes from inputs already in the system. A metric
 * whose inputs do not exist yet is seeded not-recomputable with its dependency named,
 * never with a made-up number. Pure rules: the same math the compute door applies.
 */

export interface TelecomMetricDefinition {
  key: string;
  name_en: string;
  name_ar: string;
  formula: string;
  unit: "count" | "percent" | "ratio" | "days" | "currency";
  recomputable: boolean;
  dependency: string | null;
}

export const TELECOM_METRICS: TelecomMetricDefinition[] = [
  { key: "on_air_planned", name_en: "On-Air planned", name_ar: "المخطط للربط On-Air", formula: "Sites whose planned On-Air date is on or before the reference date, in scope.", unit: "count", recomputable: true, dependency: null },
  { key: "on_air_actual", name_en: "On-Air actual", name_ar: "المنجز للربط On-Air", formula: "Sites whose actual On-Air date is on or before the reference date, in scope.", unit: "count", recomputable: true, dependency: null },
  { key: "on_air_rate_pct", name_en: "On-Air rate", name_ar: "نسبة إنجاز الربط On-Air", formula: "100 times On-Air actual over On-Air planned; 0 when nothing is planned yet.", unit: "percent", recomputable: true, dependency: null },
  { key: "on_air_forecast", name_en: "On-Air forecast", name_ar: "توقع الربط On-Air", formula: "Actual plus the trailing weekly On-Air rate times the forecast horizon in weeks, capped at the planned total.", unit: "count", recomputable: true, dependency: null },
  { key: "grid_power_ready_pct", name_en: "Grid power ready", name_ar: "جاهزية طاقة الشبكة", formula: "100 times sites with the grid_power scope complete over sites with grid_power in scope.", unit: "percent", recomputable: true, dependency: null },
  { key: "optical_fiber_ready_pct", name_en: "Optical fiber ready", name_ar: "جاهزية الألياف الضوئية", formula: "100 times sites with the optical_fiber scope complete over sites with optical_fiber in scope.", unit: "percent", recomputable: true, dependency: null },
  { key: "cw_complete_pct", name_en: "CW complete", name_ar: "اكتمال الأعمال المدنية CW", formula: "100 times sites with civil works complete over sites with civil works in scope.", unit: "percent", recomputable: true, dependency: null },
  { key: "te_complete_pct", name_en: "TE complete", name_ar: "اكتمال الأعمال الفنية TE", formula: "100 times sites with technical engineering complete over sites with TE in scope.", unit: "percent", recomputable: true, dependency: null },
  { key: "hoto_complete_pct", name_en: "HOTO complete", name_ar: "اكتمال التسليم والاستلام HOTO", formula: "100 times sites handed over and taken over over sites due for handover.", unit: "percent", recomputable: true, dependency: null },
  { key: "cost_per_on_air", name_en: "Cost per On-Air site", name_ar: "تكلفة الموقع المربوط On-Air", formula: "Recognised delivery cost in scope over On-Air actual; null until finance cost lands.", unit: "currency", recomputable: false, dependency: "finance cost carrier" },
  { key: "contractor_on_air_share_pct", name_en: "Contractor On-Air share", name_ar: "حصة المقاول من الربط On-Air", formula: "100 times On-Air sites delivered by the contractor over On-Air actual in scope.", unit: "percent", recomputable: true, dependency: null },
  { key: "contractor_late_pct", name_en: "Contractor late sites", name_ar: "مواقع المقاول المتأخرة", formula: "100 times contractor sites past their planned On-Air date and not yet On-Air over contractor sites due.", unit: "percent", recomputable: true, dependency: null },
];

/** Full settings for the telecom dictionary surface; off by default, bilingual labels. */
export const TELECOM_METRICS_SETTINGS = {
  enabled: false,
  forecast_horizon_weeks: 4,
  trailing_rate_weeks: 4,
  show_not_recomputable: true,
  labels: {
    en: "Telecom metrics dictionary",
    ar: "قاموس مؤشرات الاتصالات",
  },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Percent complete of one scope; null when nothing is in scope (never a made-up 0/100). */
export function scopeReadyPct(complete: number, inScope: number): number | null {
  if (inScope <= 0) return null;
  return round2((100 * Math.min(complete, inScope)) / inScope);
}

export function onAirRatePct(actual: number, planned: number): number {
  if (planned <= 0) return 0;
  return round2((100 * actual) / planned);
}

/**
 * Linear On-Air forecast: actual + trailing weekly rate x horizon, capped at planned
 * total and never below actual. The rate is sites per week over the trailing window.
 */
export function onAirForecast(input: {
  actual: number;
  plannedTotal: number;
  trailingOnAir: number;
  trailingWeeks: number;
  horizonWeeks: number;
}): number {
  const rate = input.trailingWeeks > 0 ? input.trailingOnAir / input.trailingWeeks : 0;
  const projected = input.actual + rate * Math.max(0, input.horizonWeeks);
  return Math.round(Math.min(input.plannedTotal, Math.max(input.actual, projected)));
}

/** Cost per On-Air site; null when no site is On-Air yet or cost is unknown. */
export function costPerOnAir(totalCost: number | null, onAirActual: number): number | null {
  if (totalCost === null || onAirActual <= 0) return null;
  return round2(totalCost / onAirActual);
}

/**
 * Goal link completeness (point 22): a goal is fully linked when it carries at least
 * one investment, one funding source and one benefit link. Returns what is missing,
 * in a stable order, so the Goals UI can name the gap instead of hiding it.
 */
export interface GoalLinks {
  investments: number;
  funding_sources: number;
  benefits: number;
  projects: number;
}

export function goalLinkGaps(links: GoalLinks): string[] {
  const gaps: string[] = [];
  if (links.investments <= 0) gaps.push("investment");
  if (links.funding_sources <= 0) gaps.push("funding");
  if (links.benefits <= 0) gaps.push("benefits");
  if (links.projects <= 0) gaps.push("project");
  return gaps;
}

export function goalFullyLinked(links: GoalLinks): boolean {
  return goalLinkGaps(links).length === 0;
}

/** Share of goals fully linked, percent; null when there are no goals. */
export function goalsLinkedPct(goals: GoalLinks[]): number | null {
  if (!goals.length) return null;
  return round2((100 * goals.filter(goalFullyLinked).length) / goals.length);
}
