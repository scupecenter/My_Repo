/**
 * Warehouse limits (migration 2773, setting warehouse.limits): the two row caps that used to sit in the code. `warehouseLimit(key)` is synchronous and reads a process cache
 * that WarehouseLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be
 * read, the default applies, which is the number the code used before. The same defaults and ranges are in warehouse_limits_json() and admin_save_warehouse_limits() in
 * SQL; a test compares them.
 */
export const WAREHOUSE_LIMIT_DEFAULTS = {
  list_cap: 500,
  flow_cap: 300,
} as const;

export type WarehouseLimitKey = keyof typeof WAREHOUSE_LIMIT_DEFAULTS;

/** The range of each limit (inclusive). */
export const WAREHOUSE_LIMIT_RANGES: Record<WarehouseLimitKey, readonly [number, number]> = {
  list_cap: [50, 5000],
  flow_cap: [50, 2000],
};

let current: Partial<Record<WarehouseLimitKey, number>> = {};

export function warehouseLimit(key: WarehouseLimitKey): number {
  return current[key] ?? WAREHOUSE_LIMIT_DEFAULTS[key];
}

/** Replaces the cache with the values the database returned. A value outside its range is ignored (the default applies). */
export function applyWarehouseLimits(values: Record<string, unknown>): void {
  const next: Partial<Record<WarehouseLimitKey, number>> = {};
  for (const k of Object.keys(WAREHOUSE_LIMIT_DEFAULTS) as WarehouseLimitKey[]) {
    const v = values[k];
    const [lo, hi] = WAREHOUSE_LIMIT_RANGES[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) next[k] = v;
  }
  current = next;
}

export function resetWarehouseLimits(): void {
  current = {};
}
