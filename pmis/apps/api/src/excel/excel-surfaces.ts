/**
 * The Excel surface registry (item 9, 2026-12-16, items 8740-8749): every template, import,
 * export and report surface that touches a workbook, named once, with its relations to the settings,
 * permissions, storage and audit engines. The 15 source files below are the complete census of the
 * surfaces that once mentioned the previous spreadsheet library; every one now reaches the one
 * internal engine (`excel-engine.ts`) through the Excel gateway (`excel-gateway.ts`), and no new
 * surface may appear without a row here. `test/excel-surfaces.test.ts` enforces both: it scans the
 * source tree and refuses any import of the old library anywhere, and any registry row whose file
 * has vanished.
 *
 * Relations, per surface:
 * - settings: the guarded `imports.excel_security` setting (migration 10910) governs every surface;
 *   `opsLimits` names the extra operational-limit keys the surface already reads.
 * - permission: the module and action of the permissions engine that gate the surface today. The
 *   gateway checks exactly this pair; the surface keeps its own finer checks (regions, tabs, scope).
 * - storage: the object-storage prefix a produced or staged workbook is kept under, or null when the
 *   workbook is streamed to the caller and never stored. Retention follows the Excel security
 *   settings (`retention_days`) for staged import artefacts; export downloads keep their own expiry.
 * - audit: the audit action written for the surface. Surfaces that already write a richer audit row
 *   keep it; the gateway writes `excel.<surface>.<outcome>` only where `auditViaGateway` is true.
 */
type ExcelSurfaceKind = 'template' | 'import' | 'export' | 'report';
type ExcelSurfaceDirection = 'read' | 'write' | 'read-write' | 'stream-write';

export interface ExcelSurface {
  /** Stable id used in audit rows, rate-limit keys and logs. Never renamed. */
  id: string;
  /** The one source file that owns the surface, relative to apps/api. */
  file: string;
  kind: ExcelSurfaceKind;
  direction: ExcelSurfaceDirection;
  /** How the surface reaches the one engine: through the gateway (buffer/stream), directly (the legacy reader), or by gateway types only. */
  via: 'gateway' | 'engine' | 'type-only';
  permission: { module: string; action: 'view' | 'create' | 'edit' | 'export' | 'import' | 'download_documents' | 'view_audit' | 'administer' };
  settings: { excelSecurity: true; opsLimits: readonly string[] };
  storage: { prefix: 'exports' | 'imports' | 'forms' | 'docs' | null; retention: 'excel_security' | 'export_expiry' | 'none' };
  audit: { action: string; viaGateway: boolean };
}

const S = (opsLimits: readonly string[] = []): ExcelSurface['settings'] => ({ excelSecurity: true, opsLimits });

