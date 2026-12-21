import * as Xlsx from './workbook';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readExcelWorkbook, sheetValues } from '../src/excel/excel-engine';
import { verifyTemplateIdentity } from '../src/imports/excel-identity';
import { openWorkbook } from '../src/imports/import-runner';
import { guardXlsx } from '../src/imports/xlsx-guard';
import { sitePackageXlsx } from '../src/pmo-exports/pmo-export-package';
import { StaffRegistryService } from '../src/staff-registry/staff-registry.service';
import { TemplatesService, type TemplateRow, type TplColumn } from '../src/templates/templates.service';

/**
 * The full template cycle on the internal engine (Master 8740-8749, item 10): generate, download,
 * fill as a spreadsheet program would (the test helper in ./workbook.ts, on the internal engine, does the filling), upload through the one
 * runner opening, and read back with identity, lists, locking and Arabic intact. The PMO site
 * package surface and the guard's inert-declaration handling are proven here too.
 */
process.env.SHAM_CONTEXT_KEY = process.env.SHAM_CONTEXT_KEY ?? 'test-only-context-key-for-excel-cycle-0123456789';

const COLS: TplColumn[] = [
  { code: 'site_code', header: 'Site ID', type: 'text', kind: 'site', required: true },
  { code: 'region', header: 'المنطقة', type: 'list', kind: 'field', required: true, options: ['طرابلس', 'بنغازي', 'سبها'] },
  { code: 'planned', header: 'Planned date', type: 'date', kind: 'field' },
];

describe('excel cycle: generate, fill, upload, identity', () => {
  it('issues a locked signed template and reads the filled file back', async () => {
    const svc = new TemplatesService({} as never, {} as never, {} as never);
    const row = {
      template_id: 'TPL-TEST', name: 'Test', kind: 'register', register_key: 'test', stream_code: null,
      module_key: 'test', current_version: 3, field_set_version: 1,
      header_checksum: 'abc', field_set_hash: 'def',
    } as TemplateRow;
    const buf = await svc.build(row, COLS,
      [{ site_code: 'XX001', region: 'طرابلس', planned: '2026-12-16' }],
      { prefill: true, employeeId: '9001', issuedAt: new Date(Date.UTC(2026, 11, 16)) });

    const issued = readExcelWorkbook(buf);
    expect(issued.sheetNames).toContain('Data');
    expect(issued.sheetNames).toContain('_tpl');
    const data = issued.sheets.find((s) => s.name === 'Data')!;
    expect(data.protected).toBe(true);
    expect(sheetValues(data)[0]).toContain('المنطقة');

    const wb = new Xlsx.Workbook();
    await wb.xlsx.load(buf as unknown as Xlsx.Buffer);
    const ws = wb.getWorksheet('Data')!;
    ws.getCell('A3').value = 'XX002';
    ws.getCell('B3').value = 'بنغازي';
    ws.getCell('C3').value = new Date(Date.UTC(2027, 0, 5));
    const filled = Buffer.from(await wb.xlsx.writeBuffer());

    const opened = await openWorkbook({ originalname: 'TPL-TEST.xlsx', buffer: filled },
      async (code, detail) => { throw new Error(`${code}: ${detail}`); },
      { guardFallback: 'not accepted', gate: { userId: 'test-user', source: 'excel-cycle-test', skipRateLimit: true } });
    const back = opened.getWorksheet('Data')!;
    expect(back.getCell('A3').value).toBe('XX002');
    expect(back.getCell('B3').value).toBe('بنغازي');

    const tpl = opened.getWorksheet('_tpl')!;
    const kv = new Map<string, string>();
    tpl.eachRow((r) => {
      const k = r.getCell(1).value;
      if (typeof k === 'string') kv.set(k, String(r.getCell(2).value ?? ''));
    });
    expect(verifyTemplateIdentity(kv, opened.worksheets.map((w) => w.name)).status).toBe('valid');
  });

  it('staff template is signed, locked and carries its lists', async () => {
    const svc = new StaffRegistryService({} as never, {} as never, {} as never, {} as never, {} as never);
    (svc as unknown as { requireAdmin: () => Promise<void> }).requireAdmin = async () => undefined;
    const { buffer } = await svc.importTemplate();
    const back = readExcelWorkbook(buffer);
    expect(back.sheetNames).toEqual(['Data', 'Instructions', '_tpl']);
    expect(back.sheets[0]?.protected).toBe(true);
    expect(back.sheets[2]?.state).toBe('veryHidden');
    const kv = new Map<string, string>();
    for (const cells of back.sheets[2]!.rows.values()) {
      const k = cells.get('A')?.value;
      if (typeof k === 'string') kv.set(k, String(cells.get('B')?.value ?? ''));
    }
    expect(verifyTemplateIdentity(kv, back.sheetNames).status).toBe('valid');
  });

  it('PMO site package writes on the engine with Arabic and safe text', async () => {
    const pmo = await sitePackageXlsx({
      site_id: 's1', site_code: 'XX001', region: 'طرابلس', as_of: '2026-12-16',
      generated_at: '2026-12-16', generated_by: 'أحمد',
      sections: [{
        key: 'procurement', label_en: 'Procurement (PR / PO / WO)', label_ar: 'المشتريات',
        columns: [{ code: 'code', label_en: 'Code', label_ar: 'الرمز' }],
        rows: [{ code: '=SUM(A1:A2)' }], total: 1, capped: false,
      }],
    });
    const back = readExcelWorkbook(pmo);
    expect(back.sheetNames).toEqual(['Cover', 'Procurement (PR - PO - WO)']);
    expect(sheetValues(back.sheets[1]!)[1]?.[0]).toBe("'=SUM(A1:A2)");
    expect(back.sheets.every((s) => !s.protected)).toBe(true);
  });

  it('guard accepts inert vml/theme declarations and still refuses a real vml part', async () => {
    const wb = new Xlsx.Workbook();
    wb.addWorksheet('Data').getCell('A1').value = 'x';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    expect(guardXlsx('x.xlsx', buf).ok).toBe(true);
    const evil = Buffer.from(zipSync({
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/></Types>'),
      'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>'),
      'xl/drawings/vmlDrawing1.vml': strToU8('<xml/>'),
    }));
    expect(guardXlsx('x.xlsx', evil).ok).toBe(false);
  });
});
