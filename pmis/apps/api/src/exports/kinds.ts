/**
 * U-07 (contract 0.15.4231): the kind registry of the one export door. Each entry names a kind the door
 * `POST /exports` accepts, its mode (an async job in `document_export_jobs` or a sync file answer), its label,
 * its formats and the permission area the existing handler enforces. The registry is pure data; the dispatch
 * in `export-door.service.ts` maps a key to the existing service, so every check a kind has today (permission,
 * owner, lock, audit, expiry) stays exactly where it is.
 */
export type ExportKindMode = 'async' | 'sync';

/** The `scope.kind` values async jobs carry in `document_export_jobs`. */
export type ExportJobKind = 'master_export' | 'zip_export' | 'media_export' | 'audit_export' | 'security_export';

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
  /** Hook for the notification writer (U-03, FR-8): on done the owner is told. No behaviour today. */
  notify: boolean;
}

export const EXPORT_KINDS: readonly ExportKind[] = [
  { key: 'master', mode: 'async', label_en: 'Master export', label_ar: 'التصدير الرئيسي', formats: ['xlsx'], module: 'exports', job_kind: 'master_export', notify: true },
  { key: 'weekly_pack', mode: 'async', label_en: 'Weekly pack', label_ar: 'الحزمة الأسبوعية', formats: ['xlsx', 'pdf'], module: 'exports', job_kind: 'master_export', notify: true },
  { key: 'site_pack', mode: 'async', label_en: 'Site pack', label_ar: 'حزمة الموقع', formats: ['xlsx'], module: 'exports', job_kind: 'master_export', notify: true },
  { key: 'zip', mode: 'async', label_en: 'Documents zip', label_ar: 'أرشيف المستندات المضغوط', formats: ['zip'], module: 'documents', job_kind: 'zip_export', notify: true },
  { key: 'media', mode: 'async', label_en: 'Media export', label_ar: 'تصدير الوسائط', formats: ['zip'], module: 'media', job_kind: 'media_export', notify: true },
  { key: 'audit_log', mode: 'async', label_en: 'Audit log export', label_ar: 'تصدير سجل التدقيق', formats: ['xlsx', 'csv'], module: 'audit_log', job_kind: 'audit_export', notify: true },
  { key: 'security_log', mode: 'async', label_en: 'Security log export', label_ar: 'تصدير سجل الأمان', formats: ['xlsx', 'csv'], module: 'security_log', job_kind: 'security_export', notify: true },
  { key: 'dashboard', mode: 'sync', label_en: 'Dashboard export', label_ar: 'تصدير لوحة المتابعة', formats: ['xlsx'], module: 'dashboard', job_kind: null, notify: false },
  { key: 'daily_plan', mode: 'sync', label_en: 'Daily plan export', label_ar: 'تصدير الخطة اليومية', formats: ['xlsx'], module: 'daily_plan', job_kind: null, notify: false },
  { key: 'error_report', mode: 'sync', label_en: 'Import error report', label_ar: 'تقرير أخطاء الاستيراد', formats: ['xlsx'], module: 'master_import', job_kind: null, notify: false },
  { key: 'announcement_answers', mode: 'sync', label_en: 'Announcement answers', label_ar: 'ردود الإعلان', formats: ['csv'], module: 'announcements', job_kind: null, notify: false },
];

export const EXPORT_KIND_MAP: ReadonlyMap<string, ExportKind> = new Map(EXPORT_KINDS.map((k) => [k.key, k]));

/** The door key of a job row: the stored `scope.kind`, with the Master pack kinds told apart by `export_kind`. */
export function doorKindOf(scope: { kind?: string; export_kind?: string | null } | null | undefined): string {
  switch (scope?.kind) {
    case 'master_export':
      return scope?.export_kind === 'pack' ? 'weekly_pack' : scope?.export_kind === 'site_pack' ? 'site_pack' : 'master';
    case 'zip_export':
      return 'zip';
    case 'media_export':
      return 'media';
    case 'audit_export':
      return 'audit_log';
    case 'security_export':
      return 'security_log';
    default:
      return 'unknown';
  }
}
