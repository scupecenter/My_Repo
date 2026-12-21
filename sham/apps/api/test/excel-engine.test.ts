import { createHash } from 'node:crypto';
import * as Xlsx from './workbook';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  ExcelEngineError,
  readExcelWorkbook,
  sheetValues,
  writeExcelWorkbook,
  type ExcelWorkbookInput,
} from '../src/excel/excel-engine';
import { OoxmlWorkbook, masterHeaders } from '../src/master-import/ooxml-reader';

/**
 * The one spreadsheet engine: writer and values-only reader with no external spreadsheet library (fflate is
 * compression only). The test helper in ./workbook.ts is the engine's own model with the load/writeBuffer
 * face the tests use; it cross-checks the declarative face: the model must read what the writer writes,
 * and the reader must read what the model writes.
 */

const STAMP = new Date(Date.UTC(2026, 11, 16, 8, 0, 0));

function templateBook(): ExcelWorkbookInput {
  return {
    creator: 'Scope Center',
    title: 'Site template',
    created: STAMP,
    identity: { template_id: 'tpl-1', version: 3 },
    sheets: [
      {
        name: 'Data',
        rightToLeft: true,
        tabColor: '1F6F83',
        freeze: { x: 1, y: 1 },
        autoFilter: 'A1:E1',
        columns: [{ width: 18 }, { width: 24 }, { width: 14 }, { width: 14 }, { width: 30 }],
        merges: ['A5:E5'],
        validations: [
          { range: 'B2:B100', type: 'list', values: ['Tripoli', 'Benghazi', 'سبها'], errorTitle: 'Region', error: 'Choose a region.' },
          { range: 'C2:C100', type: 'date', min: new Date(Date.UTC(2020, 0, 1)), max: new Date(Date.UTC(2035, 11, 31)) },
          { range: 'D2:D100', type: 'decimal', min: -1e12, max: 1e12 },
        ],
        conditionalFormats: [{ range: 'D2:D100', operator: 'lessThan', value: 0, style: { font: { color: 'B3261E', bold: true } } }],
        print: {
          orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
          printTitlesRows: '1:1', footer: 'Page &P / &N',
        },
        rows: [
          ['Site ID', 'المنطقة', 'Date', 'Amount', 'Link'].map((v) => ({
            value: v,
            style: {
              font: { bold: true, color: 'FFFFFF' },
              fill: { pattern: 'solid' as const, fgColor: '1F6F83' },
              alignment: { horizontal: 'center' as const, wrapText: true, readingOrder: 2 as const },
            },
          })),
          [
            { value: 'XX001', style: { locked: false, numFmt: '@' } },
            { value: 'Tripoli', style: { locked: false } },
            { value: new Date(Date.UTC(2026, 11, 16)), style: { locked: false } },
            { value: 1234.5, style: { numFmt: '#,##0.00', locked: false } },
            { value: 'Open', hyperlink: 'https://example.com/x?a=1&b=2', style: { font: { color: '0563C1', underline: true } } },
          ],
          [
            '=SUM(A1:A2)',
            { richText: [{ text: 'Bold ', font: { bold: true } }, { text: 'عربي', font: { complexName: 'Traditional Arabic', charset: 178, color: 'B3261E' } }] },
            true,
            null,
            { value: 'Internal', hyperlink: '#Data!A1' },
          ],
          [],
          [{ value: 'Merged title', style: { font: { bold: true, size: 13 } } }],
        ],
      },
      { name: 'Instructions', rows: [['Fill the Data sheet.']] },
    ],
  };
}

