import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  ExcelEngineError,
  readExcelWorkbook,
  sheetValues,
  writeExcelWorkbook,
  type ExcelWorkbookInput,
} from '../src/excel/excel-engine';

/**
 * Golden tests for the workbook writer (item 2 of the internal Excel engine): a very-hidden identity,
 * structure and sheet protection with locked cells, drop-down lists from settings, number and Arabic date
 * formats, right-to-left Arabic sheets, merges, auto-filter, print setup, rich text and hyperlinks.
 * The engine is the only writer; fflate only compresses. exceljs, still in the product until every
 * caller moves, is used here only as an independent witness that the golden file opens with the same
 * values and features. The same golden file was also opened in LibreOffice and openpyxl when written.
 */

const STAMP = new Date(Date.UTC(2026, 11, 16, 8, 0, 0));

function goldenBook(): ExcelWorkbookInput {
  return {
    creator: 'Scope Center',
    title: 'قالب موقع',
    created: STAMP,
    modified: STAMP,
    identity: { template_id: 'tpl-golden-1', version: 3, checksum: 'abc123' },
    sheets: [
      {
        name: 'بيانات',
        rightToLeft: true,
        tabColor: '1F6F83',
        freeze: { x: 1, y: 1 },
        autoFilter: 'A1:E1',
        columns: [{ width: 18 }, { width: 24 }, { width: 16 }, { width: 16 }, { width: 30 }],
        merges: ['A5:E5'],
        validations: [
          {
            range: 'B2:B100', type: 'list', values: ['طرابلس', 'بنغازي', 'سبها'],
            errorTitle: 'المنطقة', error: 'اختر منطقة', promptTitle: 'اختر', prompt: 'من القائمة',
          },
          { range: 'C2:C100', type: 'date', min: new Date(Date.UTC(2020, 0, 1)), max: new Date(Date.UTC(2035, 11, 31)) },
          { range: 'D2:D100', type: 'decimal', min: 0, max: 1e12 },
        ],
        print: {
          orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
          printArea: 'A1:E5', printTitlesRows: '1:1', header: '&Cقالب', footer: 'Page &P / &N',
          margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.2, footer: 0.2 },
        },
        rows: [
          ['معرف الموقع', 'المنطقة', 'التاريخ', 'المبلغ', 'رابط'].map((v) => ({
            value: v,
            style: {
              font: { bold: true, color: 'FFFFFF', name: 'Calibri', complexName: 'Traditional Arabic', charset: 178 },
              fill: { pattern: 'solid' as const, fgColor: '1F6F83' },
              alignment: { horizontal: 'center' as const, wrapText: true, readingOrder: 2 as const },
            },
          })),
          [
            { value: 'XX001', style: { locked: false, numFmt: '@' } },
            { value: 'طرابلس', style: { locked: false } },
            { value: new Date(Date.UTC(2026, 11, 16)), style: { locked: false, numFmt: '[$-ar-LY]yyyy-mm-dd' } },
            { value: 1234.5, style: { locked: false, numFmt: '#,##0.00' } },
            { value: 'فتح', hyperlink: 'https://example.com/x?a=1&b=2', tooltip: 'رابط خارجي' },
          ],
          [
            '=SUM(A1:A2)',
            { richText: [{ text: 'عريض ', font: { bold: true } }, { text: 'عربي', font: { complexName: 'Traditional Arabic', charset: 178, color: 'B3261E' } }] },
            true,
            null,
            { value: 'داخلي', hyperlink: '#بيانات!A1' },
          ],
          [
            { value: 0.25, style: { numFmt: '0.00%' } },
            { value: -42, style: { numFmt: '#,##0 ;[Red](#,##0)' } },
            '١٢٣٤٥',
            false,
            'نص',
          ],
          [{ value: 'عنوان مدمج', style: { font: { bold: true, size: 13 }, alignment: { horizontal: 'center' as const, readingOrder: 2 as const } } }],
        ],
      },
      { name: 'تعليمات', rightToLeft: true, rows: [['املأ ورقة البيانات.']] },
    ],
  };
}

