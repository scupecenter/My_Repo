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
  // ARCH46-24 (12624): upload and AI body memory protection. Defaults are the numbers the code used before
  // (200 MB parser cap, 100 KB JSON, 15/56 MB AI JSON); the concurrency and in-flight budgets are new and sized so
  // normal work never meets them. 0 removes that limit without switching the feature off: uploads stream to disk
  // either way, so a removed cap never puts the bytes back in process memory.
  upload_max_mb: 200,
  upload_concurrent_max: 8,
  upload_inflight_max_mb: 512,
  json_body_max_kb: 100,
  ai_doc_json_max_mb: 15,
  ai_visual_json_max_mb: 56,
  ai_concurrent_max: 4,
} as const;

export type FileLimitKey = keyof typeof FILE_LIMIT_DEFAULTS;

/** The range of each limit (inclusive). A 0 lower bound means the admin may remove that limit (the feature stays on). */
export const FILE_LIMIT_RANGES: Record<FileLimitKey, readonly [number, number]> = {
  company_file_max_mb: [1, 200],
  media_export_max_items: [10, 5000],
  presence_minutes: [1, 60],
  finance_scan_max_rows: [50, 5000],
  upload_max_mb: [0, 1024],
  upload_concurrent_max: [0, 256],
  upload_inflight_max_mb: [0, 8192],
  json_body_max_kb: [16, 1024],
  ai_doc_json_max_mb: [1, 128],
  ai_visual_json_max_mb: [1, 256],
  ai_concurrent_max: [0, 64],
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
