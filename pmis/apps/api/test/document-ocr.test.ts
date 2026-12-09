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
import { ocrKindOf, ocrLangsFrom, ocrWorkerFactoryReset, ocrWorkerFactorySet, withTimeout } from '../src/documents/ocr-extract';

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
});
afterAll(async () => {
  ocrWorkerFactoryReset();
  await db.query(`DELETE FROM settings WHERE key IN ('documents.ocr_enabled', 'documents.ocr_options')`);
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
  const addImage = () => up(PNG, `scan-${U}-${randomUUID().slice(0, 4)}.png`, 'image/png', 'unsupported');
  return { slot, imgUnsupported, imgEmpty, imgDone, pdfEmpty, addImage };
}

// migration 1471: the config door answers a signed-in session or the signed context of the OCR job, so these reads run as that job
const asOcrJob = async (sql: string, params: unknown[] = []) => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { via: 'job', jobName: 'document_ocr' });
    return await db.query(sql, params);
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('document_ocr_config needs an actor or the OCR job context (1471)', () => {
  it('refuses a call with no actor and no job context, and another job name; answers the OCR job', async () => {
    for (const over of [{}, { via: 'job' as const, jobName: 'other_job' }]) {
      await db.query('BEGIN');
      try {
        await beginAs(db, null, over);
        await expect(db.query(`SELECT document_ocr_config()`)).rejects.toMatchObject({ code: '42501' });
      } finally {
        await db.query('ROLLBACK');
      }
    }
    const r = await asOcrJob(`SELECT document_ocr_config() AS c`);
    expect(typeof (r.rows[0].c as { enabled: boolean }).enabled).toBe('boolean');
  });
});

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
    const pendingAfter = await db.query(`SELECT count(*)::int AS n FROM document_ocr_pending(200) WHERE file_id = $1`, [s.imgUnsupported]); // 9428: the door opens only for the document_text job - this transaction already carries that context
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

