/**
 * O&M KPI pack 6/8 (999725): the approved indicator formulas as pure
 * functions, mirroring the one computation door om_kpi_json in SQL. The
 * Report Center run reads the SQL door (the single source of figures);
 * these rules pin the same arithmetic for unit tests and for any caller
 * that already holds the raw aggregates. Every ratio/average is NULL when
 * its denominator N = 0 — never 0, never 100. Counts (the N itself, DLP
 * bucket sizes) stay counts.
 *
 * Period is [from, to + 1 day); downtime and shift coverage are clipped to
 * the period, approved maintenance (planned AND approved) is excluded and
 * documented paused minutes are excluded from downtime and SLA clocks
 * (all done in SQL). Owning-unit and custody filters apply in SQL under
 * the membership-region scope and FORCE RLS.
 */
export interface OmKpiRow {
  metric: string;
  name_en: string;
  name_ar: string;
  /** Source stream: noc_events | tickets | tickets_dlp | oncall_shifts | telemetry_readings. */
  state: string;
  value: number | null;
  unit: string;
  /** The denominator the value rests on; value is NULL exactly when n = 0
   *  for every ratio/average row. */
  n: number;
  formula: string;
}

const round = (v: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};

/** Uptime % = (1 - T_unplanned / (T_total - T_approved_maintenance)) * 100; NULL at N=0. */
export function uptimePct(
  downtimeMin: number, periodMin: number, failures: number, approvedMaintenanceMin = 0,
): number | null {
  const denominator = periodMin - approvedMaintenanceMin;
  if (failures === 0 || denominator <= 0) return null;
  return round((1 - downtimeMin / denominator) * 100, 4);
}

/** MTTR hours = sum(restored - opened - paused) / N over restored episodes; NULL at N=0. */
export function mttrHours(restoreMinutes: readonly number[]): number | null {
  if (restoreMinutes.length === 0) return null;
  return round(restoreMinutes.reduce((a, b) => a + b, 0) / restoreMinutes.length / 60, 4);
}

/** MTBF hours = (T_total - T_approved_maintenance - T_unplanned) / N; NULL at N=0. */
export function mtbfHours(
  downtimeMin: number, periodMin: number, failures: number, approvedMaintenanceMin = 0,
): number | null {
  if (failures === 0) return null;
  return round((periodMin - approvedMaintenanceMin - downtimeMin) / 60 / failures, 4);
}

/** SLA attainment % = 100 * within_target / measured; NULL at N=0. */
export function slaPct(withinTarget: number, measured: number): number | null {
  if (measured === 0) return null;
  return round((100 * withinTarget) / measured, 4);
}

/** Average minutes of the measured durations; NULL at N=0. */
export function avgMinutes(durationsMin: readonly number[]): number | null {
  if (durationsMin.length === 0) return null;
  return round(durationsMin.reduce((a, b) => a + b, 0) / durationsMin.length, 2);
}

/** DLP average age in days over open DLP tickets; NULL at N=0. */
export function dlpAvgAgeDays(agesDays: readonly number[]): number | null {
  if (agesDays.length === 0) return null;
  return round(agesDays.reduce((a, b) => a + b, 0) / agesDays.length, 2);
}

/** DLP aging buckets [<=b1, b1+1..b2, b2+1..b3, >b3] (default 30/60/90). */
export function dlpAgingBuckets(
  agesDays: readonly number[],
  edges: readonly [number, number, number] = [30, 60, 90],
): [number, number, number, number] {
  const [b1, b2, b3] = edges;
  return [
    agesDays.filter((a) => a <= b1).length,
    agesDays.filter((a) => a > b1 && a <= b2).length,
    agesDays.filter((a) => a > b2 && a <= b3).length,
    agesDays.filter((a) => a > b3).length,
  ];
}

/** On-call acknowledgement % = 100 * acknowledged / shifts; NULL at N=0. */
export function oncallAckPct(acknowledged: number, shifts: number): number | null {
  if (shifts === 0) return null;
  return round((100 * acknowledged) / shifts, 4);
}

/** On-call coverage % = 100 * clipped shift minutes / period_min; NULL at N=0. */
export function oncallCoveragePct(shiftMin: number, periodMin: number, shifts: number): number | null {
  if (shifts === 0 || periodMin <= 0) return null;
  return round((100 * shiftMin) / periodMin, 4);
}

/** The metric keys of the pack, in report order (the SQL door emits these). */
export const OM_KPI_METRICS = [
  'uptime_pct', 'downtime_minutes', 'approved_maintenance_minutes',
  'mttr_hours', 'mtbf_hours',
  'sla_response_pct', 'sla_response_avg_minutes',
  'sla_resolution_pct', 'sla_resolution_avg_minutes',
  'sla_response_pct_p1', 'sla_resolution_pct_p1',
  'sla_response_pct_p2', 'sla_resolution_pct_p2',
  'sla_response_pct_p3', 'sla_resolution_pct_p3',
  'sla_response_pct_p4', 'sla_resolution_pct_p4',
  'dlp_open_count', 'dlp_avg_age_days',
  'dlp_aging_bucket_1', 'dlp_aging_bucket_2', 'dlp_aging_bucket_3', 'dlp_aging_bucket_4',
  'dlp_overdue_count',
  'oncall_ack_pct', 'oncall_ack_avg_minutes', 'oncall_coverage_pct',
  'telemetry_readings_count', 'telemetry_mapped_pct', 'telemetry_unmapped_count',
] as const;

/** Documented paused minutes excluded from a clock, floored at 0. */
export function netMinutes(rawMinutes: number, documentedPausedMinutes: number): number {
  return Math.max(rawMinutes - Math.max(documentedPausedMinutes, 0), 0);
}

/** Only planned work with an approval is excluded as approved maintenance. */
export function isApprovedMaintenance(planned: boolean, approved: boolean): boolean {
  return planned && approved;
}
