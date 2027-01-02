import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * FT-38 (migration 4286): assigned comments — a comment becomes an owned action item (assignee, due date,
 * open/done), the assignee is notified, my-assigned lists it, and only someone who can read the record
 * can be assigned. The suite puts the setting back to its default.
 */
const REGION = 7;
const ON = { enabled: true, notify_assignee: true, require_due_date: false };
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
let task: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  b = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  task = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'comments.assigned'`, [JSON.stringify(ON)]);
  await db.end();
  await app.close();
});

const post = (who: Actor, body: unknown) => who.api.call('post', `/tasks/${task}/comments`, body);
const notes = async (u: Actor): Promise<number> =>
  (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'Comment assigned to you'`, [u.user.id])).rows[0].n;

describe('assigned comments (4286)', () => {
  it('assign on creation and afterwards, notify, list mine, mark done, audited', async () => {
    const before = await notes(b);
    const made = await post(a, { body: 'please fix this', assignee_id: b.user.id, assignment_due_on: '2030-01-01' });
    expect(made.status).toBe(201);
    expect(made.body.assignment.assignee.id).toBe(b.user.id);
    expect(made.body.assignment.due_on).toBe('2030-01-01');
    expect(made.body.assignment.done_at).toBeNull();
    expect(await notes(b)).toBe(before + 1);

    const mine = await b.api.call('get', '/assigned-comments?scope=mine&status=open');
    expect(mine.status).toBe(200);
    expect((mine.body.items as Record<string, unknown>[]).map((x) => x.id)).toContain(made.body.id);
    const byMe = await a.api.call('get', '/assigned-comments?scope=by_me&status=open');
    expect((byMe.body.items as Record<string, unknown>[]).map((x) => x.id)).toContain(made.body.id);

    const done = await b.api.call('post', `/comments/${made.body.id}/assignment/done`, { done: true, reason: 'fixed it' });
    expect(done.status).toBe(200);
    expect(done.body.done_at).toBeTruthy();
    const openAfter = await b.api.call('get', '/assigned-comments?scope=mine&status=open');
    expect((openAfter.body.items as Record<string, unknown>[]).map((x) => x.id)).not.toContain(made.body.id);

    const plain = (await post(a, { body: 'assign me later' })).body;
    expect(plain.assignment).toBeNull();
    const assigned = await a.api.call('put', `/comments/${plain.id}/assignment`, { assignee_id: b.user.id, due_on: null, reason: 'yours now' });
    expect(assigned.status).toBe(200);
    expect(assigned.body.assignee_id).toBe(b.user.id);
    const unassigned = await a.api.call('put', `/comments/${plain.id}/assignment`, { assignee_id: null, reason: 'not needed' });
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.assignee_id).toBeNull();
    expect((await b.api.call('post', `/comments/${plain.id}/assignment/done`, { done: true, reason: 'done' })).status).toBe(409);

    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'comment' AND entity_id = $1 ORDER BY id`, [made.body.id]);
    expect(audit.rows.map((x) => x.action)).toEqual(['comment_assigned', 'comment_assignment_done']);
  });

  it('refuses an assignee who cannot read the record, and a stranger cannot assign (404)', async () => {
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
    const made = (await post(a, { body: 'scoped point' })).body;
    expect((await a.api.call('put', `/comments/${made.id}/assignment`, { assignee_id: stranger.user.id, reason: 'try' })).status).toBe(422);
    expect((await stranger.api.call('put', `/comments/${made.id}/assignment`, { assignee_id: b.user.id, reason: 'try' })).status).toBe(404);
    const row = await db.query(`SELECT assignee_id FROM comments WHERE id = $1`, [made.id]);
    expect(row.rows[0].assignee_id).toBeNull();
  });

  it('the settings switch: admin-only save, off refuses assignment, require_due_date refuses a missing due date', async () => {
    const cur = await a.api.call('get', '/settings/comments/assigned');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ ...ON, can_edit: false });
    const put = (who: Actor, body: unknown, tag?: string) =>
      who.api.call('put', '/settings/comments/assigned', body, tag === undefined ? {} : { 'If-Match': tag });
    const tag = String((await admin.api.call('get', '/settings/comments/assigned')).headers.etag);
    expect((await put(a, { ...ON, enabled: false, reason: 'Turning assignment off' }, tag)).status).toBe(403);
    const off = await put(admin, { ...ON, enabled: false, reason: 'Turning assignment off' }, tag);
    expect(off.status).toBe(200);
    const made = (await post(a, { body: 'while off' })).body;
    expect((await a.api.call('put', `/comments/${made.id}/assignment`, { assignee_id: b.user.id, reason: 'try' })).status).toBe(422);
    const req = await put(admin, { enabled: true, notify_assignee: true, require_due_date: true, reason: 'Due date required' }, String(off.headers.etag));
    expect(req.status).toBe(200);
    expect((await a.api.call('put', `/comments/${made.id}/assignment`, { assignee_id: b.user.id, reason: 'no due' })).status).toBe(422);
    expect((await a.api.call('put', `/comments/${made.id}/assignment`, { assignee_id: b.user.id, due_on: '2030-01-01', reason: 'with due' })).status).toBe(200);
  });
});
