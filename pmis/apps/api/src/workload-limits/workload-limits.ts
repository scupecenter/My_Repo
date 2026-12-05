/**
 * Workload limits (migration 4132, setting workload.limits): the most open and the most late tasks one person should hold on the workload view. 0 means no limit. `workloadLimit(key)` is synchronous and reads a process cache
 * that WorkloadLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read, the
 * default applies (0, no limit). The same defaults and ranges are in workload_limits_json() and admin_save_workload_limits() in SQL; a test compares them.
 */
export const WORKLOAD_LIMIT_DEFAULTS = {
  open_per_person: 0,
  late_per_person: 0,
} as const;

export type WorkloadLimitKey = keyof typeof WORKLOAD_LIMIT_DEFAULTS;

/** The range of each limit (inclusive). */
export const WORKLOAD_LIMIT_RANGES: Record<WorkloadLimitKey, readonly [number, number]> = {
  open_per_person: [0, 500],
  late_per_person: [0, 200],
};

let current: Partial<Record<WorkloadLimitKey, number>> = {};

export function workloadLimit(key: WorkloadLimitKey): number {
  return current[key] ?? WORKLOAD_LIMIT_DEFAULTS[key];
}

/** Replaces the cache with the values the database returned. A value outside its range is ignored (the default applies). */
export function applyWorkloadLimits(values: Record<string, unknown>): void {
  const next: Partial<Record<WorkloadLimitKey, number>> = {};
  for (const k of Object.keys(WORKLOAD_LIMIT_DEFAULTS) as WorkloadLimitKey[]) {
    const v = values[k];
    const [lo, hi] = WORKLOAD_LIMIT_RANGES[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) next[k] = v;
  }
  current = next;
}

export function resetWorkloadLimits(): void {
  current = {};
}
