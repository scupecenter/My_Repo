/**
 * Files and exports limits (migration 2771, setting files.limits): four numbers that used to sit in the code. `fileLimit(key)` is synchronous and reads a process cache that
 * FileLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read, the default
 * applies, which is the number the code used before. The same defaults and ranges are in file_limits_json() and admin_save_file_limits() in SQL; a test compares them.
 */
export const FILE_LIMIT_DEFAULTS = {
  company_file_max_mb: 25,
  media_export_max_items: 1000,
  presence_minutes: 5,
  finance_scan_max_rows: 200,
  export_link_days: 7,
  import_max_chunk_failures: 3,
} as const;

export type FileLimitKey = keyof typeof FILE_LIMIT_DEFAULTS;

/** The range of each limit (inclusive). The ceilings are hard: a file never exceeds 200 MB, the multipart parser of the upload routes stops there. */
export const FILE_LIMIT_RANGES: Record<FileLimitKey, readonly [number, number]> = {
  company_file_max_mb: [1, 200],
  media_export_max_items: [10, 5000],
  presence_minutes: [1, 60],
  finance_scan_max_rows: [50, 5000],
  export_link_days: [1, 90],
  import_max_chunk_failures: [1, 10],
};

let current: Partial<Record<FileLimitKey, number>> = {};

export function fileLimit(key: FileLimitKey): number {
  return current[key] ?? FILE_LIMIT_DEFAULTS[key];
}

/** Replaces the cache with the values the database returned. A value outside its range is ignored (the default applies). */
export function applyFileLimits(values: Record<string, unknown>): void {
  const next: Partial<Record<FileLimitKey, number>> = {};
  for (const k of Object.keys(FILE_LIMIT_DEFAULTS) as FileLimitKey[]) {
    const v = values[k];
    const [lo, hi] = FILE_LIMIT_RANGES[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) next[k] = v;
  }
  current = next;
}

export function resetFileLimits(): void {
  current = {};
}
