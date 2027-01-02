import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ExcelGatewayError,
  auditExcelSurface,
  authorizeExcelSurface,
  createExcelWorkbook,
  loadExcelWorkbook,
  readStoredExcelSurfaceWorkbook,
  storeExcelSurfaceWorkbook,
  storeExcelSurfaceWorkbookStream,
  writeExcelWorkbookBuffer,
} from '../src/excel/excel-gateway';
import { EXCEL_SURFACES, excelSurface } from '../src/excel/excel-surfaces';
import { EXCEL_SECURITY_DEFAULTS } from '../src/imports/excel-security';
import { streamExcelWorkbookWriter } from '../src/excel/excel-gateway';

/**
 * Item 9 (Ahmed 2026-12-16, Master 8740-8749): every template, import, export and report surface
 * passes through the Excel gateway alone, with its settings, permission, storage and audit relations
 * declared once in the surface registry, and the gateway is backed by the one internal engine. This
 * test is the guard against a parallel path: it scans the whole source tree and the test tree and
 * fails if any file imports the previous spreadsheet library or resolves it by name; in the source
 * tree it also fails on constructing a workbook outside the gateway and the engine. The tests speak
 * to the internal engine through ./workbook.ts, whose load/writeBuffer face is the model itself.
 */

const SRC = join(__dirname, '..', 'src');
const TEST = __dirname;
// The previous library's name, built dynamically so this guard does not itself carry it.
const OLD_LIB = 'excel' + 'js';
const OLD_NS = 'Excel' + 'JS';
const GATEWAY = join('excel', 'excel-gateway.ts');
const ENGINE = join('excel', 'excel-engine.ts');

function sourceFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...sourceFiles(join(dir, entry.name), rel));
    else if (entry.name.endsWith('.ts')) out.push(rel);
  }
  return out;
}

