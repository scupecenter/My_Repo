import { z } from "zod";

/** Bodies for /om/operations/oss-alarms + /telemetry-readings + /energy-summary
 * (migration 999751, items 44/48). Database doors re-check the same rules. */
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/);
const scope = {
  region_id: z.number().int().positive(),
  project_id: z.guid().nullable().optional(),
  site_id: z.guid().nullable().optional(),
  asset_id: z.guid().nullable().optional(),
  serial_id: z.guid().nullable().optional(),
};

export const omOssAlarmSchema = z.object({
  ...scope,
  source_ref: z.string().trim().min(1).max(200),
  site_code: z.string().trim().max(60).nullable().optional(),
  severity: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  alarm_code: z.string().trim().max(60).nullable().optional(),
  source_system: z.enum(["oss", "nms", "ems", "manual", "telemetry"]).default("oss"),
  dedupe_key: z.string().trim().min(1).max(300).nullable().optional(),
  planned: z.boolean().default(false),
  started_at: isoDateTime,
  restored_at: isoDateTime.nullable().optional(),
  asset_ref: z.string().trim().max(120).nullable().optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
  conflict_policy: z.enum(["source_wins", "local_wins", "reject"]).optional(),
}).strict();

export const omTelemetryReadingSchema = z.object({
  ...scope,
  dedupe_key: z.string().trim().min(1).max(300),
  metric_code: z.string().trim().regex(/^[a-z0-9_]{2,60}$/),
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(20),
  source_type: z.enum(["telemetry", "manual", "invoice", "oss", "nms", "ems"]),
  wh_movement_id: z.guid().nullable().optional(),
  recorded_at: isoDateTime,
  asset_ref: z.string().trim().max(120).nullable().optional(),
  custom: z.record(z.string(), z.unknown()).optional(),
  conflict_policy: z.enum(["source_wins", "local_wins", "reject"]).optional(),
}).strict();

export const omEnergySummarySchema = z.object({
  region_id: z.number().int().positive().nullable().optional(),
  site_id: z.guid().nullable().optional(),
  from: isoDateTime.nullable().optional(),
}).strict();

/** Pure mirror of the DB anomaly rule (999751) for tests/UI explanation. */
export function omEnergyAnomaly(
  metricCode: string,
  value: number,
  settings: { fuel_anomaly_pct?: number; battery_low_pct?: number },
): "battery_low" | "fuel_low" | null {
  if (metricCode === "battery_pct" && value < (settings.battery_low_pct ?? 30)) return "battery_low";
  if (metricCode === "fuel_level_pct" && value < (settings.fuel_anomaly_pct ?? 20)) return "fuel_low";
  return null;
}

/** Specific consumption litres/kWh; null when no energy denominator. */
export function omSpecificConsumption(fuelLitres: number | null, energyKwh: number | null): number | null {
  if (fuelLitres === null || energyKwh === null || energyKwh <= 0) return null;
  return fuelLitres / energyKwh;
}

export const OM_OSS_ENERGY_CAN_EXECUTE = false as const;

export const omTelemetryDegradationSchema = z.object({
  region_id: z.number().int().positive().nullable().optional(),
  metric_code: z.string().trim().regex(/^[a-z0-9_]{2,60}$/).nullable().optional(),
  window_days: z.number().int().min(2).max(365).nullable().optional(),
  degradation_pct: z.number().min(1).max(100).nullable().optional(),
  direction: z.enum(["drop", "rise"]).nullable().optional(),
}).strict();

/** Pure mirror of the DB degradation rule (item 18): recent vs baseline. */
export function omDegradationVerdict(
  baselineAvg: number | null, recentAvg: number | null,
  thresholdPct: number, direction: "drop" | "rise" = "drop",
): { degraded: boolean; changePct: number | null } {
  if (baselineAvg === null || recentAvg === null || baselineAvg === 0) {
    return { degraded: false, changePct: null };
  }
  const changePct = ((recentAvg - baselineAvg) / Math.abs(baselineAvg)) * 100;
  return {
    degraded: direction === "drop" ? changePct <= -thresholdPct : changePct >= thresholdPct,
    changePct,
  };
}

/** Items 15/16/184/185: Decommission/Refresh proposal body (HITL only). */
export const omDecommissionRefreshSchema = z.object({
  ...scope,
  kind: z.enum(["decommission", "refresh"]).default("refresh"),
  reason: z.string().trim().min(10).max(1000),
  dedupe_key: z.string().trim().min(1).max(200).nullable().optional(),
}).strict().refine((b) => Boolean(b.asset_id || b.site_id),
  { message: "asset_id or site_id is required" });

/** Pure mirror: open tickets block; the proposal itself never executes. */
export function omDecommissionRefreshVerdict(openTickets: number, requireNoOpen = true) {
  return { allowed: !requireNoOpen || openTickets === 0, openTickets, canExecute: false as const };
}
