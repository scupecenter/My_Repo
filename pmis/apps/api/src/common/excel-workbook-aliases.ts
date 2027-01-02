/**
 * Excel workbook naming (owner ruling 2027-01-02): the system creates the structure, the workflow
 * and the signed template for download and data entry; there is no other name for it in code,
 * templates or descriptions. This module is the one place that still names the retired aliases,
 * so a signed template file issued before the rename is accepted and converted, and the stored
 * database values that predate the rename keep working. Nothing new is issued under an alias.
 */
export const EXCEL_WORKBOOK_TEMPLATE_ID = 'TPL-EXCEL-WORKBOOK';
export const EXCEL_WORKBOOK_SHEET = 'Excel workbook';
export const EXCEL_WORKBOOK_KIND = 'excel_workbook';

/** Retired aliases, accepted on input only and converted to the canonical name above. */
export const LEGACY_TEMPLATE_ID = 'TPL-MASTER';
export const LEGACY_SHEET = 'Master';
export const LEGACY_KIND = 'master';
export const LEGACY_PART_KIND = 'master';
export const LEGACY_SOURCE = 'master_template';
export const LEGACY_EXPORT_KIND = 'master_export';
export const LEGACY_EXPORT_KEY = 'master';
export const LEGACY_COLUMN_KEY = 'master_col';

/** The canonical template id of a file or request that may carry the retired id. */
export function canonicalTemplateId(id: string): string {
  return id === LEGACY_TEMPLATE_ID ? EXCEL_WORKBOOK_TEMPLATE_ID : id;
}

/** True for the whole Excel workbook template, under its canonical or its stored kind. */
export function isExcelWorkbookKind(kind: string | null | undefined): boolean {
  return kind === EXCEL_WORKBOOK_KIND || kind === LEGACY_KIND;
}

/** The canonical kind shown outside the database for a stored template kind. */
export function canonicalKind(kind: string): string {
  return kind === LEGACY_KIND ? EXCEL_WORKBOOK_KIND : kind;
}

/** The canonical sheet name of a part that may carry the retired sheet name. */
export function canonicalSheet(sheet: string): string {
  return sheet === LEGACY_SHEET ? EXCEL_WORKBOOK_SHEET : sheet;
}

/** True when a workbook sheet is the Excel workbook sheet, under either name. */
export function isExcelWorkbookSheet(sheet: string): boolean {
  return sheet === EXCEL_WORKBOOK_SHEET || sheet === LEGACY_SHEET;
}
