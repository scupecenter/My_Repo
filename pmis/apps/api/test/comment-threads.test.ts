import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Comment threads (migration 0833, N-062): a reply to a comment, a comment about one field, and the switch in Settings. One level of replies; a reply stays on the same
 * task; the author of the comment is told; the switch refuses new replies and field comments when off. The suite puts the setting back to its default.
 */
const REGION = 7;
const ON = { enabled: true, notify_parent_author: true };
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
let task: string;
let other: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  b = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  task = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
  other = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'comments.threads'`, [JSON.stringify(ON)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const post = (who: Actor, t: string, body: unknown) => who.api.call('post', `/tasks/${t}/comments`, body);
const replyNotes = async (u: Actor): Promise<number> =>
  (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'Reply to your comment'`, [u.user.id])).rows[0].n;

describe('comment threads (0833)', () => {
  it('a plain comment has no parent and no field; a reply and a field comment carry theirs', async () => {
    const top = (await post(a, task, { body: 'is the date right?' })).body;
    expect(top).toMatchObject({ parent_id: null, cell_key: null });
    const reply = await post(b, task, { body: 'yes, checked', parent_id: top.id });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ parent_id: top.id, cell_key: null });
    const field = (await post(a, task, { body: 'wrong date', cell_key: 'actual_date' })).body;
    expect(field).toMatchObject({ parent_id: null, cell_key: 'actual_date' });
    const inField = (await post(b, task, { body: 'fixed', parent_id: field.id })).body;
    expect(inField.cell_key).toBe('actual_date'); // a reply keeps the field of its thread
    const list = (await a.api.call('get', `/tasks/${task}/comments`)).body.items;
    expect(list.map((c: { id: string }) => c.id)).toEqual([top.id, reply.body.id, field.id, inField.id]);
  });

  it('refuses a reply to a reply, a reply on another task, an unknown comment, and a field name that is too long', async () => {
    const top = (await post(a, task, { body: 'first' })).body;
    const r1 = (await post(b, task, { body: 'second', parent_id: top.id })).body;
    expect((await post(a, task, { body: 'third', parent_id: r1.id })).status).toBe(422);
    expect((await post(a, other, { body: 'elsewhere', parent_id: top.id })).status).toBe(422);
    expect((await post(a, task, { body: 'ghost', parent_id: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await post(a, task, { body: 'long', cell_key: 'x'.repeat(81) })).status).toBe(422);
    const n = (await db.query(`SELECT count(*)::int AS n FROM comments WHERE task_id = $1 AND body IN ('third', 'elsewhere', 'ghost', 'long')`, [task])).rows[0].n;
    expect(n).toBe(0); // a refused reply writes no comment
  });

  it('tells the author of the comment, once per reply, never about their own reply', async () => {
    const top = (await post(a, task, { body: 'who owns this?' })).body;
    const before = await replyNotes(a);
    await post(b, task, { body: 'me', parent_id: top.id });
    expect(await replyNotes(a)).toBe(before + 1);
    await post(a, task, { body: 'thanks', parent_id: top.id });
    expect(await replyNotes(a)).toBe(before + 1);
  });

  it('resolving the first comment closes the thread, and a stranger cannot reply (404)', async () => {
    const top = (await post(a, task, { body: 'open point' })).body;
    expect((await b.api.call('put', `/comments/${top.id}/resolved`)).status).toBe(204);
    const list = (await a.api.call('get', `/tasks/${task}/comments`)).body.items;
    expect(list.find((c: { id: string }) => c.id === top.id).resolved.by.id).toBe(b.user.id);
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION + 1 > 7 ? 6 : REGION + 1], modules: null });
    expect((await post(stranger, task, { body: 'hi', parent_id: top.id })).status).toBe(404);
  });

  it('tells the author when another person resolves or reopens the thread, once per change, never about their own change (1049)', async () => {
    const count = async (u: Actor, title: string): Promise<number> =>
      (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = $2`, [u.user.id, title])).rows[0].n;
    const top = (await post(a, task, { body: 'close me' })).body;
    const r0 = await count(a, 'Your comment thread was resolved'), o0 = await count(a, 'Your comment thread was reopened');
    expect((await b.api.call('put', `/comments/${top.id}/resolved`)).status).toBe(204);
    expect(await count(a, 'Your comment thread was resolved')).toBe(r0 + 1);
    expect((await b.api.call('put', `/comments/${top.id}/resolved`)).status).toBe(204);
    expect(await count(a, 'Your comment thread was resolved')).toBe(r0 + 1);
    expect((await b.api.call('delete', `/comments/${top.id}/resolved`)).status).toBe(204);
    expect(await count(a, 'Your comment thread was reopened')).toBe(o0 + 1);
    expect((await a.api.call('put', `/comments/${top.id}/resolved`)).status).toBe(204);
    expect(await count(a, 'Your comment thread was resolved')).toBe(r0 + 1);
  });

  it('the switch: everyone reads it, only a System Admin saves it (reason, If-Match, audit), and off refuses replies and field comments', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'comments.threads'`, [JSON.stringify(ON)]);
    const cur = await a.api.call('get', '/settings/comment-threads');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ ...ON, can_edit: false });
    const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/comment-threads', body, tag === undefined ? {} : { 'If-Match': tag });
    expect((await put(a, { enabled: false, notify_parent_author: true, reason: 'Turning replies off' }, etag(cur))).status).toBe(403);
    const tag = etag(await admin.api.call('get', '/settings/comment-threads'));
    expect((await put(admin, { enabled: false, notify_parent_author: true, reason: 'Turning replies off' })).status).toBe(428);
    expect((await put(admin, { enabled: false, notify_parent_author: true, reason: 'x' }, tag)).status).toBe(422);
    const top = (await post(a, task, { body: 'before the switch' })).body;
    const off = await put(admin, { enabled: false, notify_parent_author: true, reason: 'Turning replies off' }, tag);
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false });
    expect((await put(admin, { enabled: false, notify_parent_author: true, reason: 'Same again please' }, etag(off))).status).toBe(409);
    expect((await post(b, task, { body: 'reply while off', parent_id: top.id })).status).toBe(422);
    expect((await post(b, task, { body: 'field while off', cell_key: 'actual_date' })).status).toBe(422);
    expect((await post(b, task, { body: 'a plain comment still works' })).status).toBe(201);
    const rows = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'comment_threads_update' AND entity_id = 'comments.threads' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ enabled: false });
  });
});
