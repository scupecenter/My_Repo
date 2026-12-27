import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StorageService } from '../src/documents/storage.service';
import { loadSharp } from '../src/common/thumbs';
import { notificationSettingsLock, releaseNotificationSettingsLock, superDb, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Migration 4266 (FT-13): image/PDF proofing. A pin on a stored image or PDF becomes an actionable subtask (a checklist
 * item on the linked task), with approval rounds: approve closes the pin, request changes or reject opens the next round.
 */
let app: NestExpressApplication;
let db: PgClient;
let settingsLock: PgClient;
let admin: Actor;
let reviewer: Actor;
let other: Actor;
let nobody: Actor;
let outsider: Actor;
let png = Buffer.alloc(0);
const ids: Record<string, string> = {};

async function putImage(): Promise<string> {
  const k = `docs/2026/11/${randomUUID()}`;
  await app.get(StorageService).store.putGenerated(k, png);
  return k;
}

beforeAll(async () => {
  // The decision notice below is kind 'system', which the notification policy gate governs
  // (sla types): a parallel notification suite holding notifications.policy enabled=false
  // suppresses the insert (RETURN NULL) while decide still answers 200. Serialise with those
  // suites on the shared settings lock (see helpers) for the whole file.
  settingsLock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  const sharp = await loadSharp();
  if (!sharp) throw new Error('sharp is required for this suite');
  png = await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer();
  admin = await plainAdmin(app, db);
  reviewer = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('library', 'view'), ...G('quality', 'view'), ...G('sites.documents', 'view', 'download_documents')], regions: [5], modules: null });
  other = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('library', 'view')], regions: [5], modules: null });
  nobody = await actor(app, db, { level: 'view', grants: G('approvals', 'view'), regions: [5], modules: null });
  outsider = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('library', 'view')], regions: [6], modules: null });

  const site = await makeSite(db, 5);
  ids.site = site.id;
  ids.task = await makeTask(db, site, 'A1', 'open');
  const dt = await db.query(`INSERT INTO document_types (code, name_en, kind, updated_at) VALUES ($1, 'Proof photo', 'photo', now()) RETURNING id`, [`PF_${randomUUID().slice(0, 6).toUpperCase()}`]);
  const slot = await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id) VALUES ($1, 5, $2) RETURNING id`, [site.id, dt.rows[0].id]);
  const file = await db.query(
    `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, ext, size_bytes, sha256, uploaded_by, is_current)
     VALUES ($1, gen_random_uuid(), 'photo.png', 'photo.png', $2, 'image/png', 'png', $3, $4, $5, true) RETURNING id`,
    [slot.rows[0].id, await putImage(), png.length, 'a'.repeat(64), admin.user.id],
  );
  ids.file = file.rows[0].id;
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'Proof snag') RETURNING id`, [`PS${randomUUID().slice(0, 5).toUpperCase()}`]);
  const sg = await db.query(`INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by) VALUES ($1, 5, $2, 'TE', 'crack', $3) RETURNING id`, [site.id, st.rows[0].id, admin.user.id]);
  const ph = await db.query(
    `INSERT INTO snag_photos (snag_id, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1, $2, 'image/png', $3, $4, $5) RETURNING id`,
    [sg.rows[0].id, await putImage(), png.length, 'b'.repeat(64), admin.user.id],
  );
  ids.photo = ph.rows[0].id;
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770202)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770202)');
});
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseNotificationSettingsLock(settingsLock);
});

const PATH = '/media/annotations';
const PIN = (over: Record<string, unknown> = {}) => ({
  media_kind: 'document_file', media_id: ids.file, page_no: 1, x: 0.25, y: 0.75, body: 'Crack here', ...over,
});