const part = (buf: Buffer, name: string): string =>
  strFromU8(unzipSync(new Uint8Array(buf))[name] as Uint8Array);

describe('excel writer golden workbook', () => {
  it('is deterministic and matches the golden package hash and part inventory', () => {
    const a = writeExcelWorkbook(goldenBook());
    const b = writeExcelWorkbook(goldenBook());
    expect(a.equals(b)).toBe(true);
    expect(Object.keys(unzipSync(new Uint8Array(a))).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'docProps/custom.xml',
      'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml',
      'xl/worksheets/_rels/sheet1.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
      'xl/worksheets/sheet3.xml', 'xl/worksheets/sheet4.xml',
    ]);
    // A change here must be a deliberate format change, reviewed against Excel and LibreOffice.
    expect(createHash('sha256').update(a).digest('hex')).toBe(GOLDEN_SHA256);
  });

  it('writes identity very hidden, protects structure and every sheet, and reads everything back', () => {
    const buf = writeExcelWorkbook(goldenBook());
    const back = readExcelWorkbook(buf);
    expect(back.sheetNames).toEqual(['بيانات', 'تعليمات', '_lists', '_identity']);
    expect(back.structureProtected).toBe(true);
    expect(back.identity).toEqual({ template_id: 'tpl-golden-1', version: '3', checksum: 'abc123' });
    for (const sheet of back.sheets) expect(sheet.protected, sheet.name).toBe(true);
    expect(back.sheets.find((s) => s.name === '_identity')?.state).toBe('veryHidden');
    expect(back.sheets.find((s) => s.name === '_lists')?.state).toBe('veryHidden');
    const data = back.sheets[0] as NonNullable<(typeof back.sheets)[0]>;
    expect(data.rightToLeft).toBe(true);
    expect(data.freeze).toEqual({ x: 1, y: 1 });
    expect(data.merges).toEqual(['A5:E5']);
    expect(data.autoFilter).toBe('A1:E1');
    expect(data.print).toEqual({ orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0, printTitlesRows: '1:1' });
    expect(data.validations.map((v) => v.type)).toEqual(['list', 'date', 'decimal']);
    expect(data.validations[0]?.formula1).toBe("'_lists'!$A$1:$A$3");
    expect(sheetValues(data)[1]).toEqual(['XX001', 'طرابلس', new Date(Date.UTC(2026, 11, 16)), 1234.5, 'فتح']);
    expect(data.rows.get(2)?.get('A')?.locked).toBe(false);
    expect(data.rows.get(2)?.get('C')?.numFmt).toBe('[$-ar-LY]yyyy-mm-dd');
    expect(data.rows.get(4)?.get('A')?.numFmt).toBe('0.00%');
    expect(data.rows.get(4)?.get('B')?.numFmt).toBe('#,##0 ;[Red](#,##0)');
    expect(data.rows.get(3)?.get('A')?.value).toBe('=SUM(A1:A2)');
    expect(data.rows.get(3)?.get('A')?.formula).toBeUndefined();
    expect(data.rows.get(3)?.get('B')?.richText?.map((r) => r.text)).toEqual(['عريض ', 'عربي']);
    expect(data.rows.get(2)?.get('E')?.hyperlink).toBe('https://example.com/x?a=1&b=2');
    expect(data.rows.get(3)?.get('E')?.hyperlink).toBe('#بيانات!A1');
    // Identity defined names point at each entry's own value cell, hidden.
    const workbook = part(buf, 'xl/workbook.xml');
    expect(workbook).toContain('<definedName name="template_id" hidden="1">\'_identity\'!$B$1</definedName>');
    expect(workbook).toContain('<definedName name="version" hidden="1">\'_identity\'!$B$2</definedName>');
    expect(workbook).toContain('<definedName name="checksum" hidden="1">\'_identity\'!$B$3</definedName>');
    expect(workbook).toContain('lockStructure="1"');
    const sheet = part(buf, 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('<sheetProtection sheet="1"');
    expect(part(buf, 'xl/styles.xml')).toContain('readingOrder="2"');
  });

  it('the library still in the product opens the golden file with the same values and features', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(writeExcelWorkbook(goldenBook()) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => [w.name, w.state])).toEqual([
      ['بيانات', 'visible'], ['تعليمات', 'visible'], ['_lists', 'veryHidden'], ['_identity', 'veryHidden'],
    ]);
    const ws = wb.getWorksheet('بيانات') as ExcelJS.Worksheet;
    expect(ws.getCell('A2').value).toBe('XX001');
    expect(ws.getCell('B2').value).toBe('طرابلس');
    expect(ws.getCell('C2').value).toEqual(new Date(Date.UTC(2026, 11, 16)));
    expect(ws.getCell('D2').value).toBe(1234.5);
    expect(ws.getCell('A3').value).toBe('=SUM(A1:A2)');
    expect(ws.model.merges).toEqual(['A5:E5']);
    expect(ws.autoFilter).toBe('A1:E1');
    expect(ws.getCell('B2').dataValidation?.type).toBe('list');
    expect(ws.getCell('B2').dataValidation?.formulae).toEqual(["'_lists'!$A$1:$A$3"]);
  });
});