describe('excel engine writer: identity, protection, lists, Arabic, print', () => {
  it('writes a very-hidden identity and lists sheet, protects structure and every sheet, and reads back', () => {
    const buf = writeExcelWorkbook(templateBook());
    const back = readExcelWorkbook(buf);
    expect(back.sheetNames).toEqual(['Data', 'Instructions', '_lists', '_identity']);
    expect(back.structureProtected).toBe(true);
    expect(back.identity).toEqual({ template_id: 'tpl-1', version: '3' });
    expect(back.properties.creator).toBe('Scope Center');
    expect(back.properties.created).toBe('2026-12-16T08:00:00Z');
    const data = back.sheets[0] as NonNullable<(typeof back.sheets)[0]>;
    expect(data.state).toBe('visible');
    expect(data.protected).toBe(true);
    expect(data.rightToLeft).toBe(true);
    expect(data.freeze).toEqual({ x: 1, y: 1 });
    expect(data.merges).toEqual(['A5:E5']);
    expect(data.autoFilter).toBe('A1:E1');
    expect(data.tabColor).toBe('FF1F6F83');
    expect(data.print).toEqual({ orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0, printTitlesRows: '1:1' });
    expect(data.validations.map((v) => v.type)).toEqual(['list', 'date', 'decimal']);
    expect(data.validations[0]?.formula1).toBe("'_lists'!$A$1:$A$3");
    for (const sheet of back.sheets) expect(sheet.protected).toBe(true);
    expect(back.sheets.find((s) => s.name === '_identity')?.state).toBe('veryHidden');
    expect(back.sheets.find((s) => s.name === '_lists')?.state).toBe('veryHidden');
    expect(sheetValues(back.sheets.find((s) => s.name === '_lists') as NonNullable<(typeof back.sheets)[0]>))
      .toEqual([['Tripoli'], ['Benghazi'], ['سبها']]);
  });

  it('keeps values typed: text that looks like a formula stays text, dates stay dates, rich text and links survive', () => {
    const back = readExcelWorkbook(writeExcelWorkbook(templateBook()));
    const data = back.sheets[0] as NonNullable<(typeof back.sheets)[0]>;
    expect(sheetValues(data)[1]).toEqual(['XX001', 'Tripoli', new Date(Date.UTC(2026, 11, 16)), 1234.5, 'Open']);
    expect(data.rows.get(3)?.get('A')?.value).toBe('=SUM(A1:A2)');
    expect(data.rows.get(3)?.get('A')?.formula).toBeUndefined();
    const rich = data.rows.get(3)?.get('B');
    expect(rich?.value).toBe('Bold عربي');
    expect(rich?.richText?.[0]?.font?.bold).toBe(true);
    expect(rich?.richText?.[1]?.text).toBe('عربي');
    expect(data.rows.get(2)?.get('E')?.hyperlink).toBe('https://example.com/x?a=1&b=2');
    expect(data.rows.get(3)?.get('E')?.hyperlink).toBe('#Data!A1');
    expect(data.rows.get(2)?.get('D')?.numFmt).toBe('#,##0.00');
    expect(data.rows.get(2)?.get('A')?.locked).toBe(false);
  });

  it('is deterministic: the same input and stamps give the same bytes (golden)', () => {
    const a = writeExcelWorkbook(templateBook());
    const b = writeExcelWorkbook(templateBook());
    expect(a.equals(b)).toBe(true);
    const parts = unzipSync(new Uint8Array(a));
    expect(Object.keys(parts).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'docProps/custom.xml',
      'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml',
      'xl/worksheets/_rels/sheet1.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
      'xl/worksheets/sheet3.xml', 'xl/worksheets/sheet4.xml',
    ]);
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml'] as Uint8Array);
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('<sheetProtection sheet="1"');
    expect(sheet).toContain('selectLockedCells="0"');
    expect(sheet).toContain('<mergeCell ref="A5:E5"/>');
    expect(sheet).toContain('<autoFilter ref="A1:E1"/>');
    expect(strFromU8(parts['xl/styles.xml'] as Uint8Array)).toContain('readingOrder="2"');
    expect(strFromU8(parts['xl/workbook.xml'] as Uint8Array)).toContain('lockStructure="1"');
    expect(strFromU8(parts['docProps/custom.xml'] as Uint8Array)).toContain('name="template_id"');
    // Golden hash of the whole package; a change here must be a deliberate format change.
    expect(createHash('sha256').update(a).digest('hex')).toBe(GOLDEN_SHA256);
  });

  it('hashes a protection password and never writes it in plain text', () => {
    const buf = writeExcelWorkbook({
      protection: { password: 's3cret-pass' },
      sheets: [{ name: 'Data', rows: [['x']] }],
    });
    const parts = unzipSync(new Uint8Array(buf));
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml'] as Uint8Array);
    expect(sheet).toContain('algorithmName="SHA-512"');
    expect(sheet).toContain('spinCount="100000"');
    expect(sheet).not.toContain('s3cret-pass');
    expect(strFromU8(parts['xl/workbook.xml'] as Uint8Array)).not.toContain('s3cret-pass');
  });

  it('refuses invalid input instead of writing a broken workbook', () => {
    const bad: [string, ExcelWorkbookInput][] = [
      ['no sheet', { sheets: [] }],
      ['bad sheet name', { sheets: [{ name: 'A/B', rows: [] }] }],
      ['duplicate sheet', { sheets: [{ name: 'Data', rows: [] }, { name: 'data', rows: [] }] }],
      ['all hidden', { sheets: [{ name: 'Data', state: 'veryHidden', rows: [] }] }],
      ['overlapping merges', { sheets: [{ name: 'Data', merges: ['A1:B2', 'B2:C3'], rows: [['x']] }] }],
      ['non-finite number', { sheets: [{ name: 'Data', rows: [[Number.NaN]] }] }],
      ['script hyperlink', { sheets: [{ name: 'Data', rows: [[{ value: 'x', hyperlink: 'javascript:alert(1)' }]] }] }],
      ['empty list', { sheets: [{ name: 'Data', validations: [{ range: 'A1:A9', type: 'list', values: [] }], rows: [['x']] }] }],
    ];
    for (const [name, input] of bad) {
      expect(() => writeExcelWorkbook(input), name).toThrow(ExcelEngineError);
    }
  });

  it('writes inline strings for very large exports and reads them back', () => {
    const buf = writeExcelWorkbook({
      stringMode: 'inline',
      sheets: [{ name: 'Data', rows: (function* () { for (let i = 0; i < 1000; i++) yield [`site-${i}`, i]; })() }],
    });
    expect(Object.keys(unzipSync(new Uint8Array(buf)))).not.toContain('xl/sharedStrings.xml');
    const back = readExcelWorkbook(buf);
    expect(sheetValues(back.sheets[0] as NonNullable<(typeof back.sheets)[0]>)[999]).toEqual(['site-999', 999]);
  });
});