describe('media annotations (4266)', () => {
  it('pins feedback on a stored photo and lists it', async () => {
    const r = await reviewer.api.call('post', PATH, PIN());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ media_kind: 'document_file', media_id: ids.file, status: 'open', round: 1, region_id: 5 });
    const list = await reviewer.api.call('get', `${PATH}?media_kind=document_file&media_id=${ids.file}`);
    expect(list.status).toBe(200);
    expect(list.body.items.some((x: { id: string }) => x.id === r.body.id)).toBe(true);
  });

  it('pins on a snag photo too, and refuses media nobody may see', async () => {
    const r = await reviewer.api.call('post', PATH, PIN({ media_kind: 'snag_photo', media_id: ids.photo }));
    expect(r.status).toBe(201);
    expect((await nobody.api.call('post', PATH, PIN())).status).toBe(403);
    expect((await nobody.api.call('get', `${PATH}?media_kind=document_file&media_id=${ids.file}`)).status).toBe(403);
  });

  it('refuses pins outside the image, on unknown media, and on video', async () => {
    expect((await reviewer.api.call('post', PATH, PIN({ x: 1.5 }))).status).toBe(422);
    expect((await reviewer.api.call('post', PATH, PIN({ media_id: randomUUID() }))).status).toBe(404);
    const video = await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, ext, size_bytes, sha256, uploaded_by, is_current)
       VALUES ((SELECT id FROM document_slots WHERE site_id = $1 LIMIT 1), gen_random_uuid(), 'clip.mp4', 'clip.mp4', $2, 'video/mp4', 'mp4', 10, $3, $4, true) RETURNING id`,
      [ids.site, await putImage(), 'c'.repeat(64), admin.user.id],
    );
    expect((await reviewer.api.call('post', PATH, PIN({ media_id: video.rows[0].id }))).status).toBe(422);
  });

  it('turns a pin into a checklist item on the linked task', async () => {
    const r = await admin.api.call('post', PATH, PIN({ task_id: ids.task, body: 'Fix the crack' }));
    expect(r.status).toBe(201);
    expect(r.body.task_id).toBe(ids.task);
    expect(r.body.checklist_item_id).toBeTruthy();
    const items = await admin.api.call('get', `/tasks/${ids.task}/checklist`);
    expect(items.body.items.some((x: { id: string }) => x.id === r.body.checklist_item_id)).toBe(true);
    const plain = await reviewer.api.call('post', PATH, PIN({ body: 'Later task' }));
    const linked = await admin.api.call('post', `${PATH}/${plain.body.id}/link-task`, { task_id: ids.task });
    expect(linked.status).toBe(200);
    expect(linked.body.checklist_item_id).toBeTruthy();
    expect((await admin.api.call('post', `${PATH}/${plain.body.id}/link-task`, { task_id: ids.task })).status).toBe(409);
  });

  it('runs approval rounds: approve closes, request changes opens the next round', async () => {
    const r = await reviewer.api.call('post', PATH, PIN({ body: 'Check the weld' }));
    const id = r.body.id as string;
    const asked = await reviewer.api.call('post', `${PATH}/${id}/decide`, { decision: 'request_changes', note: 'Photo is unclear' });
    expect(asked.status).toBe(200);
    expect(asked.body).toMatchObject({ status: 'open', round: 2 });
    const got = await reviewer.api.call('get', `${PATH}/${id}`);
    expect(got.body.rounds).toHaveLength(1);
    expect(got.body.rounds[0]).toMatchObject({ round: 1, decision: 'request_changes', note: 'Photo is unclear' });
    const ok = await reviewer.api.call('post', `${PATH}/${id}/decide`, { decision: 'approve' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'approved', round: 2 });
    expect((await reviewer.api.call('post', `${PATH}/${id}/decide`, { decision: 'approve' })).status).toBe(409);
    expect((await reviewer.api.call('post', `${PATH}/${id}/resolve`, { resolved: false })).status).toBe(409);
    const rej = await reviewer.api.call('post', PATH, PIN({ body: 'Wrong photo' }));
    const rejected = await reviewer.api.call('post', `${PATH}/${rej.body.id}/decide`, { decision: 'reject', note: 'Not this site' });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'open', round: 2 });
  });

  it('hides a pin from another region on every door, and tells the author the decision', async () => {
    const r = await reviewer.api.call('post', PATH, PIN({ body: 'Region five only' }));
    expect(r.status).toBe(201);
    expect((await outsider.api.call('get', `${PATH}/${r.body.id}`)).status).toBe(404);
    expect((await outsider.api.call('post', `${PATH}/${r.body.id}/decide`, { decision: 'approve' })).status).toBe(404);
    expect((await outsider.api.call('post', `${PATH}/${r.body.id}/resolve`, { resolved: true })).status).toBe(404);
    expect((await outsider.api.call('post', `${PATH}/${r.body.id}/link-task`, { task_id: ids.task })).status).toBe(404);
    const decided = await admin.api.call('post', `${PATH}/${r.body.id}/decide`, { decision: 'request_changes', note: 'Sharper photo, please' });
    expect(decided.status).toBe(200);
    const notes = await db.query(
      `SELECT title FROM notifications WHERE user_id = $1 AND kind = 'system' AND body = 'Region five only' ORDER BY created_at DESC LIMIT 1`,
      [reviewer.user.id],
    );
    expect(notes.rows[0]?.title).toBe('Changes were requested on your proofing pin');
  });

  it('resolves and reopens a pin (author only)', async () => {
    const r = await reviewer.api.call('post', PATH, PIN({ body: 'To close' }));
    expect((await other.api.call('post', `${PATH}/${r.body.id}/resolve`, { resolved: true })).status).toBe(403);
    const done = await reviewer.api.call('post', `${PATH}/${r.body.id}/resolve`, { resolved: true });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('resolved');
    const open = await reviewer.api.call('post', `${PATH}/${r.body.id}/resolve`, { resolved: false });
    expect(open.body.status).toBe('open');
  });
});