describe('the OCR options (migration 1471, contract 0.15.1471)', () => {
  it('kind detection reads pdf and raster images by type or name, and never svg, gif or webp', () => {
    expect(ocrKindOf('a.pdf', 'application/octet-stream')).toBe('pdf');
    expect(ocrKindOf('a.bin', 'application/pdf')).toBe('pdf');
    expect(ocrKindOf('a.PNG', 'application/octet-stream')).toBe('image');
    expect(ocrKindOf('a.jpg', 'image/jpeg')).toBe('image');
    expect(ocrKindOf('a.svg', 'image/svg+xml')).toBeNull();
    expect(ocrKindOf('a.gif', 'image/gif')).toBeNull();
    expect(ocrKindOf('a.webp', 'image/webp')).toBeNull();
    expect(ocrKindOf('a.txt', 'text/plain')).toBeNull();
    expect(ocrLangsFrom('eng')).toEqual(['eng']);
    expect(ocrLangsFrom('ara+eng')).toEqual(['ara', 'eng']);
    expect(ocrLangsFrom('xx')).toEqual(['eng', 'ara']);
  });

  it('a recognize call that runs too long is given up', async () => {
    await expect(withTimeout(new Promise<string>(() => undefined), 20)).rejects.toMatchObject({ name: 'OcrTimeout' });
    await expect(withTimeout(Promise.resolve('ok'), 20)).resolves.toBe('ok');
  });

  it('PUT ocr-options is System Admin only, validated, audited, with If-Match on its own counter; the switch keeps the options', async () => {
    const st0 = await admin.api.call('get', '/admin/document-search-index');
    expect(st0.body.ocr_options).toEqual({ langs: 'ara+eng', max_pages: 20, max_mb: 15, batch: 20 });
    const v0 = st0.body.ocr_options_version as number;
    const put = (body: unknown, v: number | null) => admin.api.call('put', '/admin/document-search-index/ocr-options', body, v === null ? {} : { 'If-Match': `"${v}"` });
    expect((await namesOnly.api.call('put', '/admin/document-search-index/ocr-options', { max_pages: 5, reason: 'fewer pages' }, { 'If-Match': `"${v0}"` })).status).toBe(403);
    expect((await put({ max_pages: 5, reason: 'fewer pages' }, null)).status).toBe(428);
    expect((await put({ max_pages: 5, reason: 'x' }, v0)).status).toBe(422);
    expect((await put({ reason: 'nothing to send' }, v0)).status).toBe(422);
    expect((await put({ max_pages: 101, reason: 'too many pages' }, v0)).status).toBe(422);
    expect((await put({ max_mb: 0, reason: 'too small file' }, v0)).status).toBe(422);
    expect((await put({ batch: 21, reason: 'too many files' }, v0)).status).toBe(422);
    expect((await put({ langs: 'fra', reason: 'unknown language' }, v0)).status).toBe(422);
    expect((await put({ max_pages: 5, extra: 1, reason: 'unknown field' }, v0)).status).toBe(422);
    expect((await put({ max_pages: 5, reason: 'fewer pages' }, v0 + 9)).status).toBe(412);
    const ok = await put({ max_pages: 5, max_mb: 2, batch: 3, langs: 'eng', reason: 'smaller passes' }, v0);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ langs: 'eng', max_pages: 5, max_mb: 2, batch: 3, version: v0 + 1 });
    expect(ok.headers.etag).toBe(`"${v0 + 1}"`);
    expect((await put({ max_pages: 5, reason: 'same again' }, v0 + 1)).status).toBe(409);
    const audit = await db.query(`SELECT action, entity_id FROM audit_log WHERE action = 'document_ocr_options_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ action: 'document_ocr_options_update', entity_id: 'documents.ocr_options' });
    // the switch does not drop the options, and the version of the switch is its own
    const st1 = await admin.api.call('get', '/admin/document-search-index');
    const on = await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: true, reason: 'read with limits' }, { 'If-Match': `"${st1.body.ocr_version}"` });
    expect(on.status).toBe(200);
    const st2 = await admin.api.call('get', '/admin/document-search-index');
    expect(st2.body).toMatchObject({ ocr_enabled: true, ocr_options: { langs: 'eng', max_pages: 5, max_mb: 2, batch: 3 }, ocr_options_version: v0 + 1 });
    // the pass uses them: the batch size and the languages reach the worker, files over the size cap are not selected
    const s = await seedFiles();
    const seenLangs: (string[] | undefined)[] = [];
    ocrWorkerFactorySet(async (langs) => { seenLangs.push(langs); return { recognize: async () => `limited ${U}`, terminate: async () => undefined }; });
    const svc = app.get(DocumentTextService);
    const r = await svc.ocrBatch();
    expect(r.done).toBeLessThanOrEqual(3);          // batch = 3
    expect(seenLangs[0]).toEqual(['eng']);
    await db.query(`UPDATE document_files SET size_bytes = 3 * 1024 * 1024 WHERE id = $1`, [s.imgDone]);
    await db.query(`UPDATE document_texts SET status = 'unsupported' WHERE file_id = $1`, [s.imgDone]);
    const capped = await asOcrJob(`SELECT count(*)::int AS n FROM document_ocr_pending(200) WHERE file_id = $1`, [s.imgDone]);
    expect(capped.rows[0].n).toBe(0);               // over max_mb = 2
    // a file already stamped is never read again, even when its status is empty
    const done = await asOcrJob(`SELECT count(*)::int AS n FROM document_ocr_pending(200) p JOIN document_texts t ON t.file_id = p.file_id WHERE t.ocr_at IS NOT NULL`);
    expect(done.rows[0].n).toBe(0);
    // restore the defaults for the next suite
    const st3 = await admin.api.call('get', '/admin/document-search-index');
    await put({ langs: 'ara+eng', max_pages: 20, max_mb: 15, batch: 20, reason: 'restore defaults' }, st3.body.ocr_options_version);
    await admin.api.call('put', '/admin/document-search-index/ocr-enabled', { enabled: false, reason: 'restore default' }, { 'If-Match': `"${st3.body.ocr_version}"` });
  });
});