describe('excel engine cross-check: declarative face against the model face', () => {
  it('the model reads what the declarative writer writes, with the same values and features', async () => {
    const wb = new Xlsx.Workbook();
    await wb.xlsx.load(writeExcelWorkbook(templateBook()) as unknown as Xlsx.Buffer);
    expect(wb.worksheets.map((w) => [w.name, w.state])).toEqual([
      ['Data', 'visible'], ['Instructions', 'visible'], ['_lists', 'veryHidden'], ['_identity', 'veryHidden'],
    ]);
    const ws = wb.getWorksheet('Data') as Xlsx.Worksheet;
    expect(ws.getCell('A2').value).toBe('XX001');
    expect(ws.getCell('B2').value).toBe('Tripoli');
    expect(ws.getCell('C2').value).toEqual(new Date(Date.UTC(2026, 11, 16)));
    expect(ws.getCell('D2').value).toBe(1234.5);
    expect(ws.getCell('A3').value).toBe('=SUM(A1:A2)');
    expect(ws.model.merges).toEqual(['A5:E5']);
    expect(ws.autoFilter).toBe('A1:E1');
    expect(ws.getCell('B2').dataValidation?.type).toBe('list');
    expect(ws.getCell('B2').dataValidation?.formulae).toEqual(["'_lists'!$A$1:$A$3"]);
  });

  it('the reader reads what the model writes: values, dates, rich text, hidden identity, protection', async () => {
    const wb = new Xlsx.Workbook();
    const data = wb.addWorksheet('Data');
    data.getCell('A1').value = 'Site ID';
    data.getCell('A2').value = 'XX9';
    data.getCell('B2').value = new Date(Date.UTC(2026, 0, 2));
    data.getCell('B2').numFmt = 'yyyy-mm-dd';
    data.getCell('C2').value = { richText: [{ text: 'Hi ', font: { bold: true } }, { text: 'there' }] };
    data.getCell('D2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"a,b"'] };
    const tpl = wb.addWorksheet('_tpl');
    tpl.getCell('A1').value = 'template_id';
    tpl.getCell('B1').value = 'tpl-9';
    tpl.state = 'veryHidden';
    await data.protect('', { selectLockedCells: true, selectUnlockedCells: true });
    const back = readExcelWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(back.sheetNames).toEqual(['Data', '_tpl']);
    expect(back.identity).toEqual({ template_id: 'tpl-9' });
    const sheet = back.sheets[0] as NonNullable<(typeof back.sheets)[0]>;
    expect(sheet.protected).toBe(true);
    expect(sheetValues(sheet)).toEqual([['Site ID'], ['XX9', new Date(Date.UTC(2026, 0, 2)), 'Hi there']]);
    expect(sheet.rows.get(2)?.get('C')?.richText?.[0]?.font?.bold).toBe(true);
    expect(sheet.validations[0]?.type).toBe('list');
  });
});

