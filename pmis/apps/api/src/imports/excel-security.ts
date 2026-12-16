/**
 * Excel security settings (items 4-9, Ahmed 2026-12-16): the one settings shape every Excel surface
 * reads through the import engine. Persisted as the guarded setting `imports.excel_security`
 * (migration 10910, Settings > Data > Imports > Excel security); this module holds the defaults,
 * the bounds an admin may choose inside, and the process cache the synchronous guard reads.
 * The database door validates the same bounds again, so a direct write cannot widen them.
 */
export interface ExcelSecuritySettings {
  /** Master switch of the Excel security layer (guard allowlist, worker, scan, rate limit). */
  enabled: boolean;
  /** Refuse a template workbook whose hidden identity carries no valid signature. */
  require_signed_template: boolean;
  /** Accept templates issued before signing existed (only while require_signed_template is off). */
  allow_legacy_unsigned: boolean;
  /** Accept an older template version whose columns are identical to the current version (compatible). */
  accept_compatible_versions: boolean;
  /** How many versions behind the current one a compatible template may be; 0 = current only. */
  compatible_version_lag: number;
  max_file_bytes: number;
  max_uncompressed_bytes: number;
  max_entries: number;
  max_sheets: number;
  max_rows_per_sheet: number;
  max_columns_per_sheet: number;
  max_cell_chars: number;
  max_cells_total: number;
  /** Parse first in an isolated worker thread (memory/time bounded) before the engine reads it. */
  worker_enabled: boolean;
  worker_timeout_ms: number;
  worker_memory_mb: number;
  /** Send every Excel upload to the existing virus scanner before any parsing. */
  virus_scan_required: boolean;
  scan_failure: 'fail_closed' | 'fail_open';
  /** Uploads per person per minute through the Excel gate; 0 = no limit. */
  rate_limit_per_minute: number;
  /** Days rejected-upload audit rows and staged import artefacts are kept. */
  retention_days: number;
  audit_rejections: boolean;
  audit_acceptances: boolean;
}

export const EXCEL_SECURITY_DEFAULTS: ExcelSecuritySettings = {
  enabled: true,
  require_signed_template: false,
  allow_legacy_unsigned: true,
  accept_compatible_versions: true,
  compatible_version_lag: 5,
  max_file_bytes: 5 * 1024 * 1024,
  max_uncompressed_bytes: 40 * 1024 * 1024,
  max_entries: 500,
  max_sheets: 128,
  max_rows_per_sheet: 100_000,
  max_columns_per_sheet: 512,
  max_cell_chars: 32_767,
  max_cells_total: 2_000_000,
  worker_enabled: true,
  worker_timeout_ms: 15_000,
  worker_memory_mb: 256,
  virus_scan_required: true,
  scan_failure: 'fail_closed',
  rate_limit_per_minute: 10,
  retention_days: 30,
  audit_rejections: true,
  audit_acceptances: true,
};

/** The numeric bounds an admin may choose inside; mirrored in the database door (10910). */
export const EXCEL_SECURITY_BOUNDS: Record<string, [number, number]> = {
  max_file_bytes: [1024, 50 * 1024 * 1024],
  max_uncompressed_bytes: [1024, 200 * 1024 * 1024],
  max_entries: [10, 2000],
  max_sheets: [1, 512],
  max_rows_per_sheet: [100, 1_048_576],
  max_columns_per_sheet: [10, 16_384],
  max_cell_chars: [100, 32_767],
  max_cells_total: [1000, 20_000_000],
  worker_timeout_ms: [1000, 120_000],
  worker_memory_mb: [64, 2048],
  rate_limit_per_minute: [0, 600],
  retention_days: [1, 3650],
  compatible_version_lag: [0, 100],
};

const BOOL_KEYS = [
  'enabled', 'require_signed_template', 'allow_legacy_unsigned', 'accept_compatible_versions', 'worker_enabled',
  'virus_scan_required', 'audit_rejections', 'audit_acceptances',
] as const;

/** Merges stored values over the defaults, dropping anything outside its bound (never widening). */
export function normalizeExcelSecurity(raw: unknown): ExcelSecuritySettings {
  const out: ExcelSecuritySettings = { ...EXCEL_SECURITY_DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of BOOL_KEYS) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  for (const [k, [lo, hi]] of Object.entries(EXCEL_SECURITY_BOUNDS)) {
    const v = r[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      (out as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, Math.floor(v)));
    }
  }
  if (r.scan_failure === 'fail_closed' || r.scan_failure === 'fail_open') out.scan_failure = r.scan_failure;
  // The uncompressed budget is never below the file budget an admin allowed, and never above its bound.
  out.max_uncompressed_bytes = Math.max(out.max_uncompressed_bytes, Math.min(out.max_file_bytes, EXCEL_SECURITY_BOUNDS.max_uncompressed_bytes![1]));
  return out;
}

let current: ExcelSecuritySettings = { ...EXCEL_SECURITY_DEFAULTS };

/** The effective settings (process cache; refreshed from the database by the settings service). */
export function excelSecuritySettings(): ExcelSecuritySettings {
  return current;
}

export function applyExcelSecuritySettings(raw: unknown): ExcelSecuritySettings {
  current = normalizeExcelSecurity(raw);
  return current;
}

export function resetExcelSecuritySettings(): void {
  current = { ...EXCEL_SECURITY_DEFAULTS };
}
