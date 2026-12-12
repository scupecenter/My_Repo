import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sleep, startApp, superDb, type Api } from './helpers';
import { makeSite, plainAdmin, type Site } from './wf-helpers';
import { PmoExportsService } from '../src/pmo-exports/pmo-exports.service';

/**
 * PMO-10 export (migration 9630): the settings of the site PDF package and the bulk export, one site package per site in the
 * requested format, many sites at once in a zip, the caller's own jobs only, audit on start, completion and download.
 */
const TAG = randomBytes(3).toString('hex').toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let site: Site;
let other: Site;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  site = await makeSite(db, 6, { prefix: `PX${TAG}A` });
  other = await makeSite(db, 7, { prefix: `PX${TAG}B` });
});
afterAll(async () => {
  await app.get(PmoExportsService).idle();
  await db.end();
  await app.close();
});

const fetchFile = async (api: Api, id: string): Promise<{ status: number; buf?: Buffer; headers: Record<string, string> }> => {
  const res = await api.call('get', `/pmo/exports/${id}/download`).buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  if (res.status !== 200) return { status: res.status, headers: res.headers as Record<string, string> };
  return { status: 200, buf: res.body as unknown as Buffer, headers: res.headers as Record<string, string> };
};

async function finished(api: Api, id: string): Promise<Record<string, any>> {
  await app.get(PmoExportsService).idle();
  for (let i = 0; i < 100; i++) {
    const list = await api.call('get', '/pmo/exports');
    expect(list.status).toBe(200);
    const e = list.body.items.find((x: { id: string }) => x.id === id);
    if (e && (e.status === 'done' || e.status === 'failed')) return e;
    await sleep(100);
  }
  throw new Error('the export did not finish');
}

const settingsBody = (over: Record<string, unknown> = {}) => ({
  reason: 'PMO export rules for the test',
  default_format: 'pdf', pdf_orientation: 'portrait', site_row_cap: 1500, bulk_max_sites: 50, include_cover: true, notify_on_done: false, ...over,
});

describe('GET /settings/pmo-exports', () => {
  it('returns the defaults (pdf, portrait, 1500 rows per part, 50 sites per bulk export, cover on, no mail)', async () => {
    const a = await plainAdmin(app, db);
    const res = await a.api.call('get', '/settings/pmo-exports');
    expect(res.status).toBe(200);
    expect(res.body.default_format).toBe('pdf');
    expect(res.body.pdf_orientation).toBe('portrait');
    expect(res.body.site_row_cap).toBe(1500);
    expect(res.body.bulk_max_sites).toBe(50);
    expect(res.body.include_cover).toBe(true);
    expect(res.body.notify_on_done).toBe(false);
    expect(typeof res.body.version).toBe('number');
  });
});