export const EXCEL_SURFACES: readonly ExcelSurface[] = [
  {
    id: 'daily-plan', file: 'src/daily-plan/daily-plan.service.ts', kind: 'report', direction: 'write', via: 'gateway',
    permission: { module: 'daily_plan', action: 'export' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'daily_plan.export', viaGateway: false },
  },
  {
    id: 'dashboard-export', file: 'src/dashboard/dashboard.service.ts', kind: 'report', direction: 'write', via: 'gateway',
    permission: { module: 'dashboard', action: 'export' }, settings: S(['rate.export_per_minute']),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'export', viaGateway: false },
  },
  {
    id: 'excel-workbook-export', file: 'src/exports/excel-workbook-export.service.ts', kind: 'export', direction: 'stream-write', via: 'gateway',
    permission: { module: 'exports', action: 'export' }, settings: S(['export.max_rows']),
    storage: { prefix: 'exports', retention: 'export_expiry' }, audit: { action: 'excel_workbook_export.start', viaGateway: false },
  },
  {
    id: 'excel-workbook-layout', file: 'src/exports/excel-workbook-layout.ts', kind: 'export', direction: 'stream-write', via: 'gateway',
    permission: { module: 'exports', action: 'export' }, settings: S(['export.max_rows']),
    storage: { prefix: 'exports', retention: 'export_expiry' }, audit: { action: 'excel_workbook_export.start', viaGateway: false },
  },
  {
    id: 'weekly-pack', file: 'src/exports/weekly-pack.service.ts', kind: 'export', direction: 'read-write', via: 'gateway',
    permission: { module: 'dashboard', action: 'export' }, settings: S(['rate.export_per_minute']),
    storage: { prefix: 'exports', retention: 'export_expiry' }, audit: { action: 'excel_workbook_export.start', viaGateway: false },
  },
  {
    id: 'import-runner', file: 'src/imports/import-runner.ts', kind: 'import', direction: 'read', via: 'gateway',
    permission: { module: 'templates', action: 'import' }, settings: S(['import.max_rows', 'rate.import_per_minute']),
    storage: { prefix: 'imports', retention: 'excel_security' }, audit: { action: 'import_batch', viaGateway: false },
  },
  {
    id: 'activity-workbook', file: 'src/logs/activity-workbook.ts', kind: 'report', direction: 'write', via: 'gateway',
    permission: { module: 'audit', action: 'view_audit' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'audit.activity_export', viaGateway: true },
  },
  {
    id: 'master-import', file: 'src/master-import/master-import.service.ts', kind: 'import', direction: 'read-write', via: 'gateway',
    // the database door mi_can_use: a System Admin or a delegate of templates administer (never the import grant)
    permission: { module: 'templates', action: 'administer' }, settings: S(['master_import.max_rows', 'rate.import_per_minute']),
    storage: { prefix: 'imports', retention: 'excel_security' }, audit: { action: 'master_import', viaGateway: false },
  },
  {
    id: 'ooxml-reader', file: 'src/master-import/ooxml-reader.ts', kind: 'import', direction: 'read', via: 'engine',
    permission: { module: 'templates', action: 'administer' }, settings: S(['master_import.max_rows']),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'master_import', viaGateway: false },
  },
  {
    id: 'pmo-export-package', file: 'src/pmo-exports/pmo-export-package.ts', kind: 'export', direction: 'write', via: 'engine',
    permission: { module: 'exports', action: 'export' }, settings: S(['rate.export_per_minute', 'export.max_rows']),
    storage: { prefix: 'exports', retention: 'export_expiry' }, audit: { action: 'pmo_export', viaGateway: true },
  },
  {
    id: 'structure-proposals', file: 'src/registers/structure-proposals.service.ts', kind: 'template', direction: 'write', via: 'gateway',
    permission: { module: 'fields', action: 'edit' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'structure_proposal.differences', viaGateway: true },
  },
  {
    id: 'staff-registry', file: 'src/staff-registry/staff-registry.service.ts', kind: 'template', direction: 'read-write', via: 'gateway',
    permission: { module: 'users', action: 'edit' }, settings: S(['import.max_rows', 'rate.import_per_minute']),
    storage: { prefix: 'imports', retention: 'excel_security' }, audit: { action: 'people_staff_bulk', viaGateway: false },
  },
  {
    id: 'templates-import', file: 'src/templates/import.service.ts', kind: 'import', direction: 'read-write', via: 'gateway',
    permission: { module: 'templates', action: 'import' }, settings: S(['import.max_rows', 'rate.import_per_minute']),
    storage: { prefix: 'imports', retention: 'excel_security' }, audit: { action: 'import_batch.error_report', viaGateway: false },
  },
  {
    id: 'structure-sheet', file: 'src/templates/structure-sheet.ts', kind: 'template', direction: 'read-write', via: 'type-only',
    permission: { module: 'templates', action: 'import' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'import_batch', viaGateway: false },
  },
  {
    id: 'templates', file: 'src/templates/templates.service.ts', kind: 'template', direction: 'write', via: 'gateway',
    permission: { module: 'templates', action: 'download_documents' }, settings: S(['prefill.max_rows', 'prefill.max_sites']),
    storage: { prefix: 'forms', retention: 'none' }, audit: { action: 'template.download', viaGateway: false },
  },
  {
    id: 'assets-register-template', file: 'src/assets/assets.service.ts', kind: 'template', direction: 'write', via: 'gateway',
    permission: { module: 'assets', action: 'download_documents' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'asset_register.template', viaGateway: true },
  },
  {
    id: 'assets-register-export', file: 'src/assets/assets.service.ts', kind: 'export', direction: 'write', via: 'gateway',
    permission: { module: 'assets', action: 'export' }, settings: S(),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'asset_register.export', viaGateway: true },
  },
  {
    id: 'assets-register-import', file: 'src/assets/assets.service.ts', kind: 'import', direction: 'read', via: 'gateway',
    permission: { module: 'assets', action: 'import' }, settings: S(['import.max_rows']),
    storage: { prefix: null, retention: 'none' }, audit: { action: 'asset_register.import', viaGateway: true },
  },
] as const;

const BY_ID = new Map<string, ExcelSurface>(EXCEL_SURFACES.map((s) => [s.id, s]));

/** The registry row of a surface; an unregistered surface is refused, never silently allowed. */
export function excelSurface(id: string): ExcelSurface {
  const surface = BY_ID.get(id);
  if (!surface) throw new Error(`Unregistered Excel surface "${id}": add it to src/excel/excel-surfaces.ts first.`);
  return surface;
}

