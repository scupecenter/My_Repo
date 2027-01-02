import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';

/**
 * Engine unification G (migration 10900, contract 0.15.10900): the kind registry of the one export door.
 * Each entry names a kind `POST /exports` accepts, its mode (an async job in `document_export_jobs` or a sync
 * file answer), its EN/AR label, its formats, the permission area the handler enforces, and its delivery rule.
 * The registry is data plus registered handlers: a carrier (the PMO site package is the first) registers its kind
 * and handler here instead of building its own export service and routes; the door dispatches to the handler, so
 * every check a kind has (permission, region, owner, disable_export lock, audit, expiry) stays exactly where it is.
 */
type ExportKindMode = 'async' | 'sync';

/** The `scope.kind` values async jobs carry in `document_export_jobs`. */
export type ExportJobKind = 'master_export' | 'zip_export' | 'media_export' | 'audit_export' | 'security_export' | 'pmo_export';

export interface ExportKind {
  /** The door key of `POST /exports {kind}`. */
  key: string;
  mode: ExportKindMode;
  label_en: string;
  label_ar: string;
  /** The formats the kind accepts; null when the kind has no format choice. */
  formats: readonly string[] | null;
  /** The permission area the handler enforces, for the registry read. */
  module: string;
  /** The `scope.kind` of the job row for an async kind; null for a sync kind. */
  job_kind: ExportJobKind | null;
  /** On done the owner is told through the central notifications unit (the handler's own mail/notice stays). */
  notify: boolean;
  /** Who may download a finished job: the requester only, or the requester or a System Admin. Enforced by the handler. */
  download_rule: 'owner' | 'owner_or_admin';
  /** Days a finished job stays downloadable; null when the handler's own expiry rule applies. */
  retention_days: number | null;
  /** `migrated` dispatches through the door today; `carrier` registers from an open PR; `remaining` is listed in the spec. */
  status: 'migrated' | 'carrier' | 'remaining';
}

