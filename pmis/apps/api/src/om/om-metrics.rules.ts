/** O&M metrics (202612311202, PR6): approved formulas, mirrored for display/tests.
 * The database (om_metrics_compute) is the one computation that stores numbers. */

export interface OmMetricsInput {
  periodHours: number;
  downtimeHours: number;
  failures: number;
  restoredTotal: number;
  restoredOnTime: number;
  restoreHoursTotal: number;
}

export interface OmMetrics {
  uptimePct: number | null;
  mttrHours: number | null;
  mtbfHours: number | null;
  slaCompliancePct: number | null;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function omMetrics(i: OmMetricsInput): OmMetrics {
  return {
    uptimePct: i.periodHours > 0
      ? round4(Math.min(100, Math.max(0, 100 * (i.periodHours - i.downtimeHours) / i.periodHours)))
      : null,
    mttrHours: i.restoredTotal > 0 ? round4(i.restoreHoursTotal / i.restoredTotal) : null,
    mtbfHours: i.failures > 0 ? round4((i.periodHours - i.downtimeHours) / i.failures) : null,
    slaCompliancePct: i.restoredTotal > 0
      ? round4(100 * i.restoredOnTime / i.restoredTotal) : null,
  };
}

export type DlpBucket = 'bucket_0_30' | 'bucket_31_60' | 'bucket_61_90' | 'bucket_91_plus';

export function dlpBucket(ageDays: number): DlpBucket {
  if (ageDays <= 30) return 'bucket_0_30';
  if (ageDays <= 60) return 'bucket_31_60';
  if (ageDays <= 90) return 'bucket_61_90';
  return 'bucket_91_plus';
}

export const OM_METRICS_FORMULA_VERSION = 1;
export const OM_METRICS_AI_CAN_EXECUTE = false as const;
