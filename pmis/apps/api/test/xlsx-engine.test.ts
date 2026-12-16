import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync, zipSync, strToU8 } from 'fflate';
import { readXlsx, sheetValues, writeXlsx, XlsxEngineError } from '../src/excel/xlsx-engine';

describe('internal xlsx engine', () => {
  it('round-trips Arabic RTL, hidden identity, locking, lists and dates', () => {
    const buf = writeXlsx({
      protectStructure: true,
      sheets: [
        {
          name: 'القالب',
          rtl: true,
          protect: true,
          freezeRows: 1,
          columnWidths: [24, 18],
          rows: [
            [{ value: 'الموقع', style: { bold: true, fillColor: 'D9E2F3', locked: true } }, { value: 'الحالة', style: { bold: true } }],
            [{ value: 'طرابلس', style: { locked: false } }, { value: 'جديد', style: { locked: false } }],
            [42, new Date(Date.UTC(2026, 11, 16))],
          ],
          validations: [{ range: 'B2:B100', list: ['جديد', 'جارٍ', 'مكتمل'] }],
          merges: ['A4:B4'],
          autoFilter: 'A1:B3',
        },
        { name: '_identity', state: 'veryHidden', rows: [['tpl-1', 'v3', 'abc123']] },
      ],
    });

    const parts = unzipSync(new Uint8Array(buf));
    const sheet1 = strFromU8(parts['xl/worksheets/sheet1.xml'] as Uint8Array);
    expect(sheet1).toContain('rightToLeft="1"');
    expect(sheet1).toContain('sheetProtection');
    expect(sheet1).toContain('dataValidation');
    expect(strFromU8(parts['xl/workbook.xml'] as Uint8Array)).toContain('veryHidden');
    expect(strFromU8(parts['xl/styles.xml'] as Uint8Array)).toContain('locked="0"');

    const sheets = readXlsx(buf);
    expect(sheets.map((s) => s.name)).toEqual(['القالب', '_identity']);
    expect(sheets[1]?.state).toBe('veryHidden');
    expect(sheetValues(sheets[0] as never)).toEqual([
      ['الموقع', 'الحالة'],
      ['طرابلس', 'جديد'],
      [42, '2026-12-16'],
    ]);
  });

  it('never evaluates formulas and refuses macros/external links', () => {
    const buf = writeXlsx({ sheets: [{ name: 'S', rows: [[{ value: 3, formula: '1+2' }]] }] });
    const cell = readXlsx(buf)[0]?.rows.get(1)?.get('A');
    expect(cell).toEqual({ value: 3, formula: true });

    const evil = Buffer.from(
      zipSync({
        'xl/workbook.xml': strToU8('<workbook/>'),
        'xl/vbaProject.bin': strToU8('MZ'),
      }),
    );
    expect(() => readXlsx(evil)).toThrow(XlsxEngineError);
    expect(() => readXlsx(Buffer.from('not a zip'))).toThrow(XlsxEngineError);
  });

  it('rejects invalid workbooks on write', () => {
    expect(() => writeXlsx({ sheets: [] })).toThrow(XlsxEngineError);
    expect(() => writeXlsx({ sheets: [{ name: 'a/b', rows: [] }] })).toThrow(XlsxEngineError);
    expect(() => writeXlsx({ sheets: [{ name: 'x', state: 'veryHidden', rows: [] }] })).toThrow(XlsxEngineError);
  });
});
