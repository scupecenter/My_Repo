/** PMO-10 export formats and the shared report-data contract (PMO-09 / PMO-10). */
export type PmoExportFormat = 'pdf' | 'xlsx' | 'docx' | 'png';
export const PMO_EXPORT_FORMATS: PmoExportFormat[] = ['pdf', 'xlsx', 'docx', 'png'];

export type PmoPdfOrientation = 'portrait' | 'landscape';

/** One format of the PMO export package: the file form, what renders it, and the rule that governs it. */
export interface PmoExportFormatDef {
  format: PmoExportFormat;
  /** The engine that renders it: the PDF engine of the Report Center (pdf, png), a workbook (xlsx), an HTML Word document (docx). */
  engine: 'pdf-engine' | 'workbook' | 'word-html' | 'png-engine';
  mime: string;
  extension: string;
  rule: string;
}

export const PMO_EXPORT_FORMAT_DEFS: Record<PmoExportFormat, PmoExportFormatDef> = {
  pdf: { format: 'pdf', engine: 'pdf-engine', mime: 'application/pdf', extension: 'pdf', rule: 'One A4 PDF per site: cover, contents, one section per part. Orientation from Settings > PMO exports.' },
  xlsx: { format: 'xlsx', engine: 'workbook', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx', rule: 'One workbook per site: a Cover sheet and one sheet per part, the same rows as the PDF.' },
  docx: { format: 'docx', engine: 'word-html', mime: 'application/msword', extension: 'doc', rule: 'One Word document per site: the same HTML as the PDF, saved as a Word document.' },
  png: { format: 'png', engine: 'png-engine', mime: 'image/png', extension: 'png', rule: 'One picture per site: the cover of the package as the PDF engine renders it. Height 600 to 8000 px.' },
};

/**
 * The shared report data (PMO-09 produces it, PMO-10 exports it): the scope, the permissions and the filters are applied BEFORE
 * aggregation, so the package holds exactly what the caller may read — the same rows the reports show the caller, never more.
 * A section is one part of the site (tasks, or one register): its columns are the exportable columns of that part, its rows are the
 * records the register list shows the caller for this site, voided records left out.
 */
/**
 * One output column of a section. `width` is the requester's resolved print
 * width in pixels (40..600) when their saved print layout applies to this
 * section; absent means the format's own default, exactly as before.
 */
export interface PmoPackageColumn { code: string; label_en: string; label_ar: string; width?: number }
export interface PmoPackageSection {
  key: string;
  label_en: string;
  label_ar: string;
  columns: PmoPackageColumn[];
  rows: Record<string, unknown>[];
  /** Rows available for this part before the per-part cap. */
  total: number;
  /** True when rows were cut at the per-part cap: the package says so, it never silently drops rows. */
  capped: boolean;
}
/** Where the full list of a capped section lives (cursor-paged, no count cap); tasks are the site task door. */
export function sectionFullListPath(key: string, siteId: string): string {
  return key === 'tasks' ? `GET /sites/${siteId}/tasks` : `GET /registers/${key}/records`;
}

export interface PmoSitePackageData {
  site_id: string;
  site_code: string;
  region: string | null;
  as_of: string;
  generated_at: string;
  generated_by: string;
  sections: PmoPackageSection[];
}

/** Cells that start with = + - @ are written as text so a spreadsheet never runs them as a formula (same guard as the report workbook). */
export function safeCell(v: unknown): string | number {
  if (typeof v === 'number') return v;
  const t = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
}

const ymd = (d: Date): string => d.toISOString().slice(0, 10).replace(/-/g, '');

/** The file name of one site package. The bulk export zips one such file per site. */
export function sitePackageFileName(siteCode: string, at: Date, format: PmoExportFormat): string {
  const def = PMO_EXPORT_FORMAT_DEFS[format];
  return `PMIS_PMO_Site_Package_${(siteCode || 'site').replace(/[^A-Za-z0-9_-]/g, '_')}_${ymd(at)}.${def.extension}`;
}

/** The file name of a bulk export: one zip holding one site package per site. */
export function bulkExportFileName(at: Date): string {
  return `PMIS_PMO_Bulk_Export_${ymd(at)}.zip`;
}

/** The fixed columns of the task section: the same columns the Master export writes for tasks. */
export const PMO_TASK_COLUMNS: Record<string, [string, string]> = {
  site_code: ['Site ID', 'رمز الموقع'], task_code: ['Task Code', 'رمز المهمة'], task_name: ['Task', 'المهمة'], stage: ['Stage', 'المرحلة'],
  task_state: ['State', 'الحالة'], holder: ['Holder', 'المسؤول'], due_date: ['Due Date', 'تاريخ الاستحقاق'], sla_status: ['SLA', 'SLA'], approved_at: ['Approved', 'تاريخ الاعتماد'],
};

/** The fixed columns of the site identity section: the site's own row, from the site record itself. */
export const PMO_SITE_COLUMNS: Record<string, [string, string]> = {
  site_code: ['Site ID', 'رمز الموقع'], region: ['Region', 'المنطقة'],
};

/**
 * Parts a site package leaves out: project-wide figures (project_status) and the dismantle part — the same exclusion as the
 * site pack of the Master export. Milestones stay in the Master export: their values are Master columns, not site records.
 */
export const PMO_SITE_PACKAGE_SKIP = ['project_status', 'dismantle', 'milestones'] as const;
