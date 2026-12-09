/**
 * Dashboard thresholds (migration 2780, setting dashboard.thresholds): the two day counts of the dashboard operations cards. `dashThreshold(key)` is synchronous and reads a process cache
 * that DashboardThresholdsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read, the
 * default applies, which is the number the code used before. The same defaults and ranges are in dashboard_thresholds_json() and admin_save_dashboard_thresholds() in SQL; a test compares them.
 */
export const DASH_THRESHOLD_DEFAULTS = {
  stale_days: 30,
  due_soon_days: 7,
} as const;

export type DashThresholdKey = keyof typeof DASH_THRESHOLD_DEFAULTS;

/** The range of each threshold (inclusive). */
export const DASH_THRESHOLD_RANGES: Record<DashThresholdKey, readonly [number, number]> = {
  stale_days: [1, 365],
  due_soon_days: [1, 90],
};

let current: Partial<Record<DashThresholdKey, number>> = {};

export function dashThreshold(key: DashThresholdKey): number {
  return current[key] ?? DASH_THRESHOLD_DEFAULTS[key];
}

/** Replaces the cache with the values the database returned. A value outside its range is ignored (the default applies). */
export function applyDashThresholds(values: Record<string, unknown>): void {
  const next: Partial<Record<DashThresholdKey, number>> = {};
  for (const k of Object.keys(DASH_THRESHOLD_DEFAULTS) as DashThresholdKey[]) {
    const v = values[k];
    const [lo, hi] = DASH_THRESHOLD_RANGES[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) next[k] = v;
  }
  current = next;
}

export function resetDashThresholds(): void {
  current = {};
}
