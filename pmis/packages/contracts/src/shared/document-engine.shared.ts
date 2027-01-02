/**
 * Unified Document & Template Engine shared rules: the one settings shape and
 * the pure cell date/digit primitives the API wizard and the web paste/fill
 * cleaning both read, so the two surfaces can never drift apart. Canonical
 * source here; the API tree receives a generated copy at install/build time
 * (sync-contracts-shared), the web imports this file directly.
 */

export interface DocumentEngineSettings {
  enabled: boolean;
  template_generation: boolean;
  import_enabled: boolean;
  master_import_enabled: boolean;
  export_enabled: boolean;
  scheduled_exports_enabled: boolean;
  unattended_schedules: boolean;
  require_preview_before_apply: boolean;
  require_approval: boolean;
  allow_rollback: boolean;
  rollback_window_hours: number;
  mapping_wizard_enabled: boolean;
  mapping_min_score_percent: number;
  cleanup_whitespace: boolean;
  cleanup_dates: boolean;
  cleanup_lists: boolean;
  max_preview_rows: number;
  max_schedules_per_user: number;
  schedule_min_interval_hours: number;
  audit_retention_days: number;
  job_retention_days: number;
  notify_on_done: boolean;
  notify_on_failure: boolean;
}

export type FixKind = 'whitespace' | 'date' | 'number' | 'yes_no' | 'list';

export interface CleanOptions { whitespace: boolean; dates: boolean; lists: boolean }

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11,
  november: 11, dec: 12, december: 12,
};

/** Arabic-Indic and Eastern Arabic digits as Latin digits, so ٢٣/١٢/٢٠٢٦ reads as a day. */
export function toLatinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => {
    const c = d.charCodeAt(0);
    return String(c >= 0x6f0 ? c - 0x6f0 : c - 0x660);
  });
}

function isoDay(y: number, mo: number, d: number): string | null {
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Parse a day as YYYY-MM-DD: ISO, day-first DD/MM/YYYY (the project works day
 * first), DD-MM-YYYY, 12 Mar 2026 and Mar 12, 2026; null otherwise.
 */
export function parseDay(text: string): string | null {
  const t = toLatinDigits(text).trim().replace(/\s+/g, ' ');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(t);
  if (m) return isoDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return isoDay(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]+(\d{4})$/.exec(t);
  if (m && MONTHS[m[2]!.toLowerCase()]) return isoDay(Number(m[3]), MONTHS[m[2]!.toLowerCase()]!, Number(m[1]));
  m = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/.exec(t);
  if (m && MONTHS[m[1]!.toLowerCase()]) return isoDay(Number(m[3]), MONTHS[m[1]!.toLowerCase()]!, Number(m[2]));
  return null;
}
