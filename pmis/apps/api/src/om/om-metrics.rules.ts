/** O&M KPI/metrics (999725/999748, folded from #4467): exact approved
 * formulas, mirrored for display/tests. One settings key om.metrics OFF
 * by default; om_kpi_json is the region Report Center door and
 * om_metrics_compute the project snapshot door over the same source
 * tables (999724) and formulas. Every ratio is NULL when N=0. */

export interface OmMetricsInput {
  /** T_total in hours. */
  periodHours: number;
  /** T_approved_maintenance in hours (planned AND approved). */
  approvedMaintenanceHours: number;
  /** T_unplanned in hours, net of documented paused minutes. */
  downtimeHours: number;
  failures: number;
  restoredTotal: number;
  restoredOnTime: number;
  /** sum(restored_at - opened_at - paused) in hours over restored episodes. */
  restoreHoursTotal: number;
  responseTotal?: number;
  responseOnTime?: number;
}

export interface OmMetrics {
  uptimePct: number | null;
  mttrHours: number | null;
  mtbfHours: number | null;
  /** Resolution compliance %. */
  slaCompliancePct: number | null;
  slaResponsePct: number | null;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function omMetrics(i: OmMetricsInput): OmMetrics {
  const denominator = i.periodHours - i.approvedMaintenanceHours;
  return {
    // (1 - T_unplanned / (T_total - T_approved_maintenance)) * 100
    uptimePct: i.failures > 0 && denominator > 0
      ? round4((1 - i.downtimeHours / denominator) * 100)
      : null,
    // sum(restored - opened - paused) / N
    mttrHours: i.restoredTotal > 0 ? round4(i.restoreHoursTotal / i.restoredTotal) : null,
    // (T_total - T_approved_maintenance - T_unplanned) / N
    mtbfHours: i.failures > 0
      ? round4((i.periodHours - i.approvedMaintenanceHours - i.downtimeHours) / i.failures)
      : null,
    slaCompliancePct: i.restoredTotal > 0
      ? round4(100 * i.restoredOnTime / i.restoredTotal) : null,
    slaResponsePct: (i.responseTotal ?? 0) > 0
      ? round4(100 * (i.responseOnTime ?? 0) / (i.responseTotal ?? 1)) : null,
  };
}

export type DlpBucket = 'bucket_0_30' | 'bucket_31_60' | 'bucket_61_90' | 'bucket_91_plus';

export function dlpBucket(ageDays: number): DlpBucket {
  if (ageDays <= 30) return 'bucket_0_30';
  if (ageDays <= 60) return 'bucket_31_60';
  if (ageDays <= 90) return 'bucket_61_90';
  return 'bucket_91_plus';
}

export const OM_METRICS_FORMULA_VERSION = 2;
export const OM_METRICS_AI_CAN_EXECUTE = false as const;
