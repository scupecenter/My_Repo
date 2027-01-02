import type { NestExpressApplication } from '@nestjs/platform-express';
import * as Xlsx from './workbook';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { strFromU8, unzipSync } from 'fflate';
import { API, sleep, startApp, superDb, type Api } from './helpers';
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
  default_format: 'pdf', pdf_orientation: 'portrait', site_row_cap: 1500, bulk_max_sites: 0, include_cover: true, notify_on_done: false, ...over,
});

describe('GET /settings/pmo-exports', () => {
  it('returns the defaults (pdf, portrait, 1500 rows per part, no bulk site limit, cover on, no mail)', async () => {
    const a = await plainAdmin(app, db);
    const res = await a.api.call('get', '/settings/pmo-exports');
    expect(res.status).toBe(200);
    expect(res.body.default_format).toBe('pdf');
    expect(res.body.pdf_orientation).toBe('portrait');
    expect(res.body.site_row_cap).toBe(1500);
    expect(res.body.bulk_max_sites).toBe(0); // 0 = no limit (202701021237)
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
    expect((await put({ ...settingsBody(), bulk_max_sites: -1 }, { 'If-Match': `"${v}"` })).status).toBe(422);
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

  it('activates, tests and clears the PDF engine from the settings screen (DIRECT-ACT-48)', async () => {
    const a = await plainAdmin(app, db);
    const get = await a.api.call('get', '/settings/pmo-exports');
    expect(get.body.pdf_engine_enabled).toBe(true);
    expect(get.body.pdf_chromium_path).toBeNull();
    expect(get.body.pdf_no_sandbox).toBe(false);
    const put = (body: unknown, headers: Record<string, string> = {}) => a.api.call('put', '/settings/pmo-exports', body, headers);
    // a relative, traversing or non-standard path is refused at save and test time (only the
    // standard Chromium locations the engine honours may be entered); never from the environment
    expect((await put({ ...settingsBody(), pdf_chromium_path: 'chromium' }, { 'If-Match': `"${get.body.version}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), pdf_chromium_path: '/usr/../etc/chromium' }, { 'If-Match': `"${get.body.version}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), pdf_chromium_path: '/home/chrome/chrome' }, { 'If-Match': `"${get.body.version}"` })).status).toBe(422);
    expect((await put({ ...settingsBody(), pdf_chromium_path: '/usr/bin/evil' }, { 'If-Match': `"${get.body.version}"` })).status).toBe(422);
    expect((await a.api.call('post', '/settings/pmo-exports/pdf-test', { pdf_chromium_path: '/tmp/chrome' })).status).toBe(422);
    // test before saving: a missing entered path answers ok false and saves nothing
    const test = await a.api.call('post', '/settings/pmo-exports/pdf-test', { pdf_chromium_path: '/snap/bin/chrome-headless-shell' });
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(false);
    // deactivate + enter a path + sandbox switch, audited through the same door
    const off = await put({ ...settingsBody(), pdf_engine_enabled: false, pdf_chromium_path: '/opt/chrome/chrome', pdf_no_sandbox: true }, { 'If-Match': `"${get.body.version}"` });
    expect(off.status).toBe(200);
    expect(off.body.pdf_engine_enabled).toBe(false);
    expect(off.body.pdf_chromium_path).toBe('/opt/chrome/chrome');
    expect(off.body.pdf_no_sandbox).toBe(true);
    // a save that omits the engine fields keeps them (an older caller never resets the engine)
    const kept = await put({ ...settingsBody({ site_row_cap: 1400 }) }, { 'If-Match': `"${off.body.version}"` });
    expect(kept.status).toBe(200);
    expect(kept.body.pdf_engine_enabled).toBe(false);
    expect(kept.body.pdf_chromium_path).toBe('/opt/chrome/chrome');
    // every PDF consumer reads the same central activation: the public health check answers
    // disabled (and never returns the entered path), and the executive weekly pack refuses pdf
    const healthOff = await request(app.getHttpServer()).get(`${API}/health`);
    expect(healthOff.status).toBe(200);
    expect(healthOff.body.checks.pdf).toBe('disabled');
    expect(JSON.stringify(healthOff.body)).not.toContain('/opt/chrome');
    const packOff = await a.api.call('post', '/exports/master', { pack: 'weekly', format: 'pdf' });
    expect(packOff.status).toBe(422);
    expect(JSON.stringify(packOff.body)).toContain('pdf_unavailable');
    // clear: deactivated, path cleared, sandbox back on, other rules kept
    const cleared = await a.api.call('delete', '/settings/pmo-exports/pdf-engine', { reason: 'Clear the PDF engine activation' }, { 'If-Match': `"${kept.body.version}"` });
    expect(cleared.status).toBe(200);
    expect(cleared.body.pdf_engine_enabled).toBe(false);
    expect(cleared.body.pdf_chromium_path).toBeNull();
    expect(cleared.body.pdf_no_sandbox).toBe(false);
    expect(cleared.body.site_row_cap).toBe(1400);
    // an enabled engine with a missing admin-entered path answers missing in health and refuses
    // the weekly pack pdf: the entered path never falls back to the usual server paths
    const missing = await put({ ...settingsBody(), pdf_engine_enabled: true, pdf_chromium_path: '/snap/bin/chrome-headless-shell', pdf_no_sandbox: false }, { 'If-Match': `"${cleared.body.version}"` });
    expect(missing.status).toBe(200);
    const healthMissing = await request(app.getHttpServer()).get(`${API}/health`);
    expect(healthMissing.status).toBe(200);
    expect(healthMissing.body.checks.pdf).toBe('missing');
    expect(JSON.stringify(healthMissing.body)).not.toContain('/snap/bin');
    const packMissing = await a.api.call('post', '/exports/master', { pack: 'weekly', format: 'pdf' });
    expect(packMissing.status).toBe(422);
    expect(JSON.stringify(packMissing.body)).toContain('pdf_unavailable');
    // restore the defaults for the other cases
    const back = await put({ ...settingsBody(), pdf_engine_enabled: true, pdf_chromium_path: '', pdf_no_sandbox: false }, { 'If-Match': `"${missing.body.version}"` });
    expect(back.status).toBe(200);
    expect(back.body.pdf_engine_enabled).toBe(true);
    expect(back.body.pdf_chromium_path).toBeNull();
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
    const book = new Xlsx.Workbook();
    await book.xlsx.load(f.buf as unknown as Xlsx.Buffer);
    expect(book.getWorksheet('Cover')).toBeDefined();
    // Every sheet name is one Excel accepts (register labels carry slashes, e.g. "Procurement (PR / PO / WO)"), and names are unique.
    const sheetNames = book.worksheets.map((w) => w.name);
    for (const n of sheetNames) expect(n).toMatch(/^[^*?:\\/[\]]{1,31}$/);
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

/**
 * R1-4 print consumer: the requester's saved print_columns shape the site
 * package file itself (selection, order, width) in every format, owner-only,
 * with a safe fallback for a corrupt saved value and no other site's data in
 * the file. The pdf/png formats render the same section HTML as docx.
 */
describe('print_columns consumer in the site package (R1-4)', () => {
  const enc = (k: string) => encodeURIComponent(k);
  const savePrint = async (api: Api, print: unknown) => {
    const res = await api.call('put', `/exports/layouts/by-key/${enc('pmo_tasks')}`, {
      columns: [{ code: 'site_code', width: 120 }, { code: 'task_name', width: 200 }],
      print_columns: print,
    });
    expect(res.status).toBe(200);
  };
  const packageText = async (api: Api, format: string, siteId: string = site.id): Promise<{ text: string; buf: Buffer }> => {
    const started = await api.call('post', '/pmo/exports/site-package', { site_id: siteId, format, parts: ['tasks'] });
    expect(started.status).toBe(202);
    const done = await finished(api, started.body.id as string);
    expect(done.status, `export failed: ${done.error ?? 'unknown'}`).toBe('done');
    const f = await fetchFile(api, started.body.id as string);
    expect(f.status).toBe(200);
    return { text: (f.buf as Buffer).toString('utf8'), buf: f.buf as Buffer };
  };

  it('applies the saved selection, order and widths to the file, and only to its owner', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    await savePrint(a.api, [
      { code: 'task_name', width: 300 }, { code: 'site_code', width: 90 },
      { code: 'no_such_column', width: 100 }, { code: 'task_name', width: 50 },
    ]);
    const mine = await packageText(a.api, 'docx');
    // selection + order + width in the rendered page the PDF engine prints
    expect(mine.text).toContain('<col style="width:300px"><col style="width:90px">');
    expect(mine.text).toContain('Task / المهمة');
    expect(mine.text).not.toContain('Task Code'); // not selected for print
    expect(mine.text).not.toContain('Due Date');
    expect(mine.text).not.toContain('no_such_column'); // outside the allowlist, never added
    // another owner without a layout prints like the screen: every column, no print widths
    const theirs = await packageText(b.api, 'docx');
    expect(theirs.text).toContain('Task Code');
    expect(theirs.text).toContain('Due Date');
    expect(theirs.text).not.toContain('width:300px');
    // the other owner's own layout never shapes the first owner's file
    await savePrint(b.api, [{ code: 'due_date', width: 140 }]);
    const mineAgain = await packageText(a.api, 'docx');
    expect(mineAgain.text).toContain('<col style="width:300px"><col style="width:90px">');
    expect(mineAgain.text).not.toContain('Due Date');
    const theirsNow = await packageText(b.api, 'docx');
    expect(theirsNow.text).toContain('<col style="width:140px">');
    expect(theirsNow.text).not.toContain('Task Code');
  });

  it('exports the same selection, order and widths to xlsx', async () => {
    const a = await plainAdmin(app, db);
    await savePrint(a.api, [{ code: 'task_name', width: 300 }, { code: 'site_code', width: 90 }]);
    const { buf } = await packageText(a.api, 'xlsx');
    const book = new Xlsx.Workbook();
    await book.xlsx.load(buf as unknown as Xlsx.Buffer);
    const sheet = book.worksheets.find((w) => String(w.getRow(1).getCell(1).value ?? '') === 'Task / المهمة');
    expect(sheet, 'the tasks sheet with the print order').toBeDefined();
    expect(String(sheet!.getRow(1).getCell(2).value ?? '')).toBe('Site ID / رمز الموقع');
    expect(sheet!.getRow(1).getCell(3).value ?? null).toBeNull(); // nothing beyond the print selection
    // widths in the file itself: 300px and 90px at about 7px per spreadsheet unit
    const parts = unzipSync(new Uint8Array(buf));
    const xml = Object.entries(parts).filter(([n]) => n.startsWith('xl/worksheets/')).map(([, v]) => strFromU8(v)).join('\n');
    expect(xml).toContain('width="43"');
    expect(xml).toContain('width="13"');
  });

  it('a corrupt saved print layout falls back to the screen columns and never breaks the export', async () => {
    const a = await plainAdmin(app, db);
    const put = (layout: unknown) => db.query(
      `INSERT INTO public.report_layouts (user_id, report_key, layout) VALUES ($1, 'pmo_tasks', $2::jsonb)
       ON CONFLICT (user_id, report_key) DO UPDATE SET layout = EXCLUDED.layout`,
      [a.user.id, JSON.stringify(layout)],
    );
    await put({ columns: [], print_columns: 'garbage' });
    const corrupt = await packageText(a.api, 'docx');
    expect(corrupt.text).toContain('Task Code');
    expect(corrupt.text).not.toContain('<col style=');
    await put({ columns: [], print_columns: [{ code: 'unknown_only', width: 9999 }] });
    const unknownOnly = await packageText(a.api, 'docx');
    expect(unknownOnly.text).toContain('Task Code');
    expect(unknownOnly.text).not.toContain('unknown_only');
    // an out-of-range stored width is clamped, not obeyed and not fatal
    await put({ columns: [], print_columns: [{ code: 'task_name', width: 9999 }, { code: 'site_code', width: 1 }] });
    const clamped = await packageText(a.api, 'docx');
    expect(clamped.text).toContain('<col style="width:600px"><col style="width:40px">');
    await db.query(`DELETE FROM public.report_layouts WHERE user_id = $1 AND report_key = 'pmo_tasks'`, [a.user.id]);
  });

  it('one site package holds no fingerprint of another site, whatever the saved layout says', async () => {
    const a = await plainAdmin(app, db);
    await savePrint(a.api, [{ code: 'site_code', width: 120 }, { code: 'task_name', width: 300 }]);
    const mine = await packageText(a.api, 'docx', site.id);
    expect(mine.text).toContain(site.code);
    expect(mine.text).not.toContain(other.code);
    expect(mine.text).not.toContain(other.id);
    const theirs = await packageText(a.api, 'docx', other.id);
    expect(theirs.text).toContain(other.code);
    expect(theirs.text).not.toContain(site.code);
    expect(theirs.text).not.toContain(site.id);
  });
});
