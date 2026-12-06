/**
 * Company score engine (K5, migration 0878): pure functions, no database, nothing typed. Each factor gives 0 to 100 (higher is better) or null when there
 * is no data; factors without data are left out and the others are re-weighted. The total is the weighted mean plus the bounded manual adjustment
 * (a reason is required), kept between 0 and 100.
 *   schedule         share of the company's SLA tasks that are on time (finished by the due date; open past it counts as late)
 *   delays           late days (late tasks plus issue delay days) against the ceiling in days (at the ceiling = 0)
 *   cost_of_delay    late days x the daily penalty rate, as a share of the company's PO value; at the cost ceiling (percent) = 0
 *   quality, snags, completed_work, compliance   from the contractor performance report
 *   responsiveness   per site: days from the access permit to the first work start; within the grace = good, later or not started = a problem
 */
export const FACTORS = ['schedule', 'quality', 'snags', 'delays', 'cost_of_delay', 'completed_work', 'compliance', 'responsiveness'] as const;
export type Factor = (typeof FACTORS)[number];
export type Weights = Record<Factor, number>;

export interface PerfRow {
  party_id: string; name: string; type: string; delay_days: number;
  snags: { total: number; overdue_pct: number | null; returned_pct: number | null };
  quality: { total: number; fail_pct: number | null };
  orders: { total: number; open: number };
  contract: { active: number; days_left: number | null };
}
/** What the SLA tasks and the access permits say about one company (computed by the service from the records). */
export interface Flow {
  tasks: number; late_tasks: number; late_days: number;
  sites: number; started_in_time: number; avg_days_access_to_start: number | null; avg_days_assigned_to_access: number | null;
  po_value: number | null; rate_per_day: number | null; currency: string | null;
}
export interface ScoreConfig { weights: Weights; adjust_bound: number; delay_ceiling: number; grace_days: number; cost_ceiling_pct: number; min_sample: number }
export interface ManualAdjustment { party_id: string; points: number; reason: string; entered_at: string; entered_by: string | null }

export interface FactorLine { factor: string; weight: number; value: number | null; source: 'computed' | 'custom' | 'none'; used_weight: number; label_en?: string; label_ar?: string }

/**
 * K8 (migration 1180): custom factors. Each reads one measure from a closed list of numbers the engine already computes from existing records (nothing typed,
 * no formula, no query built from text). `good` maps to 100 and `bad` to 0, linear between and clamped, in either direction. The weights of the custom factors
 * (at most 50 points together) are taken from the built-in factors in proportion, so the built-in weights still add up to 100 in the settings.
 */
export const MEASURES = ['snags_overdue_pct', 'snags_returned_pct', 'quality_fail_pct', 'orders_open_pct', 'tasks_late_pct', 'late_days', 'issue_delay_days',
  'sites_started_in_time_pct', 'avg_days_access_to_start', 'avg_days_assigned_to_access'] as const;
export type Measure = (typeof MEASURES)[number];
export interface CustomFactor { code: string; label_en: string; label_ar: string; measure: Measure; good: number; bad: number; weight: number; party_types: string[]; enabled: boolean }