describe('excel writer lists, text safety and input handling', () => {
  it('writes long Arabic setting lists once, deduplicated, including commas and quotes in values', () => {
    const values = Array.from({ length: 5000 }, (_, i) => `قيمة-${i}`);
    const buf = writeExcelWorkbook({
      sheets: [{
        name: 'Data', rows: [['x']],
        validations: [
          { range: 'A1:A9', type: 'list', values },
          { range: 'B1:B9', type: 'list', values },
          { range: 'C1:C9', type: 'list', values: ['a,b', '"quoted"', 'سبها'] },
        ],
      }],
    });
    const back = readExcelWorkbook(buf);
    expect(back.sheetNames).toEqual(['Data', '_lists']);
    expect(back.sheets[0]?.validations.map((v) => v.formula1)).toEqual([
      "'_lists'!$A$1:$A$5000", "'_lists'!$A$1:$A$5000", "'_lists'!$B$1:$B$3",
    ]);
    const lists = sheetValues(back.sheets[1] as NonNullable<(typeof back.sheets)[0]>);
    expect(lists[4999]?.[0]).toBe('قيمة-4999');
    expect(lists[0]?.[1]).toBe('a,b');
    expect(lists[1]?.[1]).toBe('"quoted"');
  });

  it('never writes text as a formula, whatever it starts with', () => {
    const texts = ['=SUM(A1:A2)', '+1+1', '-2+3', '@SUM(A1)', '|calc', '%1'];
    const back = readExcelWorkbook(writeExcelWorkbook({ sheets: [{ name: 'Data', rows: [texts] }] }));
    expect(sheetValues(back.sheets[0] as NonNullable<(typeof back.sheets)[0]>)[0]).toEqual(texts);
    for (const cell of (back.sheets[0] as NonNullable<(typeof back.sheets)[0]>).rows.get(1)?.values() ?? []) {
      expect(cell.formula).toBeUndefined();
    }
  });

  it('does not mutate the caller input and accepts a frozen input object', () => {
    const input: ExcelWorkbookInput = {
      sheets: [{ name: 'Data', rows: [['x']], validations: [{ range: 'A1:A9', type: 'list', values: ['a', 'b'] }] }],
    };
    writeExcelWorkbook(input);
    expect(input.sheets[0]?.validations?.[0]?.sourceRange).toBeUndefined();
    const frozen = Object.freeze({
      sheets: [Object.freeze({
        name: 'Data', rows: [['x']],
        validations: Object.freeze([Object.freeze({ range: 'A1:A9', type: 'list' as const, values: ['a'] })]),
      })],
    }) as unknown as ExcelWorkbookInput;
    expect(writeExcelWorkbook(frozen).length).toBeGreaterThan(0);
  });

  it('preserves newlines in prompt and tooltip attributes instead of letting XML normalise them away', () => {
    const buf = writeExcelWorkbook({
      sheets: [{
        name: 'Data',
        rows: [[{ value: 'x', hyperlink: 'https://example.com', tooltip: 'line1\nline2' }]],
        validations: [{ range: 'A1:A9', type: 'whole', min: 1, max: 2, prompt: 'first\nsecond' }],
      }],
    });
    const sheet = part(buf, 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('tooltip="line1&#10;line2"');
    expect(sheet).toContain('prompt="first&#10;second"');
  });

  it('numbers conditional-format priorities sequentially on a sheet', () => {
    const buf = writeExcelWorkbook({
      sheets: [{
        name: 'Data', rows: [[1]],
        conditionalFormats: [
          { range: 'A1:A9', operator: 'lessThan', value: 0, style: { font: { bold: true } } },
          { range: 'A1:A9', operator: 'greaterThan', value: 10, style: { font: { italic: true } } },
        ],
      }],
    });
    expect([...part(buf, 'xl/worksheets/sheet1.xml').matchAll(/priority="(\d+)"/g)].map((m) => m[1])).toEqual(['1', '2']);
  });
});

describe('excel writer refusals: never a broken or externally-linked workbook', () => {
  it('refuses external workbook references in list sources, print areas and internal links', () => {
    const bad: [string, ExcelWorkbookInput][] = [
      ['external list source', { sheets: [{ name: 'Data', rows: [['x']], validations: [{ range: 'A1:A9', type: 'list', sourceRange: "'[evil.xlsx]Sheet1'!$A$1:$A$3" }] }] }],
      ['external print area', { sheets: [{ name: 'Data', rows: [['x']], print: { printArea: "'[evil.xlsx]S'!$A$1:$B$2" } }] }],
      ['external internal link', { sheets: [{ name: 'Data', rows: [[{ value: 'x', hyperlink: "#'[evil.xlsx]S'!A1" }]] }] }],
    ];
    for (const [name, input] of bad) expect(() => writeExcelWorkbook(input), name).toThrow(ExcelEngineError);
  });

  it('refuses invalid geometry, bounds and active sheets instead of writing a file Excel must repair', () => {
    const bad: [string, ExcelWorkbookInput][] = [
      ['active sheet hidden', { identity: { a: '1' }, activeSheet: 1, sheets: [{ name: 'Data', rows: [['x']] }] }],
      ['active sheet out of range', { activeSheet: 99, sheets: [{ name: 'Data', rows: [['x']] }] }],
      ['negative column width', { sheets: [{ name: 'Data', columns: [{ width: -5 }], rows: [['x']] }] }],
      ['negative row height', { sheets: [{ name: 'Data', rows: [{ cells: ['x'], height: -2 }] }] }],
      ['negative font size', { sheets: [{ name: 'Data', rows: [[{ value: 'x', style: { font: { size: -1 } } }]] }] }],
      ['print scale zero', { sheets: [{ name: 'Data', print: { scale: 0 }, rows: [['x']] }] }],
      ['negative margin', { sheets: [{ name: 'Data', print: { margins: { left: -1 } }, rows: [['x']] }] }],
      ['negative freeze', { sheets: [{ name: 'Data', freeze: { x: -1, y: 1 }, rows: [['x']] }] }],
      ['invalid selection', { sheets: [{ name: 'Data', selection: 'ZZZ9999999', rows: [['x']] }] }],
      ['validation minimum above maximum', { sheets: [{ name: 'Data', rows: [['x']], validations: [{ range: 'A1:A9', type: 'whole', min: 10, max: 1 }] }] }],
      ['conditional format between without second value', {
        sheets: [{ name: 'Data', rows: [[1]], conditionalFormats: [{ range: 'A1:A9', operator: 'between', value: 1, style: { font: { bold: true } } }] }],
      }],
    ];
    for (const [name, input] of bad) expect(() => writeExcelWorkbook(input), name).toThrow(ExcelEngineError);
  });
});

const GOLDEN_SHA256 = '83f3484058ab6bc1f8ddaec9eb7e3a9ce57073a0a6fb6b0dc5ed87e6467dfe02';
