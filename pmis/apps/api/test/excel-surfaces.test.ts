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
  writeExcelWorkbookBuffer,
} from '../src/excel/excel-gateway';
import { EXCEL_SURFACES, excelSurface } from '../src/excel/excel-surfaces';
import { EXCEL_SECURITY_DEFAULTS } from '../src/imports/excel-security';

/**
 * Item 9 (Ahmed 2026-12-16, Master 8740-8749): every template, import, export and report surface
 * passes through the Excel gateway alone, with its settings, permission, storage and audit relations
 * declared once in the surface registry. This test is the guard against a parallel path: it scans
 * the whole source tree and fails if any file imports the previous spreadsheet library directly,
 * resolves it by name, or constructs a workbook outside the gateway.
 */

const SRC = join(__dirname, '..', 'src');
const GATEWAY = join('excel', 'excel-gateway.ts');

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
  it('names the 15 source surfaces once, each with its four relations', () => {
    expect(EXCEL_SURFACES).toHaveLength(15);
    expect(new Set(EXCEL_SURFACES.map((s) => s.id)).size).toBe(15);
    expect(new Set(EXCEL_SURFACES.map((s) => s.file)).size).toBe(15);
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

  it('no source file reaches the old library except through the gateway', () => {
    const offenders: string[] = [];
    for (const rel of sourceFiles(SRC)) {
      if (rel === GATEWAY) continue;
      const text = readFileSync(join(SRC, rel), 'utf8');
      if (/from\s+['"]exceljs['"]|require\(\s*['"]exceljs['"]\s*\)|resolve\(\s*['"]exceljs['"]\s*\)/.test(text)) {
        offenders.push(`${rel}: direct exceljs import/resolve`);
      }
      // The isolated worker probe (item 6) parses inside a worker thread from a source string; it
      // receives the library path from the gateway (excelLibraryPath) and is still forbidden above
      // from importing or resolving the library itself.
      if (rel !== join('imports', 'excel-worker.ts') &&
        /new\s+ExcelJS\.Workbook|\.xlsx\.load\(|\.xlsx\.writeBuffer\(|stream\.xlsx\.WorkbookWriter/.test(text)) {
        offenders.push(`${rel}: workbook touched outside the gateway`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every registered surface file speaks to the gateway or the engine', () => {
    for (const surface of EXCEL_SURFACES) {
      const path = join(__dirname, '..', surface.file);
      if (!existsSync(path)) continue; // pmo-export-package lands with the restack; the scan above then guards it
      const text = readFileSync(path, 'utf8');
      const linked = text.includes('excel/excel-gateway') || text.includes('excel/excel-engine') || surface.id === 'master-export';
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
      tx: {
        $queryRaw: async <T>(query: { strings: readonly string[]; values: unknown[] }): Promise<T> => {
          rows.push(JSON.stringify(query.values));
          return [] as T;
        },
      },
    };
    const buffer = Buffer.from('workbook-bytes');
    await expect(auditExcelSurface(db, 'templates-import', 'rejected', { reason: 'not_xlsx' }, buffer)).resolves.toBe(true);
    expect(rows[0]).toContain('excel.templates-import.rejected');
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
      get: async (key: string) => {
        const { Readable } = await import('node:stream');
        return Readable.from([stored.get(key) ?? Buffer.alloc(0)]);
      },
      remove: async (key: string) => { stored.delete(key); },
    };
    const key = await storeExcelSurfaceWorkbook(storage, 'master-export', Buffer.from('x'), 'generated');
    expect(key.startsWith('exports/')).toBe(true);
    await expect(readStoredExcelSurfaceWorkbook(storage, 'master-export', key)).resolves.toEqual(Buffer.from('x'));
    await expect(storeExcelSurfaceWorkbook(storage, 'dashboard-export', Buffer.from('x'), 'generated')).rejects.toThrow(/never stored/);
  });
});
