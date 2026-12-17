import * as Xlsx from './workbook';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  ExcelEngineError,
  readExcelWorkbook,
  sheetValues,
  writeExcelWorkbook,
  type ExcelErrorCode,
} from '../src/excel/excel-engine';

/**
 * Item 3 (Ahmed 2026-12-16, Master 8740-8749, decision 333): the values-only reader.
 * Filled templates of every template kind — register, master, staff, daily plan and structure — are
 * built here with the internal engine's model (./workbook.ts) in the shape the surfaces issue them;
 * they must read back with the same identity and values. Anything crafted — formulas, macros, external links, unknown parts or
 * elements, entities, duplicates, bogus types — is refused, never evaluated and never silently dropped.
 */

type Files = Record<string, Uint8Array>;

function mutate(buf: Buffer, fn: (files: Files) => void): Buffer {
  const files = unzipSync(new Uint8Array(buf));
  fn(files);
  return Buffer.from(zipSync(files));
}

function replacePart(buf: Buffer, part: string, fn: (xml: string) => string): Buffer {
  return mutate(buf, (files) => {
    files[part] = strToU8(fn(strFromU8(files[part] as Uint8Array)));
  });
}

function withPart(buf: Buffer, part: string, body = '<x/>'): Buffer {
  return mutate(buf, (files) => {
    files[part] = strToU8(body);
  });
}

function expectRefused(buf: Buffer, code?: ExcelErrorCode, options?: Parameters<typeof readExcelWorkbook>[1]): void {
  try {
    readExcelWorkbook(buf, options);
  } catch (err) {
    expect(err).toBeInstanceOf(ExcelEngineError);
    if (code) expect((err as ExcelEngineError).code).toBe(code);
    return;
  }
  throw new Error('the workbook was read but must be refused');
}

