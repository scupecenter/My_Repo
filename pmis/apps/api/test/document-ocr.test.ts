import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG, docFlow, slotOf, upload } from './doc-helpers';

/** A valid one-page PDF without a text layer (a scan): the renderer accepts it, the text extractor finds nothing. */
const SCANNED_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
import { startApp, superDbDocs } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
// Loaded after the helpers on purpose: a direct import of the service first changes the module evaluation order and breaks the registers/sites dependency cycle.
import { DocumentTextService } from '../src/documents/document-text.service';
import { ocrWorkerFactoryReset, ocrWorkerFactorySet } from '../src/documents/ocr-extract';

/** The OCR settings union (migration 5068, contract 0.15.5068): ENG-14's configurable settings on N-090's engine, behind the System Admin setting documents.ocr. Runs on the documents database (the seeded document slots live there, as in documents.test.ts). */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let namesOnly: Actor;
const U = randomUUID().slice(0, 8);

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = await plainAdmin(app, db);
  namesOnly = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  ocrWorkerFactoryReset();
  await db.query(`DELETE FROM settings WHERE key IN ('documents.ocr', 'documents.ocr_enabled')`);
  await db.end();
  await app.close();
});

/** A site with a document slot and up to four uploaded files, each with a text row of the given status (or none). */
async function seedFiles() {
  const f = await docFlow(app, db, 'A2');
  const slot = await slotOf(f.e.api, f.taskId, 'A2');
  const up = async (buf: Buffer, name: string, type: string, status: string | null) => {
    const r = await upload(f.e.api, f.taskId, slot.id, buf, name, { type });
    expect(r.status).toBe(201);
    if (status !== null) {
      await db.query(`INSERT INTO document_texts (file_id, slot_id, status) VALUES ($1, $2, $3)`, [r.body.id, slot.id, status]);
    }
    return r.body.id as string;
  };
  const imgUnsupported = await up(PNG, `scan-${U}-a.png`, 'image/png', 'unsupported');
  const imgEmpty = await up(PNG, `scan-${U}-b.png`, 'image/png', 'empty');
  const imgDone = await up(PNG, `scan-${U}-c.png`, 'image/png', 'done');
  const pdfEmpty = await up(SCANNED_PDF, `scan-${U}.pdf`, 'application/pdf', 'empty');
  const wrongMime = await up(PNG, `scan-${U}-photo.png`, 'application/octet-stream', 'unsupported');
  const addImage = () => up(PNG, `scan-${U}-${randomUUID().slice(0, 4)}.png`, 'image/png', 'unsupported');
  return { slot, imgUnsupported, imgEmpty, imgDone, pdfEmpty, wrongMime, addImage };
}

describe('document_ocr_pending and document_ocr_put (migration 5068)', () => {
  it('selects clean-scan files never OCRed (the filename extension saves a wrong mime type), and the writer stamps the attempt', async () => {
    const s = await seedFiles();
    const pending = await db.query(`SELECT file_id::text AS id FROM document_ocr_pending(200)`);
    const ids = pending.rows.map((r: { id: string }) => r.id);
    expect(ids).toContain(s.imgUnsupported);
    expect(ids).toContain(s.imgEmpty);
    expect(ids).not.toContain(s.imgDone);       // a text row that already has text is never re-read
    expect(ids).toContain(s.pdfEmpty);          // a PDF without a text layer (a scan) is read through page rendering
    expect(ids).toContain(s.wrongMime);         // .png by name, octet-stream by mime: still a scan
    // the writer: the ocr statuses, normalised text, counts, the attempt stamp; a bad status and an unknown file are refused
    await db.query(`SELECT document_ocr_put($1::uuid, 'ocr', $2::text)`, [s.imgUnsupported, `Scanned tower note ${U}`]);
    const row = await db.query(`SELECT status, text_norm, chars, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.imgUnsupported]);
    expect(row.rows[0]).toMatchObject({ status: 'ocr', text_norm: `scanned tower note ${U}`, stamped: true });
    expect(row.rows[0].chars).toBe(`scanned tower note ${U}`.length);
    await db.query(`SELECT document_ocr_put($1::uuid, 'ocr_none', '')`, [s.imgEmpty]);
    const none = await db.query(`SELECT status, text_norm, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.imgEmpty]);
    expect(none.rows[0]).toMatchObject({ status: 'ocr_none', text_norm: '', stamped: true });
    const pendingAfter = await db.query(`SELECT count(*)::int AS n FROM document_ocr_pending(200) WHERE file_id IN ($1, $2)`, [s.imgUnsupported, s.imgEmpty]);
    expect(pendingAfter.rows[0].n).toBe(0);     // ocr_at marks the attempt: never read twice
    await expect(db.query(`SELECT document_ocr_put($1::uuid, 'failed', '')`, [s.pdfEmpty])).rejects.toThrow(/bad status/);
    await expect(db.query(`SELECT document_ocr_put($1::uuid, 'ocr', 'x')`, [randomUUID()])).rejects.toThrow(/unknown file/);
  });
});