export const EXPORT_KINDS: readonly ExportKind[] = [
  { key: 'excel_workbook', mode: 'async', label_en: 'Excel workbook export', label_ar: 'تصدير ملف Excel', formats: ['xlsx'], module: 'exports', job_kind: 'master_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'weekly_pack', mode: 'async', label_en: 'Weekly pack', label_ar: 'الحزمة الأسبوعية', formats: ['xlsx', 'pdf'], module: 'exports', job_kind: 'master_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'site_pack', mode: 'async', label_en: 'Site pack', label_ar: 'حزمة الموقع', formats: ['xlsx'], module: 'exports', job_kind: 'master_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'zip', mode: 'async', label_en: 'Documents zip', label_ar: 'أرشيف المستندات المضغوط', formats: ['zip'], module: 'documents', job_kind: 'zip_export', notify: true, download_rule: 'owner_or_admin', retention_days: null, status: 'migrated' },
  { key: 'media', mode: 'async', label_en: 'Media export', label_ar: 'تصدير الوسائط', formats: ['zip'], module: 'media', job_kind: 'media_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'audit_log', mode: 'async', label_en: 'Audit log export', label_ar: 'تصدير سجل التدقيق', formats: ['xlsx', 'csv'], module: 'audit_log', job_kind: 'audit_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'security_log', mode: 'async', label_en: 'Security log export', label_ar: 'تصدير سجل الأمان', formats: ['xlsx', 'csv'], module: 'security_log', job_kind: 'security_export', notify: true, download_rule: 'owner', retention_days: null, status: 'migrated' },
  { key: 'dashboard', mode: 'sync', label_en: 'Dashboard export', label_ar: 'تصدير لوحة المتابعة', formats: ['xlsx'], module: 'dashboard', job_kind: null, notify: false, download_rule: 'owner', retention_days: 0, status: 'migrated' },
  { key: 'daily_plan', mode: 'sync', label_en: 'Daily plan export', label_ar: 'تصدير الخطة اليومية', formats: ['xlsx'], module: 'daily_plan', job_kind: null, notify: false, download_rule: 'owner', retention_days: 0, status: 'migrated' },
  { key: 'error_report', mode: 'sync', label_en: 'Import error report', label_ar: 'تقرير أخطاء الاستيراد', formats: ['xlsx'], module: 'master_import', job_kind: null, notify: false, download_rule: 'owner', retention_days: 0, status: 'migrated' },
  { key: 'announcement_answers', mode: 'sync', label_en: 'Announcement answers', label_ar: 'ردود الإعلان', formats: ['csv'], module: 'announcements', job_kind: null, notify: false, download_rule: 'owner', retention_days: 0, status: 'migrated' },
  { key: 'pmo_site_package', mode: 'async', label_en: 'PMO site package', label_ar: 'حزمة موقع PMO', formats: ['pdf', 'xlsx', 'docx', 'png'], module: 'pmo', job_kind: 'pmo_export', notify: true, download_rule: 'owner', retention_days: 7, status: 'carrier' },
  { key: 'pmo_bulk', mode: 'async', label_en: 'PMO bulk export', label_ar: 'تصدير PMO الجماعي', formats: ['zip'], module: 'pmo', job_kind: 'pmo_export', notify: true, download_rule: 'owner', retention_days: 7, status: 'carrier' },
  { key: 'report', mode: 'sync', label_en: 'Report export', label_ar: 'تصدير التقارير', formats: ['xlsx', 'docx', 'png', 'pdf'], module: 'reports', job_kind: null, notify: false, download_rule: 'owner', retention_days: 0, status: 'remaining' },
];

/** The one CSV cell of the export engine: quoting plus the formula-injection guard (a leading =, +, -, @, tab or
 * carriage return is prefixed with an apostrophe so a spreadsheet never runs the cell). Every CSV a kind or a
 * carrier report writes goes through here instead of a per-screen copy. */
export function exportCsvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const EXPORT_KIND_MAP: ReadonlyMap<string, ExportKind> = new Map(EXPORT_KINDS.map((k) => [k.key, k]));

/** The door key of a job row: the stored `scope.kind`, with the Excel workbook pack kinds and the PMO kinds told apart by their scope fields. */
export function doorKindOf(scope: { kind?: string; export_kind?: string | null; pmo_kind?: string | null } | null | undefined): string {
  switch (scope?.kind) {
    case 'master_export':
      return scope?.export_kind === 'pack' ? 'weekly_pack' : scope?.export_kind === 'site_pack' ? 'site_pack' : 'excel_workbook';
    case 'zip_export':
      return 'zip';
    case 'media_export':
      return 'media';
    case 'audit_export':
      return 'audit_log';
    case 'security_export':
      return 'security_log';
    case 'pmo_export':
      return scope?.pmo_kind === 'bulk' || scope?.export_kind === 'bulk' ? 'pmo_bulk' : 'pmo_site_package';
    default:
      return 'unknown';
  }
}

/**
 * A carrier handler: start answers the job DTO (async) or the file (sync); download answers the finished job.
 * The handler owns permission, region, owner, audit, rate limit, idempotency and expiry — the door adds only
 * the kind check, the format check and the disable_export lock on both routes.
 */
export interface ExportKindHandler {
  start: (auth: AuthContext, params: Record<string, unknown>, format: string | undefined, idemKey: string | undefined, requestId: string | undefined, onStarted: (go: () => void) => void) => Promise<unknown>;
  download?: (auth: AuthContext, id: string) => Promise<{ file: unknown; headers: Record<string, string> }>;
}

/** Runtime registry: built-in kinds dispatch in the door service; carriers register theirs at module init. */
@Injectable()
export class ExportKindRegistry {
  private readonly handlers = new Map<string, ExportKindHandler>();
  private readonly extraKinds = new Map<string, ExportKind>();

  register(kind: ExportKind, handler: ExportKindHandler): void {
    this.extraKinds.set(kind.key, kind);
    this.handlers.set(kind.key, handler);
  }

  handler(key: string): ExportKindHandler | undefined {
    return this.handlers.get(key);
  }

  kind(key: string): ExportKind | undefined {
    return this.extraKinds.get(key) ?? EXPORT_KIND_MAP.get(key);
  }

  /** Every kind the door serves, with carrier kinds marked migrated once their handler is registered. */
  kinds(): ExportKind[] {
    return EXPORT_KINDS.map((k) => (this.handlers.has(k.key) ? { ...k, status: 'migrated' as const } : k))
      .concat([...this.extraKinds.values()].filter((k) => !EXPORT_KIND_MAP.has(k.key)));
  }

  /** The job kinds whose rows the unified list reads (registered async kinds included). */
  jobKinds(): ExportJobKind[] {
    const set = new Set<ExportJobKind>();
    for (const k of this.kinds()) if (k.job_kind && (k.status === 'migrated')) set.add(k.job_kind);
    return [...set];
  }
}