describe('excel engine reader: values only, unknown refused', () => {
  it('refuses a formula cell and never evaluates it', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').getCell('A1').value = { formula: 'SUM(B1:B2)', result: 3 };
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    expect(() => readExcelWorkbook(buf)).toThrow(/formula/);
    try {
      readExcelWorkbook(buf);
    } catch (err) {
      expect((err as ExcelEngineError).code).toBe('formula_not_allowed');
    }
    // The legacy Master comparison mode reports the cached value, flagged, and writes nothing.
    const legacy = readExcelWorkbook(buf, { legacyMasterCompare: true });
    expect(legacy.sheets[0]?.rows.get(1)?.get('A')).toMatchObject({ value: 3, formula: true });
  });

  it('refuses macros, embedded objects, external links and unknown parts', () => {
    const good = writeExcelWorkbook({ sheets: [{ name: 'Data', rows: [['x']] }] });
    const withPart = (name: string, body = '<x/>'): Buffer => {
      const files = unzipSync(new Uint8Array(good));
      files[name] = strToU8(body);
      return Buffer.from(zipSync(files));
    };
    expect(() => readExcelWorkbook(withPart('xl/vbaProject.bin'))).toThrow(ExcelEngineError);
    expect(() => readExcelWorkbook(withPart('xl/embeddings/oleObject1.bin'))).toThrow(ExcelEngineError);
    expect(() => readExcelWorkbook(withPart('xl/externalLinks/externalLink1.xml'))).toThrow(ExcelEngineError);
    expect(() => readExcelWorkbook(withPart('xl/charts/chart1.xml'))).toThrow(/does not know/);
    expect(() => readExcelWorkbook(withPart('xl/worksheets/sheet1.xml',
      strFromU8(unzipSync(new Uint8Array(good))['xl/worksheets/sheet1.xml'] as Uint8Array)
        .replace('</worksheet>', '<drawing r:id="rId9"/></worksheet>')))).toThrow(/does not know/);
    expect(() => readExcelWorkbook(Buffer.from('not a workbook'))).toThrow(ExcelEngineError);
    expect(() => readExcelWorkbook(good, { fileName: 'book.xlsm' })).toThrow(ExcelEngineError);
  });

  it('refuses a document type declaration and a custom validation', () => {
    const good = writeExcelWorkbook({ sheets: [{ name: 'Data', rows: [['x']] }] });
    const files = unzipSync(new Uint8Array(good));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml'] as Uint8Array);
    files['xl/worksheets/sheet1.xml'] = strToU8(sheet.replace('<worksheet', '<!DOCTYPE worksheet [<!ENTITY x "y">]><worksheet'));
    expect(() => readExcelWorkbook(Buffer.from(zipSync(files)))).toThrow(/document type/);
    const files2 = unzipSync(new Uint8Array(good));
    files2['xl/worksheets/sheet1.xml'] = strToU8(sheet.replace('</worksheet>',
      '<dataValidations count="1"><dataValidation type="custom" sqref="A1"><formula1>ISNUMBER(A1)</formula1></dataValidation></dataValidations></worksheet>'));
    expect(() => readExcelWorkbook(Buffer.from(zipSync(files2)))).toThrow(/validation/);
  });

  it('reads only the wanted sheets when asked, and enforces the cell limit', () => {
    const buf = writeExcelWorkbook(templateBook());
    const back = readExcelWorkbook(buf, { sheets: ['Data'] });
    expect(back.sheetNames).toEqual(['Data', 'Instructions', '_lists', '_identity']);
    expect(back.sheets.map((s) => s.name)).toEqual(['Data']);
    expect(() => readExcelWorkbook(buf, { maxCells: 3 })).toThrow(/more cells/);
  });
});

describe('legacy Master reader on the engine: same shape as the seed reader', () => {
  it('reads sheet names, values, dates and formula flags, and builds the Master headers', async () => {
    const buf = writeExcelWorkbook({
      protection: { structure: false, sheets: false },
      sheets: [{
        name: 'Master',
        rows: [
          ['Site', null, null],
          [null, 'Identity', 'Identity'],
          [null, 'Site ID', 'Site Name'],
          [1, 'XX001', 'Alpha'],
          [2, 'XX002', new Date(Date.UTC(2026, 0, 2))],
        ],
      }, { name: 'Setting', rows: [['Project Staff']] }],
    });
    const { extractWorkbookInWorker } = await import('../src/imports/excel-worker');
    const extracted = await extractWorkbookInWorker(buf, undefined, { sheets: ['Master', 'Setting'], legacyMasterCompare: true });
    const wb = new OoxmlWorkbook(extracted.read);
    expect(wb.sheetNames).toEqual(['Master', 'Setting']);
    const master = wb.sheet('Master');
    expect(master?.rows.get(4)?.get('B')).toEqual({ v: 'XX001', f: false });
    expect(master?.rows.get(5)?.get('C')).toEqual({ v: '2026-01-02', f: false });
    expect(wb.sheet('Missing')).toBeNull();
    expect(masterHeaders(master as NonNullable<typeof master>)).toEqual([
      { col: 'A', header: 'Site' },
      { col: 'B', header: 'Identity / Site ID' },
      { col: 'C', header: 'Identity / Site Name' },
    ]);
  });
});

const GOLDEN_SHA256 = 'fa334e50168fe62bac98e2e2bc440a5613f27860b6a633b999ba17aea2dff6e6';