describe('the OCR settings and the background pass (0.15.5068)', () => {
  it('PUT ocr saves a validated patch (System Admin only, audited, a reason and If-Match); the pass reads pending files only when on', async () => {
    const s = await seedFiles();
    const st0 = await admin.api.call('get', '/admin/document-search-index');
    expect(st0.status).toBe(200);
    expect(st0.body.ocr_settings).toMatchObject({ enabled: false, version: 0, langs: 'eng+ara', max_pages: 20, max_mb: 25, batch: 20, dpi: 200 });
    expect(st0.body.ocr_pending).toBeGreaterThanOrEqual(2);
    // rights and guards
    expect((await namesOnly.api.call('put', '/admin/document-search-index/ocr', { enabled: true, reason: 'turn it on' }, { 'If-Match': '"0"' })).status).toBe(403);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, reason: 'turn it on' })).status).toBe(428);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, reason: 'turn it on' }, { 'If-Match': '"9"' })).status).toBe(412);
    // validation: an empty patch, an unknown field, bad languages, out-of-range limits
    expect((await admin.api.call('put', '/admin/document-search-index/ocr', { reason: 'nothing in it' }, { 'If-Match': '"0"' })).status).toBe(422);
    const bad = await admin.api.call('put', '/admin/document-search-index/ocr', { langs: 'ENGLISH!', max_pages: 0, max_mb: 101, batch: 21, dpi: 99, nope: 1, reason: 'bad values' }, { 'If-Match': '"0"' });
    expect(bad.status).toBe(422);
    const codes = bad.body.errors.map((e: { code: string; path: string }) => `${e.path}:${e.code}`).sort();
    expect(codes).toEqual(['/batch:out_of_range', '/dpi:out_of_range', '/langs:invalid', '/max_mb:out_of_range', '/max_pages:out_of_range', '/nope:unknown_field']);
    // off means the pass does not read a file at all
    ocrWorkerFactorySet(async () => ({ recognize: async () => `OCR text ${U}`, terminate: async () => undefined }));
    const svc = app.get(DocumentTextService);
    expect(await svc.ocrBatch()).toEqual({ done: 0, none: 0 });
    const stillOff = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [s.imgEmpty]);
    expect(stillOff.rows[0]).toMatchObject({ status: 'empty', ocr_at: null });
    // turn it on with limits: audited, version steps
    const on = await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, max_mb: 30, dpi: 150, reason: 'read scanned pages' }, { 'If-Match': '"0"' });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, version: 1, max_mb: 30, dpi: 150, langs: 'eng+ara', max_pages: 20, batch: 20 });
    expect(on.headers.etag).toBe('"1"');
    expect((await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, max_mb: 30, dpi: 150, reason: 'again' }, { 'If-Match': '"1"' })).status).toBe(409);
    const audit = await db.query(`SELECT action, entity_id, after ->> 'enabled' AS on, after ->> 'dpi' AS dpi FROM audit_log WHERE action = 'document_ocr_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ action: 'document_ocr_update', entity_id: 'documents.ocr', on: 'true', dpi: '150' });
    // the pass: the pending image is read once (stub worker) and marked ocr, the done image is left alone
    const res = await svc.ocrBatch();
    expect(res.none).toBe(0);
    expect(res.done).toBeGreaterThanOrEqual(1);
    const done = await db.query(`SELECT status, text_norm, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.imgEmpty]);
    expect(done.rows[0]).toMatchObject({ status: 'ocr', text_norm: `ocr text ${U}`, stamped: true });
    // the scanned PDF: its pages were rendered and read by the same worker
    const pdf = await db.query(`SELECT status, text_norm, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.pdfEmpty]);
    expect(pdf.rows[0]).toMatchObject({ status: 'ocr', text_norm: `ocr text ${U}`, stamped: true });
    // a file the worker reads nothing from is marked ocr_none and not retried
    ocrWorkerFactorySet(async () => ({ recognize: async () => '', terminate: async () => undefined }));
    const late0 = await s.addImage();
    const res2 = await svc.ocrBatch();
    expect(res2.none).toBeGreaterThanOrEqual(1);
    const noneRow = await db.query(`SELECT status, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [late0]);
    expect(noneRow.rows[0]).toMatchObject({ status: 'ocr_none', stamped: true });
    ocrWorkerFactorySet(async () => ({ recognize: async () => `OCR text ${U}`, terminate: async () => undefined }));
    // the found text joins the search index status answer
    const st1 = await admin.api.call('get', '/admin/document-search-index');
    expect(st1.body.ocr_settings).toMatchObject({ enabled: true, version: 1 });
    expect(st1.body.ocr).toBeGreaterThanOrEqual(1);
    expect(st1.body.ocr_none).toBeGreaterThanOrEqual(1);
    // off again: a new pending image is not read
    const off = await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: false, reason: 'back to default' }, { 'If-Match': '"1"' });
    expect(off.status).toBe(200);
    const late = await s.addImage();
    expect(await svc.ocrBatch()).toEqual({ done: 0, none: 0 });
    const untouched = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [late]);
    expect(untouched.rows[0]).toMatchObject({ status: 'unsupported', ocr_at: null });
  });

  it('an old documents.ocr_enabled switch is carried over by the migration shape, and the retired boolean door is gone', async () => {
    await db.query(`DELETE FROM settings WHERE key IN ('documents.ocr', 'documents.ocr_enabled')`);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('documents.ocr_enabled', '{"version": 7, "enabled": true}', now())`);
    // the carry-over of migration 5068, replayed by hand (the migration itself ran before this suite's schema existed)
    await db.query(`INSERT INTO settings (key, value, description, updated_by, updated_at)
      SELECT 'documents.ocr', jsonb_build_object('version', 1, 'enabled', coalesce((s.value ->> 'enabled')::boolean, false)), 'carry-over test', s.updated_by, now()
      FROM settings s WHERE s.key = 'documents.ocr_enabled' ON CONFLICT (key) DO NOTHING`);
    await db.query(`DELETE FROM settings WHERE key = 'documents.ocr_enabled'`);
    const cfg = await db.query(`SELECT document_ocr_config() AS j`);
    expect(cfg.rows[0].j).toMatchObject({ enabled: true, version: 1, langs: 'eng+ara', max_mb: 25 });
    await expect(db.query(`SELECT admin_save_document_ocr(true, 'old door', 1)`)).rejects.toThrow();
    await db.query(`DELETE FROM settings WHERE key = 'documents.ocr'`);
  });

  it('a worker that cannot load its language data logs a System Log error and leaves the rows pending (no crash)', async () => {
    const s = await seedFiles();
    const img = await s.addImage();
    const st = await admin.api.call('get', '/admin/document-search-index');
    const on = await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: true, reason: 'on for the failure path' }, { 'If-Match': `"${st.body.ocr_settings.version}"` });
    expect(on.status).toBe(200);
    ocrWorkerFactorySet(async () => { throw new Error('traineddata missing'); });
    const svc = app.get(DocumentTextService);
    await expect(svc.ocrBatch()).resolves.toEqual({ done: 0, none: 0 });
    const row = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [img]);
    expect(row.rows[0]).toMatchObject({ status: 'unsupported', ocr_at: null });
    const logged = await db.query(`SELECT level, message FROM system_log WHERE message ILIKE 'OCR pass skipped%' ORDER BY id DESC LIMIT 1`);
    expect(logged.rows[0]?.level).toBe('error');
    // restore the default for the next suite
    const st2 = await admin.api.call('get', '/admin/document-search-index');
    await admin.api.call('put', '/admin/document-search-index/ocr', { enabled: false, reason: 'restore default' }, { 'If-Match': `"${st2.body.ocr_settings.version}"` });
  });
});
