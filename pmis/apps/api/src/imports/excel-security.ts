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
  /** Announced deadline after which unsigned legacy templates refuse even while allow_legacy_unsigned is on (trust 17). */
  legacy_until: string | null;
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
  /** Kept for settings compatibility: isolation is a floor, not a switch — the only parse always
   *  runs in the isolated reader process (memory/CPU/time bounded), whatever this says. */
  worker_enabled: boolean;
  /** Wall-clock limit of the isolated reader process; crossing it kills the process group. */
  worker_timeout_ms: number;
  /** Processor-time limit of the isolated reader process (never above the wall-clock limit). */
  worker_cpu_ms: number;
  /** V8 heap cap of the isolated reader process. */
  worker_memory_mb: number;
  /** Resident-memory ceiling of the isolated reader process (never below the heap cap + 64 MB). */
  worker_rss_mb: number;
  /** Readers running at once; further uploads wait in the bounded queue. */
  worker_max_concurrent: number;
  /** Most uploads waiting for a reader; beyond it the upload is refused at once. */
  worker_queue_max: number;
  /** Longest wait for a reader before the upload is refused. */
  worker_queue_timeout_ms: number;
  /** Send every Excel upload to the existing virus scanner before any parsing. */
  virus_scan_required: boolean;
  scan_failure: 'fail_closed' | 'fail_open';
  /** Uploads per person per minute through the Excel gate; 0 = no limit. */
  rate_limit_per_minute: number;
  /** Excel downloads (templates and xlsx exports) per person per minute; 0 = no limit. Moved here
   * from the operational `rate.export_per_minute` limit (EXCEL-07, decision 335) so one Excel
   * settings screen governs both directions; non-Excel exports keep the operational limit. */
  download_rate_limit_per_minute: number;
  /** Days rejected-upload audit rows and staged import artefacts are kept. */
  retention_days: number;
  audit_rejections: boolean;
  audit_acceptances: boolean;
}

export const EXCEL_SECURITY_DEFAULTS: ExcelSecuritySettings = {
  enabled: true,
  // ARCH46-26: a signed template identity is mandatory by default; an admin may relax
  // both switches explicitly in Settings > Data > Imports > Excel security.
  require_signed_template: true,
  allow_legacy_unsigned: false,
  legacy_until: null,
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
  worker_cpu_ms: 10_000,
  worker_memory_mb: 256,
  worker_rss_mb: 512,
  worker_max_concurrent: 2,
  worker_queue_max: 32,
  worker_queue_timeout_ms: 15_000,
  virus_scan_required: true,
  scan_failure: 'fail_closed',
  rate_limit_per_minute: 10,
  download_rate_limit_per_minute: 10,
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
  worker_cpu_ms: [100, 120_000],
  worker_memory_mb: [64, 2048],
  worker_rss_mb: [128, 4096],
  worker_max_concurrent: [1, 16],
  worker_queue_max: [0, 256],
  worker_queue_timeout_ms: [0, 120_000],
  rate_limit_per_minute: [0, 600],
  download_rate_limit_per_minute: [0, 600],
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
  if (typeof r.legacy_until === 'string' && !Number.isNaN(Date.parse(r.legacy_until))) out.legacy_until = new Date(r.legacy_until).toISOString();
  else if (r.legacy_until === null) out.legacy_until = null;
  // The uncompressed budget is never below the file budget an admin allowed, and never above its bound.
  out.max_uncompressed_bytes = Math.max(out.max_uncompressed_bytes, Math.min(out.max_file_bytes, EXCEL_SECURITY_BOUNDS.max_uncompressed_bytes![1]));
  // The reader's processor budget never exceeds its wall-clock budget, and its resident-memory
  // ceiling always leaves room above the heap cap for the runtime itself.
  out.worker_cpu_ms = Math.min(out.worker_cpu_ms, out.worker_timeout_ms);
  out.worker_rss_mb = Math.max(out.worker_rss_mb, Math.min(out.worker_memory_mb + 64, EXCEL_SECURITY_BOUNDS.worker_rss_mb![1]));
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

/**
 * Item 8 audit/retention door (EXCEL-08, decision 335): the one place that decides whether an
 * Excel upload outcome is written to the System Log and stamps the row for retention. Returns
 * null when the matching settings switch (audit_rejections / audit_acceptances) is off, so the
 * caller writes nothing; otherwise the context carries excel_artefact + excel_retention_days,
 * which is exactly what excel_retention_purge() (10910, daily job) deletes by. The stamps are
 * written after the caller's context, so a caller can never forge or drop them. Every reject
 * path (templates import, structure, staff, Master, client-setup onboarding, the shared import
 * runner and the upload interceptor) goes through here — no path stamps or gates by hand.
 */
export function excelAuditContext(
  outcome: 'rejected' | 'accepted',
  ctx: Record<string, unknown> = {},
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): Record<string, unknown> | null {
  if (outcome === 'rejected' ? !settings.audit_rejections : !settings.audit_acceptances) return null;
  return { ...ctx, excel_artefact: true, excel_retention_days: settings.retention_days };
}
