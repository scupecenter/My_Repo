import { describe, expect, it } from 'vitest';
import {
  canonicalKind, canonicalSheet, canonicalTemplateId, isExcelWorkbookKind, isExcelWorkbookSheet,
  LEGACY_KIND, LEGACY_SHEET, LEGACY_TEMPLATE_ID, EXCEL_WORKBOOK_KIND, EXCEL_WORKBOOK_SHEET, EXCEL_WORKBOOK_TEMPLATE_ID,
} from '../src/common/excel-workbook-aliases';

/**
 * Excel workbook rename (2027-01-02): a signed template issued before the rename carries the
 * retired id and sheet name; the upload accepts it and converts both. New files carry only
 * the Excel workbook names.
 */
describe('excel workbook aliases', () => {
  it('converts the retired template id and sheet name', () => {
    expect(canonicalTemplateId(LEGACY_TEMPLATE_ID)).toBe(EXCEL_WORKBOOK_TEMPLATE_ID);
    expect(canonicalTemplateId(EXCEL_WORKBOOK_TEMPLATE_ID)).toBe(EXCEL_WORKBOOK_TEMPLATE_ID);
    expect(canonicalTemplateId('TPL-CIVIL')).toBe('TPL-CIVIL');
    expect(canonicalSheet(LEGACY_SHEET)).toBe(EXCEL_WORKBOOK_SHEET);
    expect(canonicalSheet('As-Built')).toBe('As-Built');
    expect(isExcelWorkbookSheet(LEGACY_SHEET)).toBe(true);
    expect(isExcelWorkbookSheet(EXCEL_WORKBOOK_SHEET)).toBe(true);
    expect(isExcelWorkbookSheet('Data')).toBe(false);
  });

  it('reads the stored kind as the Excel workbook kind', () => {
    expect(isExcelWorkbookKind(LEGACY_KIND)).toBe(true);
    expect(isExcelWorkbookKind(EXCEL_WORKBOOK_KIND)).toBe(true);
    expect(isExcelWorkbookKind('stream')).toBe(false);
    expect(canonicalKind(LEGACY_KIND)).toBe(EXCEL_WORKBOOK_KIND);
    expect(canonicalKind('stream')).toBe('stream');
  });
});
