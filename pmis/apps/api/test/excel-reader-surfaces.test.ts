import * as Xlsx from './workbook';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readExcelWorkbook, writeExcelWorkbook } from '../src/excel/excel-engine';
import { loadExcelWorkbook, writeExcelWorkbookBuffer } from '../src/excel/excel-gateway';
import { EXCEL_SECURITY_DEFAULTS } from '../src/imports/excel-security';
import { cellText } from '../src/imports/import-runner';
import { parseExtractedXlsxRows } from '../src/settings/client-setup-onboarding.parse';
import { extractWorkbookInWorker } from '../src/imports/excel-worker';
import { readStructureSheet, STRUCTURE_HEADERS } from '../src/templates/structure-sheet';

/**
 * EXCEL-ROOT-20261216-03 (Master decision 335): every reading surface parses through the one internal
 * values-only reader. The gateway door (import runner profiles, template/staff/structure imports),
 * the weekly-pack base reopen, the client-setup migration parse and the structure sheet reader are
 * proven here on workbooks built with the internal engine model (./workbook.ts); attacked files are refused whole, and an
 * uploaded formula cell is flagged for the importer's per-cell row error, never evaluated.
 */

async function issuedUpload(): Promise<Buffer> {
  const wb = new Xlsx.Workbook();
  const data = wb.addWorksheet('Data');
  data.addRow(['Site ID', 'المنطقة', 'Date', 'Amount', 'Note']);
  data.addRow(['XX001', 'سبها', new Date(Date.UTC(2026, 11, 16)), 42.5, 'ok']);
  data.getCell('C2').numFmt = 'yyyy-mm-dd';
  data.getCell('A2').value = { richText: [{ text: 'XX', font: { bold: true } }, { text: '001' }] };
  data.getCell('E2').value = { text: 'Open', hyperlink: 'https://example.com/site' };
  const tpl = wb.addWorksheet('_tpl');
  tpl.addRows([
    ['template_id', 'TPL-TEST'],
    ['version', '1'],
  ]);
  tpl.state = 'veryHidden';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function mutate(buf: Buffer, fn: (files: Record<string, Uint8Array>) => void): Buffer {
  const files = unzipSync(new Uint8Array(buf));
  fn(files);
  return Buffer.from(zipSync(files));
}

describe('reader migration: gateway door (import surfaces)', () => {
  it('reads an issued upload with values, dates, rich text, hyperlink and identity sheet', async () => {
    const wb = await loadExcelWorkbook('import-runner', await issuedUpload());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Data', '_tpl']);
    const data = wb.getWorksheet('Data');
    expect(data?.rowCount).toBe(2);
    expect(data?.actualRowCount).toBe(2);
    expect(data?.columnCount).toBe(5);
    expect(data?.getCell('B2').value).toBe('سبها');
    expect(data?.getRow(2).getCell(4).value).toBe(42.5);
    expect(data?.getCell(2, 3).value).toEqual(new Date(Date.UTC(2026, 11, 16)));
    expect(data?.getCell('A2').text).toBe('XX001');
    expect(data?.getCell('A2').value).toMatchObject({ richText: [{ text: 'XX' }, { text: '001' }] });
    expect(data?.getCell('E2').value).toEqual({ text: 'Open', hyperlink: 'https://example.com/site' });
    expect(cellText(data!.getCell('C2'), true)).toBe('2026-12-16');
    const kv = new Map<string, string>();
    wb.getWorksheet('_tpl')?.eachRow((row) => kv.set(row.getCell(1).text, row.getCell(2).text));
    expect(kv.get('template_id')).toBe('TPL-TEST');
    expect(wb.getWorksheet('_tpl')?.state).toBe('veryHidden');
    expect(wb.getWorksheet('Missing')).toBeUndefined();
  });

  it('flags an uploaded formula cell for the per-cell row error and never evaluates it', async () => {
    const wb = new Xlsx.Workbook();
    const data = wb.addWorksheet('Data');
    data.addRow(['Site ID', 'Amount']);
    data.addRow(['XX001', { formula: '1+1', result: 2 }]);
    data.addRow(['XX002', { error: '#N/A' } as Xlsx.CellValue]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const back = await loadExcelWorkbook('templates-import', buffer);
    const cell = back.getWorksheet('Data')?.getCell('B2');
    expect(cell?.value).toMatchObject({ formula: expect.any(String), result: 2 });
    expect(cellText(cell!, true)).toBe('');
    expect(back.getWorksheet('Data')?.getCell('B3').value).toEqual({ error: '#N/A' });
    // The strict engine door still refuses the same file whole.
    expect(() => readExcelWorkbook(buffer)).toThrow(/formula/);
  });

  it('refuses attacked uploads whole: macro part, unknown part, external link', async () => {
    const clean = await issuedUpload();
    const macro = mutate(clean, (files) => {
      files['xl/vbaProject.bin'] = strToU8('MZ');
    });
    await expect(loadExcelWorkbook('import-runner', macro)).rejects.toThrow();
    const unknown = mutate(clean, (files) => {
      files['xl/embeddings/oleObject1.bin'] = strToU8('x');
    });
    await expect(loadExcelWorkbook('staff-registry', unknown)).rejects.toThrow();
    const external = mutate(clean, (files) => {
      const rels = strFromU8(files['xl/_rels/workbook.xml.rels'] as Uint8Array);
      files['xl/_rels/workbook.xml.rels'] = strToU8(
        rels.replace('</Relationships>', '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink" Target="https://example.com/x.xlsx" TargetMode="External"/></Relationships>'),
      );
    });
    await expect(loadExcelWorkbook('templates-import', external)).rejects.toThrow();
  });

  it('enforces the Excel security settings bounds on the parsed model', async () => {
    const buffer = await issuedUpload();
    const settings = { ...EXCEL_SECURITY_DEFAULTS, max_rows_per_sheet: 1 };
    await expect(loadExcelWorkbook('import-runner', buffer, { settings })).rejects.toThrow(/beyond the (row\/column )?limit/);
    const cellSettings = { ...EXCEL_SECURITY_DEFAULTS, max_cell_chars: 2 };
    await expect(loadExcelWorkbook('import-runner', buffer, { settings: cellSettings })).rejects.toThrow(/longer than|more than/);
  });
});

describe('reader migration: weekly-pack base reopen', () => {
  it('reopens a generated base, adds sheets and rewrites it through the internal engine', async () => {
    const base = writeExcelWorkbook({
      creator: 'Telecom ALM',
      protection: { structure: false, sheets: false },
      sheets: [
        {
          name: 'Project Overview',
          protection: false,
          columns: [{ width: 24 }, { width: 16 }],
          rows: [
            ['section', 'value'],
            ['progress %', 55],
            ['المنطقة', 'سبها'],
          ],
        },
      ],
    });
    const wb = await loadExcelWorkbook('weekly-pack', base, { uploaded: false });
    const risks = wb.addWorksheet('Risks');
    risks.addRow(['code', 'statement']).font = { bold: true };
    risks.addRow(['R1', 'delay']);
    risks.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    const out = await writeExcelWorkbookBuffer('weekly-pack', wb);
    const back = readExcelWorkbook(out);
    expect(back.sheetNames).toEqual(['Project Overview', 'Risks']);
    expect(back.sheets[0]?.rows.get(3)?.get('B')?.value).toBe('سبها');
    expect(back.sheets[1]?.rows.get(2)?.get('A')?.value).toBe('R1');
    expect(back.sheets[1]?.print?.orientation).toBe('landscape');
  });

  it('refuses a formula in a generated workbook at load instead of flagging it', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').addRow([{ formula: '1+1', result: 2 }]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(loadExcelWorkbook('weekly-pack', buffer, { uploaded: false })).rejects.toThrow(/formula/);
  });
});

describe('reader migration: client-setup parse and structure sheet', () => {
  it('parses a clean xlsx strictly and refuses a formula file whole', async () => {
    const clean = writeExcelWorkbook({
      protection: { structure: false, sheets: false },
      sheets: [
        {
          name: 'Sites',
          protection: false,
          rows: [
            ['code', 'name', 'opened'],
            ['XX001', 'سبها', new Date(Date.UTC(2026, 0, 5))],
          ],
        },
      ],
    });
    const extracted = await extractWorkbookInWorker(clean, undefined, { fileName: 'sites.xlsx', reportFormulas: false, maxRow: 102 });
    const parsed = parseExtractedXlsxRows(extracted.read, 100);
    expect(parsed.headers).toEqual(['code', 'name', 'opened']);
    expect(parsed.rows).toEqual([{ row_no: 2, values: { code: 'XX001', name: 'سبها', opened: '2026-01-05' } }]);

    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Sites');
    ws.addRow(['code', 'amount']);
    ws.addRow(['XX001', { formula: '1+1', result: 2 }]);
    const attacked = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(extractWorkbookInWorker(attacked, undefined, { fileName: 'sites.xlsx', reportFormulas: false }))
      .rejects.toThrow(/formula/);
  });

  it('reads the Structure sheet through the reader, formula cells blank', async () => {
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Structure');
    ws.addRow([...STRUCTURE_HEADERS]);
    const row: unknown[] = ['site_code', 'Site code', 'رمز الموقع', 'text', '', 'Yes', 1, '', 'Yes', 'No', 'Yes', 'Yes', 'Yes', '', 'code; id'];
    ws.addRow(row as Xlsx.CellValue[]);
    ws.getCell('B2').value = { formula: '"x"', result: 'x' };
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const back = await loadExcelWorkbook('import-runner', buffer);
    const sheet = back.getWorksheet('Structure');
    expect(sheet).toBeDefined();
    const rows = readStructureSheet(sheet!);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: 'site_code', required: true, sort_order: 1, import_aliases: ['code', 'id'] });
    expect(rows[0]?.label_en).toBeUndefined();
  });
});
