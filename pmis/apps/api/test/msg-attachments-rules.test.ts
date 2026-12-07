import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, randomBytes } from 'node:crypto';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';

// FT-10 (follow-up of #3088): the attachment rules of M1 - what an upload refuses, and the thread binding of an upload
// (message_attachments.thread_id, set at registration or at claim time).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await featuresOn();
  await app.close();
  await db.end();
});

const FEATURES = {
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id',
};
const setFeatures = (over: Record<string, unknown>) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify({ ...FEATURES, ...over })]);
const featuresOn = () => setFeatures({});

interface Trio { a: TestUser; b: TestUser; c: TestUser; aApi: Api; bApi: Api; cApi: Api }
async function trio(): Promise<Trio> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  return { a, b, c, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b), cApi: await loggedIn(app, c) };
}
const txt = (name = 'notes.txt', bytes: Buffer = Buffer.from('plain text')) => ({ bytes, opts: { filename: name, contentType: 'text/plain' } });

describe('upload refusals', () => {
  it('refuses an executable, a type outside the settings list and an oversize file; accepts a plain text file', async () => {
    await setFeatures({ max_attachment_size_mb: 1 });
    const t = await trio();
    const exe = Buffer.concat([Buffer.from('MZ'), randomBytes(64)]);
    const e1 = await t.aApi.call('post', '/messages/uploads').attach('file', exe, { filename: 'setup.exe', contentType: 'application/octet-stream' });
    expect(e1.status).toBe(422);
    // an executable renamed to an allowed extension is still refused (the content is checked, not only the name)
    const e2 = await t.aApi.call('post', '/messages/uploads').attach('file', exe, { filename: 'notes.txt', contentType: 'text/plain' });
    expect(e2.status).toBe(422);
    const e3 = await t.aApi.call('post', '/messages/uploads').attach('file', Buffer.from('a,b\n1,2\n'), { filename: 'sheet.csv', contentType: 'text/csv' });
    expect(e3.status).toBe(422);
    const big = Buffer.alloc(1024 * 1024 + 1, 'a');
    const e4 = await t.aApi.call('post', '/messages/uploads').attach('file', big, { filename: 'big.txt', contentType: 'text/plain' });
    expect(e4.status).toBe(422);
    const ok = txt();
    expect((await t.aApi.call('post', '/messages/uploads').attach('file', ok.bytes, ok.opts)).status).toBe(201);
    const stored = await db.query(`SELECT count(*)::int AS n FROM message_attachments WHERE uploader_id = $1`, [t.a.id]);
    expect(stored.rows[0].n).toBe(1);
    await featuresOn();
  });

  it('refuses an upload without a session (401) and while the messaging switch is off (403)', async () => {
    await featuresOn();
    const t = await trio();
    const f = txt();
    expect((await new Api(app).raw('post', '/messages/uploads').attach('file', f.bytes, f.opts)).status).toBe(401);
    await setFeatures({ enabled: false });
    expect((await t.aApi.call('post', '/messages/uploads').attach('file', f.bytes, f.opts)).status).toBe(403);
    await featuresOn();
  });

  it('a stranger cannot download an upload that is still pending', async () => {
    await featuresOn();
    const t = await trio();
    const f = txt();
    const up = await t.aApi.call('post', '/messages/uploads').attach('file', f.bytes, f.opts);
    expect(up.status).toBe(201);
    expect((await t.cApi.raw('get', `/messages/attachments/${up.body.id}/download`)).status).toBe(404);
  });
});

describe('message_attachments.thread_id rules', () => {
  const sha = createHash('sha256').update('x').digest('hex');
  const meta = (threadId: string | null) => JSON.stringify({ original_name: 'plan.txt', ext: 'txt', mime_type: 'text/plain', size_bytes: 1, sha256: sha, storage_key: `docs/${randomBytes(8).toString('hex')}`, ...(threadId ? { thread_id: threadId } : {}) });
  /** Runs msg_attachment_register as the user, in its own transaction. Answers the new id, or the database error code. */
  const register = async (user: TestUser, threadId: string | null): Promise<{ id?: string; code?: string }> => {
    await db.query('BEGIN');
    try {
      await beginAs(db, user.id);
      const r = await db.query(`SELECT msg_attachment_register($1::jsonb)::text AS id`, [meta(threadId)]);
      await db.query('COMMIT');
      return { id: r.rows[0].id as string };
    } catch (e) {
      await db.query('ROLLBACK');
      return { code: (e as { code?: string }).code };
    }
  };
  const thread = async (from: Api, to: TestUser) => {
    const r = await from.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Bound uploads', body: 'hello' });
    expect(r.status).toBe(201);
    return r.body.id as string;
  };

  it('registers with a thread id as a participant, and refuses a non-participant', async () => {
    await featuresOn();
    const t = await trio();
    const th = await thread(t.aApi, t.b);
    const mine = await register(t.a, th);
    expect(mine.id).toBeTruthy();
    expect((await db.query(`SELECT thread_id::text FROM message_attachments WHERE id = $1`, [mine.id])).rows[0].thread_id).toBe(th);
    const other = await register(t.c, th);
    expect(other.id).toBeUndefined();
    expect(other.code).toBe('42501');
    const open = await register(t.a, null);
    expect(open.id).toBeTruthy();
    expect((await db.query(`SELECT thread_id FROM message_attachments WHERE id = $1`, [open.id])).rows[0].thread_id).toBeNull();
  });

  it('a thread-bound upload is claimed into its own thread, and a claim into another thread answers 422', async () => {
    await featuresOn();
    const t = await trio();
    const th = await thread(t.aApi, t.b);
    const reg = await register(t.a, th);
    expect(reg.id).toBeTruthy();
    const elsewhere = await t.aApi.call('post', '/messages/threads', { to_user_id: t.c.id, subject: 'Another thread', body: 'no file here', attachment_ids: [reg.id] });
    expect(elsewhere.status).toBe(422);
    const reply = await t.aApi.call('post', `/messages/threads/${th}/replies`, { body: 'the file', attachment_ids: [reg.id] });
    expect(reply.status).toBe(201);
    const got = await t.bApi.call('get', `/messages/threads/${th}`);
    expect(got.body.replies[0].attachments).toHaveLength(1);
    expect((await db.query(`SELECT thread_id::text, message_id IS NOT NULL AS sent FROM message_attachments WHERE id = $1`, [reg.id])).rows[0]).toMatchObject({ thread_id: th, sent: true });
  });
});
