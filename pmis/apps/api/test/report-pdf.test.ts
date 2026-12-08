import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { reportHtml, reportWordDoc } from '../src/reports/report-html';
import { reportXlsx } from '../src/reports/report-xlsx';
import { escapeHtml, PdfService } from '../src/pdf/pdf.service';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Contract 0.15.599: the PDF engine (Chromium on the server) and the report PDF route. */
let app: NestExpressApplication;
let db: PgClient;
const engine = new PdfService().available();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('report html', () => {
  it('escapes cell text and carries the as-of stamp, the totals and both languages', () => {
    const html = reportHtml({
      key: 'k', title_en: 'T <b>', title_ar: 'ع', as_of: '2026-11-28T10:00:00.000Z', freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
      columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }], rows: [{ a: '<script>x</script>' }], truncated: false,
      groups: [{ key: 's', label: 's', count: 1, sums: {} }], totals: { count: 1, sums: {} }, chart: { type: 'bar', series: [] },
      brand: { logo: false, header_en: '', header_ar: '' },
    } as never);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('2026-11-28T10:00:00.000Z');
    expect(html).toContain('Total / المجموع');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });
});

describe('report pdf route', () => {
  it('answers a PDF when the engine is installed, otherwise 503; an unknown report is 404', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('post', '/reports/procurement_status/pdf', {});
    expect(r.status).toBe(engine ? 200 : 503);
    expect((await api.call('post', '/reports/nope/pdf', {})).status).toBe(404);
  });
  it('the engine renders a real A4 PDF from html', async () => {
    if (!engine) return;
    const buf = await new PdfService().renderHtml('<h1>Test</h1>', { title: 'T' });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    expect(buf.length).toBeGreaterThan(1000);
  });
});

describe('report other formats (R7)', () => {
  const run = {
    key: 'k', title_en: 'T', title_ar: 'ع', as_of: '2026-11-28T10:00:00.000Z', freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
    columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }, { code: 'n', label_en: 'N', label_ar: 'ن', kind: 'number' }], rows: [{ a: '=1+1', n: 5 }], truncated: false,
    groups: [{ key: 's', label: 's', count: 1, sums: { n: 5 } }], totals: { count: 1, sums: { n: 5 } }, chart: { type: 'bar', series: [] },
  } as never;
  it('the workbook has a rows sheet and a groups sheet, and a text cell never starts a formula', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await reportXlsx(run)) as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Rows', 'Groups']);
    expect(String(wb.getWorksheet('Rows')?.getRow(2).getCell(1).value)).toBe("'=1+1");
    expect(wb.getWorksheet('Groups')?.getRow(3).getCell(3).value).toBe(5);
  });
  it('the Word file carries the same content as the PDF html', () => {
    const doc = reportWordDoc(run);
    expect(doc).toContain('urn:schemas-microsoft-com:office:word');
    expect(doc).toContain('Total / المجموع');
  });
  it('the routes answer a file or 503 without the engine (png); an unknown report is 404', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('post', '/reports/procurement_status/xlsx', {})).status).toBe(200);
    expect((await api.call('post', '/reports/procurement_status/docx', {})).status).toBe(200);
    expect((await api.call('post', '/reports/procurement_status/png', {})).status).toBe(engine ? 200 : 503);
    expect((await api.call('post', '/reports/nope/xlsx', {})).status).toBe(404);
  });
});

describe('a browser that is found but cannot print', () => {
  it('counts as not installed: no binary, not available, and a render answers 503', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pmis-badchrome-'));
    const bad = join(dir, 'chrome');
    writeFileSync(bad, '#!/bin/sh\nkill -ABRT $$\n');
    chmodSync(bad, 0o755);
    const was = process.env.PDF_CHROMIUM_PATH;
    process.env.PDF_CHROMIUM_PATH = bad;
    try {
      const svc = new PdfService();
      expect(svc.binary()).toBeNull();
      expect(svc.available()).toBe(false);
      await expect(svc.renderHtml('<h1>x</h1>')).rejects.toMatchObject({ status: 503 });
    } finally {
      if (was === undefined) delete process.env.PDF_CHROMIUM_PATH; else process.env.PDF_CHROMIUM_PATH = was;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
