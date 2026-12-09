import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, beginAs, startApp, superDbDocs } from './helpers';
import { DOC_GRANTS, PDF, PNG, docFlow, slots, submit, upload } from './doc-helpers';
import { actor } from './wf-helpers';

/** Q-02: per-photo QC review. A photo placement with review_required on task A2; the flow runs on the docs database. */
let app: NestExpressApplication;
let db: PgClient;
let CODE: string;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  const { api } = await adminApi(app, db);
  CODE = `TPQC${Date.now() % 100000}`;
  const c = await api.call('post', '/document-library', { code: CODE, kind: 'photo', name_en: 'QC photo', placements: [{ target: 'task', ref: 'A2' }], formats: ['png'], mandatory: false, max_size_mb: 5, min_files: 1, max_files: null,
    photo_rules: { review_required: true }, reason: 'test setup' });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const p = await api.call('post', `/document-library/${c.body.id}/publish`, { reason: 'test setup', effective_from: '2026-01-01', apply_to: 'new_only' }, { 'If-Match': String(c.headers.etag) });
  expect(p.status).toBe(200);
});
afterAll(async () => { await db.end(); await app.close(); });

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


const photoSlot = async (api: Parameters<typeof slots>[0], task: string) => (await slots(api, task)).find((s) => s.doc_code === CODE)!;
const ready = async () => {
  const f = await docFlow(app, db, 'A2');
  const a2 = (await slots(f.e.api, f.taskId)).find((s) => s.doc_code === 'A2')!;
  expect((await upload(f.e.api, f.taskId, a2.id, PDF, 'a.pdf')).status).toBe(201);
  const ps = await photoSlot(f.e.api, f.taskId);
  const up = await upload(f.e.api, f.taskId, ps.id, PNG, 'p1.png', { type: 'image/png' });
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  const up2 = await upload(f.e.api, f.taskId, ps.id, PNG, 'p2.png', { type: 'image/png' });
  expect(up2.status).toBe(201);
  expect((await submit(f.e, f.taskId)).status).toBe(200);
  return { f, slotId: ps.id, p1: up.body.id as string, p2: up2.body.id as string };
};

describe('per-photo QC review', () => {
  it('holds the approval at the API and at the database until every photo is accepted', async () => {
    const { f, slotId, p1, p2 } = await ready();
    expect((await photoSlot(f.e.api, f.taskId)).status).toBe('in_review');
    expect((await photoSlot(f.e.api, f.taskId)).can_upload).toBe(false);
    const tv = (await f.a.api.call('get', `/tasks/${f.taskId}`)).body;
    expect((await f.a.api.call('post', `/tasks/${f.taskId}/approve`, {}, { 'If-Match': `"${tv.version}"` })).status).toBe(409);
    await expect(db.query(`UPDATE task_instances SET state = 'approved', current_level = 2 WHERE id = $1`, [f.taskId])).rejects.toThrow();
    const ok = await f.a.api.call('post', `/tasks/${f.taskId}/slots/${slotId}/photo-review`, { decisions: [{ file_id: p1, decision: 'accept' }, { file_id: p2, decision: 'accept' }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const tv2 = (await f.a.api.call('get', `/tasks/${f.taskId}`)).body;
    const done = await f.a.api.call('post', `/tasks/${f.taskId}/approve`, {}, { 'If-Match': `"${tv2.version}"` });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
  });

  it('a rejection needs a reason, keeps the file as a version, reopens only that slot and notifies the uploader', async () => {
    const { f, slotId, p1, p2 } = await ready();
    const noReason = await f.a.api.call('post', `/tasks/${f.taskId}/slots/${slotId}/photo-review`, { decisions: [{ file_id: p1, decision: 'reject' }] });
    expect(noReason.status).toBe(422);
    const r = await f.a.api.call('post', `/tasks/${f.taskId}/slots/${slotId}/photo-review`, { decisions: [{ file_id: p1, decision: 'reject', reason: 'Blurred' }, { file_id: p2, decision: 'accept' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ accepted: 1, rejected: 1, returned: true });
    const s = await photoSlot(f.e.api, f.taskId);
    expect(s).toMatchObject({ status: 'rejected', can_upload: true, photo_review: 'rejected' });
    const rejected = s.files.find((x) => x.id === p1) as unknown as { is_current: boolean; qc_status: string; qc_reason: string };
    expect(rejected).toMatchObject({ is_current: false, qc_status: 'rejected', qc_reason: 'Blurred' });
    const rows = (await db.query(`SELECT qc_status, qc_reason, qc_by IS NOT NULL AS by, qc_at IS NOT NULL AS at FROM document_files WHERE id = $1`, [p1])).rows;
    expect(rows[0]).toMatchObject({ qc_status: 'rejected', qc_reason: 'Blurred', by: true, at: true });
    const n = (await db.query(`SELECT link FROM notifications WHERE user_id = $1 AND kind = 'photo_rejected' AND task_id = $2`, [f.e.user.id, f.taskId])).rows;
    expect(n).toHaveLength(1);
    expect(String(n[0]!.link)).toContain(slotId);
    // the accepted photo is locked; the replacement goes into the same slot
    await expect(db.query(`UPDATE document_files SET is_current = false WHERE id = $1`, [p2])).rejects.toThrow();
    expect((await upload(f.e.api, f.taskId, slotId, PNG, 'p3.png', { type: 'image/png' })).status).toBe(201);
    expect((await photoSlot(f.e.api, f.taskId)).status).toBe('uploaded');
  });

  it('the queue shows a slot only to the holder of its level inside its region', async () => {
    const { f, slotId } = await ready();
    const mine = await f.a.api.call('get', '/photo-qc/queue');
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((x: { slot_id: string }) => x.slot_id)).toContain(slotId);
    expect((await f.e.api.call('get', '/photo-qc/queue')).body.items.map((x: { slot_id: string }) => x.slot_id)).not.toContain(slotId);
    const other = await actor(app, db, { level: 'approve', regions: [6], grants: DOC_GRANTS, stepUp: true });
    expect((await other.api.call('get', '/photo-qc/queue')).body.items.map((x: { slot_id: string }) => x.slot_id)).not.toContain(slotId);
  });

  it('the switch off changes nothing: a plain photo type never blocks', async () => {
    const f = await docFlow(app, db, 'A2');
    const ids = (await asJob(() => db.query(`SELECT doc_photo_qc_open($1) AS n`, [f.taskId]))).rows;
    expect(ids[0]!.n).toBe(0);
  });
});