describe('excel surface registry (item 9)', () => {
  it('names the 18 source surfaces once, each with its four relations', () => {
    expect(EXCEL_SURFACES).toHaveLength(18);
    expect(new Set(EXCEL_SURFACES.map((s) => s.id)).size).toBe(18);
    expect(new Set(EXCEL_SURFACES.map((s) => s.file)).size).toBe(16); // the 3 asset-register surfaces share assets.service.ts
    for (const surface of EXCEL_SURFACES) {
      expect(surface.settings.excelSecurity, surface.id).toBe(true);
      expect(surface.permission.module, surface.id).toBeTruthy();
      expect(surface.permission.action, surface.id).toBeTruthy();
      expect(surface.audit.action, surface.id).toBeTruthy();
      if (surface.storage.prefix) expect(['exports', 'imports', 'forms', 'docs']).toContain(surface.storage.prefix);
      // The one surface that lands with the restack onto main is allowed to be absent on this
      // carrier; every other registry file must exist, so a renamed surface cannot silently drop.
      if (surface.id !== 'pmo-export-package') {
        expect(existsSync(join(__dirname, '..', surface.file)), surface.file).toBe(true);
      }
    }
    const kinds = new Set(EXCEL_SURFACES.map((s) => s.kind));
    expect(kinds).toEqual(new Set(['template', 'import', 'export', 'report']));
  });

  it('refuses an unregistered surface instead of allowing a parallel path', async () => {
    expect(() => excelSurface('nope')).toThrow(/Unregistered Excel surface/);
    expect(() => createExcelWorkbook('nope')).toThrow(ExcelGatewayError);
    await expect(loadExcelWorkbook('nope', Buffer.alloc(0))).rejects.toThrow(ExcelGatewayError);
    // A writing surface cannot read, and a reading surface cannot write.
    await expect(loadExcelWorkbook('templates', Buffer.alloc(0))).rejects.toThrow(/cannot read/);
  });

  it('no source or test file reaches the old library, and there is one engine only', () => {
    const offenders: string[] = [];
    const oldImport = new RegExp(`from\\s+['"]${OLD_LIB}['"]|require\\(\\s*['"]${OLD_LIB}['"]\\s*\\)|resolve\\(\\s*['"]${OLD_LIB}['"]\\s*\\)|import\\(\\s*['"]${OLD_LIB}['"]\\s*\\)`);
    const oldApi = new RegExp(`new\\s+${OLD_NS}\\.Workbook|\\.xlsx\\.load\\(|\\.xlsx\\.writeBuffer\\(|stream\\.xlsx\\.WorkbookWriter`);
    for (const rel of sourceFiles(TEST)) {
      const text = readFileSync(join(TEST, rel), 'utf8');
      if (oldImport.test(text) || new RegExp(OLD_NS).test(text)) {
        offenders.push(`test/${rel}: direct old-library import/resolve`);
      }
    }
    for (const rel of sourceFiles(SRC)) {
      const text = readFileSync(join(SRC, rel), 'utf8');
      if (oldImport.test(text)) {
        offenders.push(`${rel}: direct old-library import/resolve`);
      }
      if (oldApi.test(text)) {
        offenders.push(`${rel}: workbook touched through the old library`);
      }
      // Complete isolation (item 6): the only parse of an uploaded workbook runs in the isolated
      // reader process. No other source file may parse, guard, rewrite or explain workbook bytes
      // in the API process; surfaces consume the reader's extraction.
      // excel-model.ts is the workbook model split out of the engine (SKILLS-FIX-20261218-26):
      // part of the one engine, reached only through the gateway/reader like the engine itself.
      const readerOnly = [ENGINE, join('excel', 'excel-model.ts'), join('imports', 'xlsx-guard.ts'), join('imports', 'excel-worker.ts')];
      if (!readerOnly.includes(rel)
        && /readExcelWorkbook\(|ExcelWorkbookModel\.fromBuffer|guardXlsx\(|normalizeSpreadsheetPrefixes\(|explainUnreadable/.test(text)) {
        offenders.push(`${rel}: workbook parsed/guarded in the API process instead of the isolated reader`);
      }
      // One engine only: no parallel xlsx engine may reappear beside excel-engine.ts.
      if (rel !== ENGINE && /xlsx-engine/.test(text)) {
        offenders.push(`${rel}: parallel xlsx engine`);
      }
    }
    expect(offenders).toEqual([]);
    expect(existsSync(join(SRC, 'excel', 'xlsx-engine.ts'))).toBe(false);
    expect(existsSync(join(SRC, 'excel', 'excel-engine.ts'))).toBe(true);
  });

  it('every registered surface file speaks to the gateway or the engine', () => {
    for (const surface of EXCEL_SURFACES) {
      const path = join(__dirname, '..', surface.file);
      if (!existsSync(path)) continue; // pmo-export-package lands with the restack; the scan above then guards it
      const text = readFileSync(path, 'utf8');
      const linked = text.includes('excel/excel-gateway') || text.includes('excel/excel-engine') || surface.id === 'excel-workbook-export';
      expect(linked, `${surface.id} (${surface.file}) is not linked to the Excel gateway/engine`).toBe(true);
    }
  });
});

describe('excel gateway relations (item 9)', () => {
  it('round-trips a workbook through the one door', async () => {
    const wb = createExcelWorkbook('templates');
    const ws = wb.addWorksheet('Data');
    ws.addRow(['Site ID', 'المنطقة']);
    ws.addRow(['XX001', 'سبها']);
    const buffer = await writeExcelWorkbookBuffer('templates', wb);
    expect(buffer.length).toBeGreaterThan(0);
    const back = await loadExcelWorkbook('templates-import', buffer);
    expect(back.getWorksheet('Data')?.getCell('B2').value).toBe('سبها');
  });

  it('enforces the settings file-size bound on uploads, not on generated files', async () => {
    const settings = { ...EXCEL_SECURITY_DEFAULTS, max_file_bytes: 10 };
    await expect(loadExcelWorkbook('import-runner', Buffer.alloc(11), { settings })).rejects.toThrow(/larger than/);
    // A generated base workbook reopened by its own surface is not an upload: the bound does not apply,
    // so the failure below is the parse failure of an empty buffer, never the size refusal.
    await expect(loadExcelWorkbook('weekly-pack', Buffer.alloc(11), { settings, uploaded: false })).rejects.not.toThrow(/larger than/);
  });

  it('checks the registry permission through the permissions engine', async () => {
    const calls: string[] = [];
    const access = {
      hasGrant: async (_auth: { user: { id: string } }, module: string, action: string) => {
        calls.push(`grant:${module}:${action}`);
        return module === 'dashboard' && action === 'export';
      },
      requireAdmin: async (module: string, action: string) => {
        calls.push(`admin:${module}:${action}`);
      },
    };
    const auth = { user: { id: '00000000-0000-0000-0000-000000000001' } };
    await expect(authorizeExcelSurface(access, auth, 'dashboard-export')).resolves.toMatchObject({ id: 'dashboard-export' });
    await expect(authorizeExcelSurface(access, auth, 'templates-import')).rejects.toMatchObject({ code: 'action_forbidden' });
    await authorizeExcelSurface(access, auth, 'staff-registry');
    expect(calls).toEqual(['grant:dashboard:export', 'grant:templates:import', 'admin:users:edit']);
  });

  it('audits through the one audit door, honouring the settings switches, without content', async () => {
    const rows: string[] = [];
    const db = {
      auditWrite: async (action: string, entity: string, meta: Record<string, unknown>): Promise<void> => {
        rows.push(JSON.stringify([action, entity, meta]));
      },
    };
    const buffer = Buffer.from('workbook-bytes');
    await expect(auditExcelSurface(db, 'templates-import', 'rejected', { reason: 'not_xlsx' }, buffer)).resolves.toBe(true);
    expect(rows[0]).toContain('excel.templates_import.rejected');
    expect(rows[0]).toContain('sha256');
    expect(rows[0]).not.toContain('workbook-bytes');
    const quiet = { ...EXCEL_SECURITY_DEFAULTS, audit_rejections: false };
    await expect(auditExcelSurface(db, 'templates-import', 'rejected', {}, buffer, quiet)).resolves.toBe(false);
    expect(rows).toHaveLength(1);
  });

  it('stores under the registry prefix through object storage, and refuses streamed surfaces', async () => {
    const stored = new Map<string, Buffer>();
    const storage = {
      putGenerated: async (key: string, body: Buffer) => { stored.set(key, body); },
      put: async (key: string, body: Buffer) => { stored.set(key, body); },
      putStream: async (key: string, body: NodeJS.ReadableStream) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
        stored.set(key, Buffer.concat(chunks));
      },
      get: async (key: string) => {
        const { Readable } = await import('node:stream');
        return Readable.from([stored.get(key) ?? Buffer.alloc(0)]);
      },
      remove: async (key: string) => { stored.delete(key); },
    };
    const key = await storeExcelSurfaceWorkbook(storage, 'excel-workbook-export', Buffer.from('x'), 'generated');
    expect(key.startsWith('exports/')).toBe(true);
    await expect(readStoredExcelSurfaceWorkbook(storage, 'excel-workbook-export', key)).resolves.toEqual(Buffer.from('x'));
    await expect(storeExcelSurfaceWorkbook(storage, 'dashboard-export', Buffer.from('x'), 'generated')).rejects.toThrow(/never stored/);
    // The streaming twin keeps the large generated exports out of memory under the same registry prefix.
    const { Readable } = await import('node:stream');
    const streamKey = await storeExcelSurfaceWorkbookStream(storage, 'weekly-pack', Readable.from([Buffer.from('pack')]), 4);
    expect(streamKey.startsWith('exports/')).toBe(true);
    await expect(readStoredExcelSurfaceWorkbook(storage, 'weekly-pack', streamKey)).resolves.toEqual(Buffer.from('pack'));
    await expect(storeExcelSurfaceWorkbookStream(storage, 'dashboard-export', Readable.from([]), 0)).rejects.toThrow(/never stored/);
  });

  it('the four relation doors have production callers, not tests only (EXCEL-09)', () => {
    const callers = (fn: string): string[] => sourceFiles(SRC)
      .filter((rel) => rel !== GATEWAY && !rel.startsWith(join('excel', '')))
      .filter((rel) => new RegExp(`\\b${fn}\\(`).test(readFileSync(join(SRC, rel), 'utf8')));
    // permissions: every surface whose registry pair is its actual gate checks through the gateway
    expect(callers('authorizeExcelSurface').sort()).toEqual([
      join('assets', 'assets.service.ts'),
      join('dashboard', 'dashboard.service.ts'),
      join('exports', 'weekly-pack.service.ts'),
      join('logs', 'logs.service.ts'),
      join('templates', 'import.service.ts'),
      join('templates', 'templates.service.ts'),
    ].sort());
    // audit: the viaGateway surfaces present on this carrier write their produced row through the gateway
    expect(callers('auditExcelSurface').sort()).toEqual([
      join('assets', 'assets.service.ts'),
      join('logs', 'logs.service.ts'),
      join('registers', 'structure-proposals.service.ts'),
    ].sort());
    // storage: the uploaded Master original and the finished Master/weekly-pack file
    expect(callers('storeExcelSurfaceWorkbook')).toEqual([join('master-import', 'master-import.service.ts')]);
    expect(callers('storeExcelSurfaceWorkbookStream')).toEqual([join('exports', 'excel-workbook-export.service.ts')]);
    expect(callers('readStoredExcelSurfaceWorkbook')).toEqual([join('master-import', 'master-import.service.ts')]);
    // the legacy Master gate is templates administer (mi_can_use), never the import grant
    expect(excelSurface('master-import').permission).toEqual({ module: 'templates', action: 'administer' });
    expect(excelSurface('ooxml-reader').permission).toEqual({ module: 'templates', action: 'administer' });
  });
});

describe('one engine, real cycle through the gateway (item 9/10)', () => {
  it('template cycle: build, protect, validate, reopen, fill, read back', async () => {
    const wb = createExcelWorkbook('templates');
    wb.creator = 'Workspace';
    wb.title = 'TPL-TEST v1';
    const data = wb.addWorksheet('Data', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
    data.columns = [{ header: 'Site ID', key: 'site', width: 14 }, { header: 'المنطقة', key: 'region', width: 18 }];
    data.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    data.getCell(1, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6F83' } };
    const lists = wb.addWorksheet('_lists');
    lists.getCell(1, 1).value = 'region';
    ['Tripoli', 'سبها'].forEach((v, i) => { lists.getCell(i + 2, 1).value = v; });
    lists.state = 'veryHidden';
    const validations = (data as unknown as { dataValidations: { add(range: string, v: object): void } }).dataValidations;
    validations.add('B2:B100', { type: 'list', allowBlank: true, formulae: ['_lists!$A$2:$A$3'], showErrorMessage: true, errorStyle: 'stop', errorTitle: 'Region', error: 'Choose a region.' });
    data.addRow({ site: 'XX001', region: 'سبها' });
    for (let r = 2; r <= 3; r++) {
      data.getCell(r, 1).protection = { locked: false };
      data.getCell(r, 1).numFmt = '@';
      data.getCell(r, 2).protection = { locked: false };
    }
    data.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 2 } };
    await data.protect('', { selectLockedCells: true, selectUnlockedCells: true, insertRows: true, sort: true, autoFilter: true });
    const tpl = wb.addWorksheet('_tpl');
    tpl.addRows([['template_id', 'TPL-TEST'], ['version', 1]]);
    tpl.state = 'veryHidden';

    const buffer = await writeExcelWorkbookBuffer('templates', wb);
    const back = await loadExcelWorkbook('templates-import', buffer);
    expect(back.worksheets.map((w) => [w.name, w.state])).toEqual([
      ['Data', 'visible'], ['_lists', 'veryHidden'], ['_tpl', 'veryHidden'],
    ]);
    const sheet = back.getWorksheet('Data');
    expect(sheet?.getCell('A2').value).toBe('XX001');
    expect(sheet?.getCell('B2').value).toBe('سبها');
    expect(sheet?.getCell('A1').font?.bold).toBe(true);
    expect(sheet?.getCell('A2').numFmt).toBe('@');
    expect(sheet?.getCell('A2').protection?.locked).toBe(false);
    expect(sheet?.rowCount).toBe(3);
    // Fill the reopened copy and write it again: formatting and identity survive the second cycle.
    if (!sheet) throw new Error('no Data sheet');
    sheet.getCell('A3').value = 'XX002';
    sheet.getCell('B3').value = 'Tripoli';
    const again = await loadExcelWorkbook('templates-import', await writeExcelWorkbookBuffer('templates', back));
    expect(again.getWorksheet('Data')?.getCell('A3').value).toBe('XX002');
    expect(again.getWorksheet('_tpl')?.getCell('B1').value).toBe('TPL-TEST');
  });

  it('a formula cell is reported per cell, never evaluated, and never written back', async () => {
    const { writeExcelWorkbook } = await import('../src/excel/excel-engine');
    const { strToU8, unzipSync, zipSync } = await import('fflate');
    const good = writeExcelWorkbook({ protection: { structure: false, sheets: false }, sheets: [{ name: 'Data', rows: [['Site ID'], [3]] }] });
    const files = unzipSync(new Uint8Array(good));
    const sheet = new TextDecoder().decode(files['xl/worksheets/sheet1.xml']);
    files['xl/worksheets/sheet1.xml'] = strToU8(sheet.replace('<c r="A2"><v>3</v></c>', '<c r="A2"><f>SUM(B2:B3)</f><v>3</v></c>'));
    const wb = await loadExcelWorkbook('templates-import', Buffer.from(zipSync(files)));
    expect(wb.getWorksheet('Data')?.getCell('A2').value).toMatchObject({ formula: 'SUM(B2:B3)', result: 3 });
    await expect(writeExcelWorkbookBuffer('templates', wb)).rejects.toThrow(/formula/);
  });

  it('streaming writer: committed rows land in the file, in order, and read back', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { join: joinPath } = await import('node:path');
    const dir = mkdtempSync(joinPath(process.cwd(), '.excel-stream-test-'));
    try {
      const filename = joinPath(dir, 'master.xlsx');
      const writer = streamExcelWorkbookWriter('excel-workbook-layout', filename);
      writer.creator = 'Workspace';
      const ws = writer.addWorksheet('Excel workbook', { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });
      for (let r = 1; r <= 500; r++) {
        const row = ws.getRow(r);
        row.getCell(1).value = r;
        row.getCell(2).value = `XX${String(r).padStart(3, '0')}`;
        row.getCell(3).value = r === 1 ? 'المنطقة' : 'سبها';
        if (r === 1) row.font = { bold: true };
        row.commit();
      }
      await ws.commit();
      await writer.commit();
      const back = await loadExcelWorkbook('weekly-pack', readFileSync(filename), { uploaded: false });
      const master = back.getWorksheet('Excel workbook');
      expect(master?.rowCount).toBe(500);
      expect(master?.getCell('B500').value).toBe('XX500');
      expect(master?.getCell('C2').value).toBe('سبها');
      expect(master?.getCell('A1').font?.bold).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
