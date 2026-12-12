import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// M1 (migration 8056, contract 0.15.8056): open 1:1 messaging behind the messaging.features switch - attachments with the scan
// pipeline, record links, edit/delete with history, forwarding, per-message read state and comms search. OFF by default.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switch as the seed left it: files that assume the closed default (messages.test.ts) run after this one.
  await featuresOff().catch(() => undefined);
  await app.close();
  await db.end();
});

interface Trio { a: TestUser; b: TestUser; c: TestUser; aApi: Api; bApi: Api; cApi: Api }

/** Three users with no manager relation between them. */
async function trio(): Promise<Trio> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  return { a, b, c, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b), cApi: await loggedIn(app, c) };
}

const FEATURES_ON = {
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id',
};
const featuresOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const featuresOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const searchOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.search'`, [JSON.stringify({ enabled: true, fuzzy: true, max_results: 25, min_query_length: 2, search_archived_channels: false })]);
const openThread = async (api: Api, to: TestUser, body = 'Hello, open messaging') => {
  const r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Open thread', body });
  expect(r.status).toBe(201);
  return r.body as { id: string; original: { id: string } };
};

describe('the messaging.features switch (M1)', () => {
  it('is off by default: the direct-manager rule stands, open is false, and the settings screen is admin-only', async () => {
    await featuresOff();
    const t = await trio();
    expect((await t.aApi.call('get', '/messages/contacts')).body.open).toBe(false);
    const r = await t.aApi.call('post', '/messages/threads', { to_user_id: t.b.id, subject: 'No relation', body: 'hi' });
    expect(r.status).toBe(403);
    const f = await t.aApi.call('get', '/messages/features');
    expect(f.status).toBe(200);
    expect(f.body.enabled).toBe(false);
    expect((await t.aApi.call('get', '/settings/messaging-features')).status).toBe(403);
  });

  it('a System Admin turns it on with a reason and If-Match; then any user can write to any user, audited', async () => {
    await featuresOff();
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/messaging-features');
    expect(cur.status).toBe(200);
    expect(cur.body.can_edit).toBe(true);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    expect((await admin.call('put', '/settings/messaging-features', { reason: 'Turning M1 on', value: FEATURES_ON })).status).toBe(428);
    const put = await admin.call('put', '/settings/messaging-features', { reason: 'Turning M1 on', value: FEATURES_ON }, { 'If-Match': tag });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ enabled: true, edit_window_minutes: 15 });
    const audit = await db.query(`SELECT after FROM audit_log WHERE action = 'messaging_features_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.after).toMatchObject({ enabled: true });
    const t = await trio();
    expect((await t.aApi.call('get', '/messages/contacts')).body.open).toBe(true);
    await openThread(t.aApi, t.b);
  });
});

describe('the messaging switch readers need an actor (8056)', () => {
  it('messaging_features() and messaging_open() refuse a call with no actor', async () => {
    for (const q of ['SELECT messaging_features()', 'SELECT messaging_open()']) {
      await db.query('BEGIN');
      try {
        await beginAs(db, null);
        await expect(db.query(q)).rejects.toMatchObject({ code: '42501' });
      } finally {
        await db.query('ROLLBACK');
      }
    }
  });
});

describe('open messaging behaviors (module on)', () => {
  it('edit keeps the old text in message_versions and shows edited_at; only the author edits; the window is enforced', async () => {
    await featuresOn();
    const t = await trio();
    const th = await openThread(t.aApi, t.b, 'First wording');
    const other = await t.bApi.call('patch', `/messages/${th.original.id}`, { body: 'Not mine' });
    expect([403, 404]).toContain(other.status);
    const edited = await t.aApi.call('patch', `/messages/${th.original.id}`, { body: 'Better wording' });
    expect(edited.status).toBe(204);
    const got = await t.bApi.call('get', `/messages/threads/${th.id}`);
    expect(got.body.original).toMatchObject({ body: 'Better wording', deleted: false });
    expect(got.body.original.edited_at).toBeTruthy();
    const versions = await db.query(`SELECT body FROM message_versions WHERE message_id = $1`, [th.original.id]);
    expect(versions.rows.map((r: { body: string }) => r.body)).toEqual(['First wording']);
    await db.query(`UPDATE messages SET created_at = now() - interval '2 hours' WHERE id = $1`, [th.original.id]);
    expect((await t.aApi.call('patch', `/messages/${th.original.id}`, { body: 'Too late' })).status).toBe(422);
  });

  it('delete leaves a tombstone with an empty preview; the text stays in the record', async () => {
    await featuresOn();
    const t = await trio();
    const th = await openThread(t.aApi, t.b, 'Delete me later');
    expect((await t.aApi.call('delete', `/messages/${th.original.id}`)).status).toBe(204);
    const got = await t.bApi.call('get', `/messages/threads/${th.id}`);
    expect(got.body.original).toMatchObject({ body: '', deleted: true });
    const list = await t.bApi.call('get', '/messages/threads');
    const row = list.body.items.find((x: { id: string }) => x.id === th.id);
    expect(row).toMatchObject({ last_message_preview: '', last_deleted: true });
    const kept = await db.query(`SELECT body FROM messages WHERE id = $1`, [th.original.id]);
    expect(kept.rows[0]?.body ?? '').not.toBe('');
    const v = await db.query(`SELECT count(*)::int AS n FROM message_versions WHERE message_id = $1`, [th.original.id]);
    expect(v.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('forward starts a thread with the new person and names the first message', async () => {
    await featuresOn();
    const t = await trio();
    const th = await openThread(t.aApi, t.b, 'Worth passing on');
    const fwd = await t.bApi.call('post', `/messages/actions/${th.original.id}/forward`, { to_user_id: t.c.id });
    expect(fwd.status).toBe(201);
    expect(fwd.body.original.body).toBe('Worth passing on');
    expect(fwd.body.original.forwarded_from).toBe(th.original.id);
    expect((await t.aApi.call('get', `/messages/threads/${fwd.body.id}`)).status).toBe(404); // the first sender is not a participant
  });

  it('attachments: upload is pending until claimed, the recipient sees the chip, a stranger cannot open the file', async () => {
    await featuresOn();
    const t = await trio();
    const up = await t.aApi.call('post', '/messages/uploads').attach('file', Buffer.from('scan me'), { filename: 'notes.txt', contentType: 'text/plain' });
    expect(up.status).toBe(201);
    const att = up.body as { id: string };
    const th = await t.aApi.call('post', '/messages/threads', { to_user_id: t.b.id, subject: 'With a file', body: 'See the file', attachment_ids: [att.id] });
    expect(th.status).toBe(201);
    const got = await t.bApi.call('get', `/messages/threads/${th.body.id}`);
    expect(got.body.original.attachments).toHaveLength(1);
    expect(got.body.original.attachments[0]).toMatchObject({ original_name: 'notes.txt', ext: 'txt' });
    expect((await t.cApi.raw('get', `/messages/attachments/${att.id}/download`)).status).toBe(404);
    const reused = await t.aApi.call('post', '/messages/threads', { to_user_id: t.b.id, subject: 'Second claim', body: 'again', attachment_ids: [att.id] });
    expect(reused.status).toBe(422);
  });

  it('record links ride the message as snapshot chips', async () => {
    await featuresOn();
    const t = await trio();
    // The links name a site and a record; the door (msg_links_write) refuses a link whose target does not exist,
    // so the test creates them first (the site by code, the snag as an approved current record of the snags register).
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const site = await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, cluster_id, overall_status, updated_at)
       VALUES ('WM105', 'Site WM105', 3, $1, 'new_build', NULL, 'in_progress', now())
       ON CONFLICT (site_code) DO UPDATE SET site_code = EXCLUDED.site_code RETURNING id`,
      [wf.rows[0].id],
    );
    // register_records.entity_id is a uuid; the snag's code (SNAG-0007) lives in data, and the record link names the
    // row by its uuid entity_id (msg_links_write matches r.entity_id = eid, so a non-uuid 'SNAG-0007' is refused).
    const rec = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'snags', $1, 3, false, true, 'approved', 1, 1, 0, $2, '{"code":"SNAG-0007","stage":"CW QC"}'::jsonb)
       RETURNING entity_id`,
      [site.rows[0].id, t.a.id],
    );
    const snagId = rec.rows[0].entity_id as string;
    const th = await t.aApi.call('post', '/messages/threads', {
      to_user_id: t.b.id, subject: 'With links', body: 'See these',
      links: [{ kind: 'site', label: 'WM105' }, { kind: 'register', label: 'snags' }, { kind: 'record', label: 'SNAG-0007', register_key: 'snags', entity_id: snagId }],
    });
    expect(th.status).toBe(201);
    const got = await t.bApi.call('get', `/messages/threads/${th.body.id}`);
    expect(got.body.original.links).toHaveLength(3);
    expect(got.body.original.links[0]).toMatchObject({ kind: 'site', label: 'WM105' });
  });

  it('search finds a body word only in my own threads', async () => {
    await featuresOn();
    await searchOn(); // 8068: the chat search door needs its own switch on, not only messaging.features
    const t = await trio();
    await openThread(t.aApi, t.b, 'The zqwxv token appears here');
    const hits = await t.bApi.call('get', '/messages/search?q=zqwxv');
    expect(hits.status).toBe(200);
    expect(hits.body.hits.length).toBe(1);
    expect(hits.body.hits[0].body).toContain('zqwxv');
    expect(hits.body.hits[0].ranges.length).toBeGreaterThan(0);
    const none = await t.cApi.call('get', '/messages/search?q=zqwxv');
    expect(none.body.hits).toEqual([]);
  });

  it('read state: opening the thread marks my messages seen for the other side', async () => {
    await featuresOn();
    const t = await trio();
    const th = await openThread(t.aApi, t.b, 'Did you see this?');
    expect((await t.bApi.call('get', `/messages/threads/${th.id}`)).status).toBe(200);
    const got = await t.aApi.call('get', `/messages/threads/${th.id}`);
    const readBy = got.body.original.read_by as { user: { id: string }; read_at: string }[];
    expect(readBy.some((r) => r.user.id === t.b.id)).toBe(true);
  });
});