export function measureValue(m: Measure, r: PerfRow, fl: Flow, minSample: number): number | null {
  const enough = (n: number) => n >= minSample;
  switch (m) {
    case 'snags_overdue_pct': return enough(r.snags.total) ? r.snags.overdue_pct : null;
    case 'snags_returned_pct': return enough(r.snags.total) ? r.snags.returned_pct : null;
    case 'quality_fail_pct': return enough(r.quality.total) ? r.quality.fail_pct : null;
    case 'orders_open_pct': return enough(r.orders.total) ? (r.orders.open * 100) / r.orders.total : null;
    case 'tasks_late_pct': return enough(fl.tasks) ? (fl.late_tasks * 100) / fl.tasks : null;
    case 'late_days': return fl.tasks > 0 ? fl.late_days : null;
    case 'issue_delay_days': return r.delay_days;
    case 'sites_started_in_time_pct': return fl.sites > 0 ? (fl.started_in_time * 100) / fl.sites : null;
    case 'avg_days_access_to_start': return fl.avg_days_access_to_start;
    case 'avg_days_assigned_to_access': return fl.avg_days_assigned_to_access;
  }
}
export function customValue(cf: CustomFactor, r: PerfRow, fl: Flow, minSample: number): number | null {
  const v = measureValue(cf.measure, r, fl, minSample);
  if (v === null || v === undefined || cf.good === cf.bad) return null;
  return clamp(((v - cf.bad) * 100) / (cf.good - cf.bad));
}
/** The custom factors that apply to a company: switched on, and for its type when the factor names types. */
export const applicable = (custom: CustomFactor[], r: PerfRow) => custom.filter((c) => c.enabled && (c.party_types.length === 0 || c.party_types.includes(r.type)));
export interface Score {
  party_id: string; name: string; total: number | null; base: number | null; adjustment: { points: number; reason: string } | null; manual: boolean;
  factors: FactorLine[]; flow: Flow & { delay_cost: number | null };
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
export const emptyFlow = (): Flow => ({ tasks: 0, late_tasks: 0, late_days: 0, sites: 0, started_in_time: 0, avg_days_access_to_start: null, avg_days_assigned_to_access: null, po_value: null, rate_per_day: null, currency: null });

export function delayCost(fl: Flow): number | null {
  return fl.rate_per_day === null ? null : Math.round(fl.late_days * fl.rate_per_day * 100) / 100;
}

/** The computed value of one factor, or null when there is not enough data. */
export function computed(f: Factor, r: PerfRow, fl: Flow, c: ScoreConfig): number | null {
  const enough = (n: number) => n >= c.min_sample;
  switch (f) {
    case 'schedule': return enough(fl.tasks) ? clamp(((fl.tasks - fl.late_tasks) * 100) / fl.tasks) : null;
    case 'delays': return fl.tasks > 0 || r.delay_days > 0 ? clamp(100 - ((fl.late_days + r.delay_days) * 100) / c.delay_ceiling) : null;
    case 'cost_of_delay': {
      const cost = delayCost(fl);
      if (cost === null || fl.po_value === null || fl.po_value <= 0) return null;
      return clamp(100 - ((cost * 100) / fl.po_value) * (100 / c.cost_ceiling_pct));
    }
    case 'quality': return enough(r.quality.total) && r.quality.fail_pct !== null ? clamp(100 - r.quality.fail_pct) : null;
    case 'snags': return enough(r.snags.total) && r.snags.overdue_pct !== null && r.snags.returned_pct !== null ? clamp(100 - r.snags.overdue_pct / 2 - r.snags.returned_pct / 2) : null;
    case 'completed_work': return enough(r.orders.total) ? clamp(((r.orders.total - r.orders.open) * 100) / r.orders.total) : null;
    case 'compliance': return r.contract.days_left === null && r.contract.active === 0 ? null : r.contract.active > 0 && (r.contract.days_left === null || r.contract.days_left >= 0) ? 100 : 0;
    case 'responsiveness': return fl.sites > 0 ? clamp((fl.started_in_time * 100) / fl.sites) : null;
  }
}

export function scoreOf(r: PerfRow, fl: Flow, c: ScoreConfig, adj: ManualAdjustment | null, custom: CustomFactor[] = []): Score {
  const mine = applicable(custom, r);
  const scale = (100 - mine.reduce((a, x) => a + x.weight, 0)) / 100;
  const lines: FactorLine[] = FACTORS.map((f) => {
    const v = computed(f, r, fl, c);
    return { factor: f, weight: Math.round(c.weights[f] * scale * 10) / 10, value: v, source: v === null ? 'none' : 'computed', used_weight: 0 };
  });
  for (const x of mine) {
    const v = customValue(x, r, fl, c.min_sample);
    lines.push({ factor: x.code, weight: x.weight, value: v, source: v === null ? 'none' : 'custom', used_weight: 0, label_en: x.label_en, label_ar: x.label_ar });
  }
  const have = lines.filter((l) => l.value !== null && l.weight > 0);
  const sum = have.reduce((a, l) => a + l.weight, 0);
  let base: number | null = null;
  if (sum > 0) {
    for (const l of have) l.used_weight = Math.round((l.weight * 1000) / sum) / 10;
    base = Math.round(have.reduce((a, l) => a + (l.value as number) * l.weight, 0) / sum);
  }
  const points = adj ? Math.max(-c.adjust_bound, Math.min(c.adjust_bound, adj.points)) : 0;
  const total = base === null ? null : clamp(base + points);
  return { party_id: r.party_id, name: r.name, total, base, adjustment: adj && points !== 0 ? { points, reason: adj.reason } : null, manual: adj !== null && points !== 0,
    factors: lines, flow: { ...fl, delay_cost: delayCost(fl) } };
}
