import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG, docFlow, slotOf, upload } from './doc-helpers';

/** A valid one-page PDF without a text layer (a scan): the renderer accepts it, the text extractor finds nothing. */
const SCANNED_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
import { beginAs, startApp, superDbDocs } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
// Loaded after the helpers on purpose: a direct import of the service first changes the module evaluation order and breaks the registers/sites dependency cycle.
import { DocumentTextService } from '../src/documents/document-text.service';
import { ocrWorkerFactoryReset, ocrWorkerFactorySet } from '../src/documents/ocr-extract';
import { scanConfigFingerprint } from '../src/documents/scan-connectors.rules';

/** The second half of N-090 (migration 0892, contract 0.15.892): OCR of scanned image files behind the System Admin switch documents.ocr_enabled. Runs on the documents database (the seeded document slots live there, as in documents.test.ts). */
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
  // Package 30: OCR runs only through the Settings connector with a passed
  // Test fingerprint; seed that exact tested configuration.
  const cfg = {
    enabled: false, clamav_enabled: false, clamd_host: '127.0.0.1', clamd_port: 3310, timeout_ms: 10000,
    ocr_enabled: true, languages: ['ara', 'eng'], scan_failure: 'fail_closed',
    conflict_policy: 'infected_wins', max_attempts: 5, page_size: 20,
    test_fingerprint: null, test_ok: false, tested_at: null,
  };
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('documents.scan_connectors', $1::jsonb, 'ocr test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(cfg)]);
  await db.query('BEGIN');
  await db.query(`SELECT set_config('app.scan_test_record', '1', true)`);
  await db.query(
    `UPDATE settings SET value = value || jsonb_build_object('enabled', true, 'test_ok', true, 'test_fingerprint', $1::text)
      WHERE key = 'documents.scan_connectors'`,
    [scanConfigFingerprint(cfg)]);
  await db.query('COMMIT');
});
afterAll(async () => {
  ocrWorkerFactoryReset();
  await db.query(`DELETE FROM settings WHERE key = 'documents.ocr_enabled'`);
  await db.query(`UPDATE settings SET value = value || '{"enabled":false,"ocr_enabled":false,"test_ok":false}'::jsonb WHERE key = 'documents.scan_connectors'`);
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
    // Item 252: an unscanned upload is quarantined; mark these seeded files
    // clean-scan, as a passed scanner verdict would.
    const key = await db.query(`SELECT storage_key FROM document_files WHERE id = $1`, [r.body.id]);
    await db.query(`SELECT storage_meta_set_scan($1::text, 'clean'::text)`, [key.rows[0].storage_key]);
    if (status !== null) {
      await db.query(`INSERT INTO document_texts (file_id, slot_id, status) VALUES ($1, $2, $3)`, [r.body.id, slot.id, status]);
    }
    return r.body.id as string;
  };
  const imgUnsupported = await up(PNG, `scan-${U}-a.png`, 'image/png', 'unsupported');
  const imgEmpty = await up(PNG, `scan-${U}-b.png`, 'image/png', 'empty');
  const imgDone = await up(PNG, `scan-${U}-c.png`, 'image/png', 'done');
  const pdfEmpty = await up(SCANNED_PDF, `scan-${U}.pdf`, 'application/pdf', 'empty');
  const addImage = () => up(PNG, `scan-${U}-${randomUUID().slice(0, 4)}.png`, 'image/png', 'unsupported');
  return { slot, imgUnsupported, imgEmpty, imgDone, pdfEmpty, addImage };
}