/** A filled template of one kind, built with the internal engine model in the shape the surfaces issue it. */
async function filledTemplate(kind: string): Promise<Buffer> {
  const wb = new Xlsx.Workbook();
  wb.creator = 'Scope Center';
  const data = wb.addWorksheet(kind, {
    views: [{ rightToLeft: true, state: 'frozen', xSplit: 1, ySplit: 2 }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  data.columns = [{ width: 18 }, { width: 24 }, { width: 14 }, { width: 14 }, { width: 30 }];
  data.mergeCells('A1:E1');
  data.getCell('A1').value = `${kind} template`;
  data.addRow(['Site ID', 'المنطقة', 'Date', 'Amount', 'Note']);
  data.addRow(['XX001', 'طرابلس', new Date(Date.UTC(2026, 11, 16)), 1234.5, '=SUM(A1:A2)']);
  data.addRow(['XX002', 'بنغازي', new Date(Date.UTC(2026, 11, 17)), -7, true]);
  data.getCell('C3').numFmt = 'yyyy-mm-dd';
  data.getCell('C4').numFmt = 'yyyy-mm-dd';
  data.getCell('D3').numFmt = '#,##0.00';
  data.getCell('A3').value = { richText: [{ text: 'XX', font: { bold: true } }, { text: '001' }] };
  data.getCell('E4').value = { text: 'Open', hyperlink: 'https://example.com/site?a=1&b=2' };
  data.autoFilter = 'A2:E2';
  for (const ref of ['A3', 'B3', 'C3', 'D3', 'E3', 'A4', 'B4']) {
    data.getCell(ref).protection = { locked: false };
  }
  const lists = wb.addWorksheet('lists');
  for (let i = 0; i < 300; i++) lists.getCell(`A${i + 1}`).value = i === 0 ? 'طرابلس' : i === 1 ? 'بنغازي' : `منطقة ${i}`;
  lists.state = 'veryHidden';
  data.getCell('B3').dataValidation = { type: 'list', allowBlank: true, formulae: ['lists!$A$1:$A$300'] };
  data.getCell('B4').dataValidation = { type: 'list', allowBlank: true, formulae: ['lists!$A$1:$A$300'] };
  const tpl = wb.addWorksheet('_tpl');
  tpl.addRows([
    ['template_id', `tpl-${kind}`],
    ['version', '3'],
    ['header_checksum', 'a1b2c3'],
    [`part:${kind}`, 'd4e5f6'],
  ]);
  tpl.state = 'veryHidden';
  await data.protect('', { selectLockedCells: true, selectUnlockedCells: true });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('values-only reader: filled templates of every kind', () => {
  it.each(['Register', 'Master', 'Staff', 'DailyPlan', 'Structure'])(
    'reads a filled %s template with its identity, lists, protection and values intact',
    async (kind) => {
      const back = readExcelWorkbook(await filledTemplate(kind));
      expect(back.sheetNames).toEqual([kind, 'lists', '_tpl']);
      expect(back.identity).toEqual({
        template_id: `tpl-${kind}`, version: '3', header_checksum: 'a1b2c3', [`part:${kind}`]: 'd4e5f6',
      });
      const sheet = back.sheets[0] as NonNullable<(typeof back.sheets)[0]>;
      expect(sheet.rightToLeft).toBe(true);
      expect(sheet.freeze).toEqual({ x: 1, y: 2 });
      expect(sheet.protected).toBe(true);
      expect(sheet.autoFilter).toBe('A2:E2');
      expect(sheet.merges).toEqual(['A1:E1']);
      expect(sheet.validations.length).toBeGreaterThan(0);
      for (const validation of sheet.validations) {
        expect(validation.type).toBe('list');
        expect(validation.formula1).toBe('lists!$A$1:$A$300');
        expect(validation.range).toContain('B3');
      }
      expect(sheetValues(sheet)[2]).toEqual(['XX001', 'طرابلس', new Date(Date.UTC(2026, 11, 16)), 1234.5, '=SUM(A1:A2)']);
      expect(sheet.rows.get(3)?.get('A')?.richText?.[0]?.font?.bold).toBe(true);
      expect(sheet.rows.get(3)?.get('A')?.locked).toBe(false);
      expect(sheet.rows.get(4)?.get('E')?.hyperlink).toBe('https://example.com/site?a=1&b=2');
      expect(back.sheets.find((s) => s.name === 'lists')?.state).toBe('veryHidden');
      expect(back.sheets.find((s) => s.name === '_tpl')?.state).toBe('veryHidden');
      const lists = back.sheets.find((s) => s.name === 'lists') as NonNullable<(typeof back.sheets)[0]>;
      expect(sheetValues(lists)[299]).toEqual(['منطقة 299']);
    },
  );

  it('reads a template saved again by a spreadsheet program: inert parts and compatibility extensions', async () => {
    const filled = await filledTemplate('Register');
    const saved = mutate(filled, (files) => {
      files['xl/calcChain.xml'] = strToU8('<?xml version="1.0"?><calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>');
      const sheet = strFromU8(files['xl/worksheets/sheet1.xml'] as Uint8Array);
      files['xl/worksheets/sheet1.xml'] = strToU8(sheet.replace('</worksheet>',
        '<extLst><ext uri="{CCE6A557-97BC-4b89-A0F5-F5A5A3F3F3F3}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
        + '<x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">'
        + '<x14:dataValidation type="list"><x14:formula1><xm:f>lists!$A$1:$A$300</xm:f></x14:formula1><xm:sqref>B3:B4</xm:sqref></x14:dataValidation>'
        + '</x14:dataValidations></ext></extLst></worksheet>'));
      const workbook = strFromU8(files['xl/workbook.xml'] as Uint8Array);
      files['xl/workbook.xml'] = strToU8(workbook.replace('</workbook>',
        '<extLst><ext uri="{140A9B3A-6C8F-4F9A-9E0F-7A2B2C2D2E2F}" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main">'
        + '<x15:workbookPr chartTrackingRefBase="1"/></ext></extLst></workbook>'));
    });
    const back = readExcelWorkbook(saved);
    expect(back.identity.template_id).toBe('tpl-Register');
    expect(sheetValues(back.sheets[0] as NonNullable<(typeof back.sheets)[0]>)[2]?.[1]).toBe('طرابلس');
  });

  it('reads prefixed SpreadsheetML from other programs after normalisation', () => {
    const good = writeExcelWorkbook({ sheets: [{ name: 'Data', rows: [['قيمة', 42]] }] });
    const prefix = (xml: string): string => xml
      .replace('xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
        'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"')
      .replace(/<(\/?)([A-Za-z])/g, '<$1x:$2');
    const prefixed = mutate(good, (files) => {
      files['xl/workbook.xml'] = strToU8(prefix(strFromU8(files['xl/workbook.xml'] as Uint8Array)));
      files['xl/worksheets/sheet1.xml'] = strToU8(prefix(strFromU8(files['xl/worksheets/sheet1.xml'] as Uint8Array)));
      files['xl/sharedStrings.xml'] = strToU8(prefix(strFromU8(files['xl/sharedStrings.xml'] as Uint8Array)));
      files['xl/styles.xml'] = strToU8(prefix(strFromU8(files['xl/styles.xml'] as Uint8Array)));
    });
    const back = readExcelWorkbook(prefixed);
    expect(sheetValues(back.sheets[0] as NonNullable<(typeof back.sheets)[0]>)).toEqual([['قيمة', 42]]);
  });

  it('keeps the legacy Master exception explicit: cached formula values only in that mode', () => {
    const good = writeExcelWorkbook({ sheets: [{ name: 'Master', rows: [[1]] }] });
    const withFormula = replacePart(good, 'xl/worksheets/sheet1.xml',
      (xml) => xml.replace(/<c r="A1"[^>]*>[\s\S]*?<\/c>/, '<c r="A1"><f>SUM(B1:B2)</f><v>3</v></c>'));
    expectRefused(withFormula, 'formula_not_allowed');
    const legacy = readExcelWorkbook(withFormula, { legacyMasterCompare: true });
    expect(legacy.sheets[0]?.rows.get(1)?.get('A')).toMatchObject({ value: 3, formula: true });
  });
});

describe('values-only reader: crafted workbooks are refused', () => {
  const good = writeExcelWorkbook({
    identity: { template_id: 'tpl-1' },
    sheets: [{ name: 'Data', rows: [['x', 1, true], ['y', 2, false]] }],
  });
  const sheet = 'xl/worksheets/sheet1.xml';

  it('refuses formulas in every shape and never evaluates them', () => {
    const shapes: [string, string][] = [
      ['plain', '<c r="B1"><f>SUM(A1:A2)</f><v>3</v></c>'],
      ['shared', '<c r="B1"><f t="shared" ref="B1:B2" si="0">A1*2</f><v>2</v></c>'],
      ['array', '<c r="B1"><f t="array" ref="B1:B2">SUM(A1:A2)</f><v>3</v></c>'],
      ['dde', '<c r="B1" t="str"><f>cmd|\'/C calc\'!A0</f><v>x</v></c>'],
      ['external', '<c r="B1"><f>[1]Sheet!$A$1</f><v>3</v></c>'],
    ];
    for (const [name, cell] of shapes) {
      const buf = replacePart(good, sheet, (xml) => xml.replace(/<c r="B1"[^>]*>[\s\S]*?<\/c>/, cell));
      expect(() => expectRefused(buf, 'formula_not_allowed'), name).not.toThrow();
    }
    expectRefused(good, undefined, { fileName: 'book.xlsm' });
    expectRefused(good, undefined, { fileName: 'book.xls' });
  });

  it('refuses macros, embedded objects, external links and unknown parts', () => {
    const parts = [
      'xl/vbaProject.bin', 'xl/vbaProjectSignature.bin', 'xl/macrosheets/sheet1.xml',
      'xl/dialogsheets/sheet1.xml', 'xl/activeX/activeX1.xml', 'xl/embeddings/oleObject1.bin',
      'xl/externalLinks/externalLink1.xml', 'xl/ctrlProps/ctrlProp1.xml', 'xl/connections.xml',
      'xl/charts/chart1.xml', 'xl/drawings/drawing1.xml', 'xl/tables/table1.xml',
      'xl/pivotCache/pivotCacheDefinition1.xml', 'customXml/item1.xml', 'xl/metadata.xml',
      'xl/comments1.xml', 'xl/media/image1.png', '../evil.xml', '/xl/evil.xml', 'xl\\evil.xml',
    ];
    for (const part of parts) expectRefused(withPart(good, part));
    const macroType = replacePart(good, '[Content_Types].xml',
      (xml) => xml.replace('spreadsheetml.sheet.main+xml', 'spreadsheetml.sheet.macroEnabled.main+xml'));
    expectRefused(macroType, 'macros_not_allowed');
    const unknownType = replacePart(good, '[Content_Types].xml',
      (xml) => xml.replace('</Types>', '<Override PartName="/xl/evil.xml" ContentType="application/x-evil"/></Types>'));
    expectRefused(unknownType);
  });

  it('refuses unknown elements, entities and extension content', () => {
    expectRefused(replacePart(good, sheet, (xml) => xml.replace('</worksheet>', '<oleObjects><oleObject/></oleObjects></worksheet>')), 'unknown_element');
    expectRefused(replacePart(good, sheet, (xml) => xml.replace('</worksheet>', '<x:row r="9"/></worksheet>')), 'unknown_element');
    expectRefused(replacePart(good, sheet, (xml) => xml.replace('</worksheet>',
      '<extLst><ext uri="{00000000-0000-0000-0000-000000000000}"><x14:sparklineGroups/></ext></extLst></worksheet>')), 'unknown_element');
    expectRefused(replacePart(good, 'xl/workbook.xml',
      (xml) => xml.replace('</workbook>', '<externalReferences><externalReference r:id="rId99"/></externalReferences></workbook>')), 'unknown_element');
    expectRefused(replacePart(good, 'xl/styles.xml',
      (xml) => xml.replace('</styleSheet>', '<evil/></styleSheet>')), 'unknown_element');
    expectRefused(replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('</sst>', '<evil/></sst>')), 'unknown_element');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('<worksheet', '<!DOCTYPE worksheet [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet')));
    expectRefused(replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('<sst', '<!DOCTYPE sst [<!ENTITY a "xxxxxxxxxx"><!ENTITY b "&a;&a;&a;&a;">]><sst')));
    expectRefused(replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('<t>x</t>', '<t>&xxe;</t>')), 'unknown_element');
    expectRefused(replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('<t>x</t>', '<t>a & b</t>')), 'invalid_xml');
    expectRefused(replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('<t>x</t>', '<t>a&#1;b</t>')), 'invalid_xml');
  });

  it('refuses external and function formulas in names, validations and conditional formats', () => {
    expectRefused(replacePart(good, 'xl/workbook.xml',
      (xml) => xml.replace('</workbook>', '<definedNames><definedName name="Evil">[1]Sheet!$A$1</definedName></definedNames></workbook>')), 'external_link');
    expectRefused(replacePart(good, 'xl/workbook.xml',
      (xml) => xml.replace('</workbook>', '<definedNames><definedName name="Evil">INDIRECT("A1")</definedName></definedNames></workbook>')), 'external_link');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<dataValidations count="1"><dataValidation type="list" sqref="A1"><formula1>INDIRECT("A1")</formula1></dataValidation></dataValidations></worksheet>')), 'external_link');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<dataValidations count="1"><dataValidation type="custom" sqref="A1"><formula1>ISNUMBER(A1)</formula1></dataValidation></dataValidations></worksheet>')), 'unknown_element');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>INDIRECT("A1")&gt;0</formula></cfRule></conditionalFormatting></worksheet>')));
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<extLst><ext uri="{CCE6A557-97BC-4b89-A0F5-F5A5A3F3F3F3}"><x14:dataValidations count="1"><x14:dataValidation type="list"><x14:formula1><xm:f>[1]Sheet!$A$1</xm:f></x14:formula1><xm:sqref>A1</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst></worksheet>')), 'external_link');
  });

  it('refuses disallowed hyperlinks', () => {
    const withLink = (target: string): Buffer => mutate(good, (files) => {
      files['xl/worksheets/_rels/sheet1.xml.rels'] = strToU8(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${target}" TargetMode="External"/></Relationships>`);
      const xml = strFromU8(files[sheet] as Uint8Array);
      files[sheet] = strToU8(xml.replace('</worksheet>', '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks></worksheet>'));
    });
    expectRefused(withLink('javascript:alert(1)'));
    expectRefused(withLink('file:///etc/passwd'));
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<hyperlinks><hyperlink ref="A1" location="javascript:alert(1)"/></hyperlinks></worksheet>')), 'external_link');
  });

  it('refuses duplicates and bogus values instead of guessing', () => {
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</sheetData>', '<row r="1"><c r="A1" t="inlineStr"><is><t>z</t></is></c></row></sheetData>')), 'invalid_xml');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</row>', '<c r="A1" t="inlineStr"><is><t>z</t></is></c></row>')), 'invalid_xml');
    expectRefused(replacePart(good, 'xl/workbook.xml',
      (xml) => xml.replace('<sheet ', '<sheet state="bogus" ')), 'unknown_element');
    const cellCases: [string, string][] = [
      ['bogus type', '<c r="B1" t="q"><v>1</v></c>'],
      ['bogus boolean', '<c r="B1" t="b"><v>yes</v></c>'],
      ['bogus error', '<c r="B1" t="e"><v>#EVIL!</v></c>'],
      ['bogus date', '<c r="B1" t="d"><v>not-a-date</v></c>'],
      ['hex number', '<c r="B1"><v>0x10</v></c>'],
      ['shared index float', '<c r="B1" t="s"><v>0.5</v></c>'],
      ['shared index missing', '<c r="B1" t="s"><v>99</v></c>'],
      ['style missing', '<c r="B1" s="99"><v>1</v></c>'],
      ['two values', '<c r="B1"><v>1</v><v>2</v></c>'],
      ['inline undeclared', '<c r="B1"><is><t>x</t></is></c>'],
      ['formula-result string', '<c r="B1" t="str"><v>x</v></c>'],
    ];
    for (const [name, cell] of cellCases) {
      const buf = replacePart(good, sheet, (xml) => xml.replace(/<c r="B1"[^>]*>[\s\S]*?<\/c>/, cell));
      expect(() => expectRefused(buf), name).not.toThrow();
    }
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<mergeCells count="2"><mergeCell ref="A1:B2"/><mergeCell ref="B2:C3"/></mergeCells></worksheet>')), 'invalid_xml');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<mergeCells count="1"><mergeCell ref="nowhere"/></mergeCells></worksheet>')), 'invalid_xml');
    expectRefused(replacePart(good, sheet,
      (xml) => xml.replace('</worksheet>', '<autoFilter ref="XFE1:XFE9"/></worksheet>')));
  });

  it('refuses oversized and corrupt packages', () => {
    expectRefused(Buffer.from('not a workbook at all'));
    expectRefused(good.subarray(0, Math.floor(good.length / 2)));
    expectRefused(good, 'size_or_rows_exceeded', { maxCells: 2 });
    expectRefused(good, 'size_or_rows_exceeded', { guardLimits: { max_sheets: 1 } });
    const manyParts = mutate(good, (files) => {
      for (let i = 0; i < 501; i++) files[`xl/worksheets/sheet${100 + i}.xml`] = strToU8('<worksheet/>');
    });
    expectRefused(manyParts);
    const bomb = replacePart(good, 'xl/sharedStrings.xml',
      () => `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><t>${'a'.repeat(3 * 1024 * 1024)}</t></si></sst>`);
    expectRefused(bomb, 'size_or_rows_exceeded');
    const longCell = replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace('<t>x</t>', `<t>${'a'.repeat(20000)}</t>`).replace('<t>y</t>', `<t>${'b'.repeat(20000)}</t>`));
    // Each shared string alone is inside the cell limit; a rich-text cell joining runs past it is refused.
    expect(readExcelWorkbook(longCell).sheets[0]?.rows.get(1)?.get('A')?.value).toHaveLength(20000);
    const richLong = replacePart(good, 'xl/sharedStrings.xml',
      (xml) => xml.replace(/<si><t>x<\/t><\/si>/, `<si><r><t>${'a'.repeat(20000)}</t></r><r><t>${'b'.repeat(20000)}</t></r></si>`));
    expectRefused(richLong, 'size_or_rows_exceeded');
  });
});