describe('PUT /settings/pmo-exports', () => {
  it('refuses bad input and a stale version, saves with a reason, and audits the change', async () => {
    const a = await plainAdmin(app, db);
    const get = await a.api.call('get', '/settings/pmo-exports');
    const v = get.body.version as number;
    const put = (body: unknown, headers: Record<string, string> = {}) => a.api.call('put', '/settings/pmo-exports', body, headers);
    expect((await put({ ...settingsBody(), default_format: 'zip' }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), site_row_cap: 50 }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), bulk_max_sites: 0 }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), reason: 'x' }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await put(settingsBody())).status).toBe(428); // If-Match is required
    expect((await put(settingsBody(), { 'If-Match': '"999999999"' })).status).toBe(412); // stale version
    const ok = await put({ ...settingsBody(), site_row_cap: 1200 }, { 'If-Match': `"${v}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.site_row_cap).toBe(1200);
    expect(ok.body.version).not.toBe(v);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_export_settings_update' AND entity_id = 'pmo_exports'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    const back = await put({ ...settingsBody({ site_row_cap: 1500 }) }, { 'If-Match': `"${ok.body.version}"` });
    expect(back.status).toBe(200);
    expect(back.body.site_row_cap).toBe(1500);
  });
});

describe('POST /pmo/exports/site-package', () => {
  it('refuses bad input and an unknown site, and builds one xlsx package for the site', async () => {
    const a = await plainAdmin(app, db);
    const post = (body: unknown) => a.api.call('post', '/pmo/exports/site-package', body);
    expect((await post({})).status).toBe(422);
    expect((await post({ site_id: site.id, format: 'zip' })).status).toBe(422);
    expect((await post({ site_id: site.id, parts: ['tasks', 'tasks'] })).status).toBe(422);
    expect((await post({ site_id: site.id, parts: ['no_such_part'] })).status).toBe(422);
    expect((await post({ site_id: '00000000-0000-4000-8000-000000000099' })).status).toBe(404);
    const started = await post({ site_id: site.id, format: 'xlsx' });
    expect(started.status).toBe(202);
    expect(started.body.status).toBe('queued');
    expect(started.body.export_kind).toBe('site_package');
    expect(started.body.format).toBe('xlsx');
    const done = await finished(a.api, started.body.id as string);
    expect(done.status, `export failed: ${done.error ?? 'unknown'}`).toBe('done');
    expect(done.row_count).toBeGreaterThanOrEqual(1); // the site's own row is always in the package
    const f = await fetchFile(a.api, started.body.id as string);
    expect(f.status).toBe(200);
    expect(f.headers['content-type']).toContain('spreadsheetml.sheet');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(f.buf as unknown as ExcelJS.Buffer);
    expect(book.getWorksheet('Cover')).toBeDefined();
    // Every sheet name is one Excel accepts (register labels carry slashes, e.g. "Procurement (PR / PO / WO)"), and names are unique.
    const sheetNames = book.worksheets.map((w) => w.name);
    for (const n of sheetNames) expect(n).toMatch(/^[^*?:\\/\[\]]{1,31}$/);
    expect(new Set(sheetNames.map((n) => n.toLowerCase())).size).toBe(sheetNames.length);
    expect(book.getWorksheet('Site')).toBeDefined();
    const cover = book.getWorksheet('Cover')!;
    let hasSite = false;
    cover.eachRow((row) => { if (String(row.getCell(2).value ?? '').includes(site.code)) hasSite = true; });
    expect(hasSite).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_export.start' AND entity_id = $1`, [started.body.id]);
    expect(audit.rows[0].n).toBe(1);
  });

  it('is visible only to its owner: another person lists nothing and downloads a 404', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const started = await a.api.call('post', '/pmo/exports/site-package', { site_id: site.id, format: 'xlsx' });
    expect(started.status).toBe(202);
    const id = started.body.id as string;
    expect(((await b.api.call('get', '/pmo/exports')).body.items as { id: string }[]).some((x) => x.id === id)).toBe(false);
    expect((await b.api.call('get', `/pmo/exports/${id}/download`)).status).toBe(404);
    await finished(a.api, id);
    expect((await b.api.call('get', `/pmo/exports/${id}/download`)).status).toBe(404);
  });
});

describe('POST /pmo/exports/bulk', () => {
  it('refuses bad input, and zips one package per site, skipping a site nobody can see', async () => {
    const a = await plainAdmin(app, db);
    const post = (body: unknown) => a.api.call('post', '/pmo/exports/bulk', body);
    expect((await post({})).status).toBe(422);
    expect((await post({ site_ids: [] })).status).toBe(422);
    expect((await post({ site_ids: [site.id, site.id] })).status).toBe(422);
    expect((await post({ site_ids: Array.from({ length: 201 }, () => site.id) })).status).toBe(422);
    expect((await post({ site_ids: ['00000000-0000-4000-8000-000000000099'] })).status).toBe(404);
    const started = await post({ site_ids: [site.id, other.id, '00000000-0000-4000-8000-000000000099'], format: 'xlsx' });
    expect(started.status).toBe(202);
    expect(started.body.export_kind).toBe('bulk');
    expect((started.body.skipped as { site_id: string }[]).some((s) => s.site_id === '00000000-0000-4000-8000-000000000099')).toBe(true);
    const done = await finished(a.api, started.body.id as string);
    expect(done.status, `export failed: ${done.error ?? 'unknown'}`).toBe('done');
    expect(done.row_count).toBe(2); // two site packages in the zip
    const f = await fetchFile(a.api, started.body.id as string);
    expect(f.status).toBe(200);
    expect(f.headers['content-type']).toContain('application/zip');
    expect((f.buf as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
});