describe('document_ocr_pending and document_ocr_put (migration 0892)', () => {
  it('selects only clean-scan image files with an unsupported or empty text row never OCRed, and the writer stamps the attempt', async () => {
    const s = await seedFiles();
    // 9428: both doors refuse a call outside a background job (signed context via = 'job')
    await expect(db.query(`SELECT * FROM document_ocr_pending(5)`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query(`SELECT document_ocr_put($1::uuid, 'done', 'x')`, [s.imgEmpty])).rejects.toMatchObject({ code: '42501' });
    // 9428 names the job document_text (the family-G gate of 9464 agrees, so merge order does not matter): document_ocr no longer opens the doors
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'document_ocr' });
    await expect(db.query(`SELECT * FROM document_ocr_pending(5)`)).rejects.toMatchObject({ code: '42501' });
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'document_text' });
    const pending = await db.query(`SELECT file_id::text AS id FROM document_ocr_pending(200)`);
    const ids = pending.rows.map((r: { id: string }) => r.id);
    expect(ids).toContain(s.imgUnsupported);
    expect(ids).toContain(s.imgEmpty);
    expect(ids).not.toContain(s.imgDone);       // a text row that already has text is never re-read
    expect(ids).toContain(s.pdfEmpty);          // a PDF without a text layer (a scan) is read through page rendering
    // the writer: normalised text, counts, the attempt stamp; a bad status and an unknown file are refused
    await db.query(`SELECT document_ocr_put($1::uuid, 'done', $2::text)`, [s.imgUnsupported, `Scanned tower note ${U}`]);
    const row = await db.query(`SELECT status, text_norm, chars, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.imgUnsupported]);
    expect(row.rows[0]).toMatchObject({ status: 'done', text_norm: `scanned tower note ${U}`, stamped: true });
    expect(row.rows[0].chars).toBe(`scanned tower note ${U}`.length);
    const pendingAfter = await db.query(`SELECT count(*)::int AS n FROM document_ocr_pending(200) WHERE file_id = $1`, [s.imgUnsupported]);
    expect(pendingAfter.rows[0].n).toBe(0);     // ocr_at marks the attempt: never read twice
    await db.query('COMMIT');
    for (const [args, re] of [[[s.imgEmpty, 'failed', ''], /bad status/], [[randomUUID(), 'done', 'x'], /unknown file/]] as const) {
      await db.query('BEGIN');
      await beginAs(db, null, { via: 'job', jobName: 'document_text' });
      await expect(db.query(`SELECT document_ocr_put($1::uuid, $2::text, $3::text)`, [...args])).rejects.toThrow(re);
      await db.query('ROLLBACK');
    }
  });
});

describe('the OCR switch and the background pass (0.15.892)', () => {
  it('PUT ocr-enabled is System Admin only, audited, with a reason and If-Match; the pass reads pending images only when on', async () => {
    const s = await seedFiles();
    const st0 = await admin.api.call('get', '/admin/document-search-index');
    expect(st0.status).toBe(200);
    expect(st0.body).toMatchObject({ ocr_enabled: false, ocr_version: 0 });
    expect(st0.body.ocr_pending).toBeGreaterThanOrEqual(2);
    // rights and guards
    expect((await namesOnly.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'turn it on' }, { 'If-Match': '"0"' })).status).toBe(403);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'turn it on' })).status).toBe(428);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'turn it on' }, { 'If-Match': '"9"' })).status).toBe(412);
    // off means the pass does not read a file at all
    ocrWorkerFactorySet(async () => ({ recognize: async () => `OCR text ${U}`, terminate: async () => undefined }));
    const svc = app.get(DocumentTextService);
    expect(await svc.ocrBatch(50)).toEqual({ done: 0, failed: 0 });
    const stillOff = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [s.imgEmpty]);
    expect(stillOff.rows[0]).toMatchObject({ status: 'empty', ocr_at: null });
    // turn it on: audited, version steps
    const on = await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'read scanned pages' }, { 'If-Match': '"0"' });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, version: 1 });
    expect(on.headers.etag).toBe('"1"');
    expect((await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'again' }, { 'If-Match': '"1"' })).status).toBe(409);
    const audit = await db.query(`SELECT action, entity_id, after ->> 'enabled' AS on FROM audit_log WHERE action = 'document_ocr_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ action: 'document_ocr_update', entity_id: 'documents.ocr_enabled', on: 'true' });
    // the pass: the pending image is read once (stub worker), the PDF and the done image are left alone
    const res = await svc.ocrBatch(50);
    expect(res.failed).toBe(0);
    expect(res.done).toBeGreaterThanOrEqual(1);
    const done = await db.query(`SELECT status, text_norm, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.imgEmpty]);
    expect(done.rows[0]).toMatchObject({ status: 'done', text_norm: `ocr text ${U}`, stamped: true });
    // the scanned PDF: its pages were rendered and read by the same worker
    const pdf = await db.query(`SELECT status, text_norm, ocr_at IS NOT NULL AS stamped FROM document_texts WHERE file_id = $1`, [s.pdfEmpty]);
    expect(pdf.rows[0]).toMatchObject({ status: 'done', text_norm: `ocr text ${U}`, stamped: true });
    // the found text joins the search index status answer
    const st1 = await admin.api.call('get', '/admin/document-search-index');
    expect(st1.body).toMatchObject({ ocr_enabled: true, ocr_version: 1 });
    expect(st1.body.ocr_done).toBeGreaterThanOrEqual(1);
    // off again: a new pending image is not read
    const off = await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: false, reason: 'back to default' }, { 'If-Match': '"1"' });
    expect(off.status).toBe(200);
    const late = await s.addImage();
    expect(await svc.ocrBatch(50)).toEqual({ done: 0, failed: 0 });
    const untouched = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [late]);
    expect(untouched.rows[0]).toMatchObject({ status: 'unsupported', ocr_at: null });
  });

  it('a worker that cannot load its language data logs a System Log error and leaves the rows pending (no crash)', async () => {
    const s = await seedFiles();
    const img = await s.addImage();
    const st = await admin.api.call('get', '/admin/document-search-index');
    const on = await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'on for the failure path' }, { 'If-Match': `"${st.body.ocr_version}"` });
    expect(on.status).toBe(200);
    ocrWorkerFactorySet(async () => { throw new Error('traineddata missing'); });
    const svc = app.get(DocumentTextService);
    await expect(svc.ocrBatch(50)).resolves.toEqual({ done: 0, failed: 0 });
    const row = await db.query(`SELECT status, ocr_at FROM document_texts WHERE file_id = $1`, [img]);
    expect(row.rows[0]).toMatchObject({ status: 'unsupported', ocr_at: null });
    const logged = await db.query(`SELECT level, message FROM system_log WHERE message ILIKE 'OCR pass skipped%' ORDER BY id DESC LIMIT 1`);
    expect(logged.rows[0]?.level).toBe('error');
    // restore the default for the next suite
    const st2 = await admin.api.call('get', '/admin/document-search-index');
    await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: false, reason: 'restore default' }, { 'If-Match': `"${st2.body.ocr_version}"` });
  });
});
