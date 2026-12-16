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
  // File protection items 4+5 (12245): the per-surface upload rate and daily quota every
  // in-memory upload surface shares (common/upload-surface-limits).
  upload_rate_per_minute: 30,
  upload_quota_mb_per_day: 1024,
} as const;

/**
 * The file types a company document may be (12245): the canonical extensions the magic-bytes
 * sniffer can prove, minus video. An admin narrows or widens the list inside this set in
 * Settings > Data > Files and exports limits; anything outside the set can never be allowed.
 */
export const COMPANY_FILE_TYPE_CHOICES = [
  'pdf', 'jpg', 'png', 'heic', 'gif', 'webp', 'tiff', 'xlsx', 'docx', 'pptx', 'eml', 'msg', 'svg', 'txt',
] as const;
export const COMPANY_FILE_TYPES_DEFAULT: readonly string[] = COMPANY_FILE_TYPE_CHOICES;

export type FileLimitKey = keyof typeof FILE_LIMIT_DEFAULTS;

/** The range of each limit (inclusive). The ceilings are hard: a file never exceeds 200 MB, the multipart parser of the upload routes stops there. */
export const FILE_LIMIT_RANGES: Record<FileLimitKey, readonly [number, number]> = {
  // 12245: the in-memory receive ceiling of a company file is 50 MB, never the old 200 MB.
  company_file_max_mb: [1, 50],
  media_export_max_items: [10, 5000],
  presence_minutes: [1, 60],
  finance_scan_max_rows: [50, 5000],
  upload_rate_per_minute: [1, 600],
  upload_quota_mb_per_day: [10, 102400],
};

let current: Partial<Record<FileLimitKey, number>> = {};
let currentCompanyTypes: readonly string[] = COMPANY_FILE_TYPES_DEFAULT;

export function fileLimit(key: FileLimitKey): number {
  return current[key] ?? FILE_LIMIT_DEFAULTS[key];
}

/** The company-document type list in force (the settings value, or the default list). */
export function companyFileAllowedTypes(): readonly string[] {
  return currentCompanyTypes;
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
  const types = values.company_file_allowed_types;
  if (Array.isArray(types) && types.length > 0
    && types.every((x) => typeof x === 'string' && (COMPANY_FILE_TYPE_CHOICES as readonly string[]).includes(x))) {
    currentCompanyTypes = [...new Set(types as string[])];
  } else {
    currentCompanyTypes = COMPANY_FILE_TYPES_DEFAULT;
  }
}

export function resetFileLimits(): void {
  current = {};
  currentCompanyTypes = COMPANY_FILE_TYPES_DEFAULT;
}
