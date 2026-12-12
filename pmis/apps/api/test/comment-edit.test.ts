import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, createRec, recPath, team } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/**
 * WF-07 (0.15.8032, migration 8032): the author edits a comment for 15 minutes and every replaced text is kept.
 * Author only (403), inside the window (409), a stranger gets 404, a comment is never deleted. Region 7, shared with nobody else.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('WF-07 comment edit', () => {
  it('task comment: the author edits twice, history keeps both replaced texts oldest first, an empty text is 422, others get 403', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const other = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const c = (await a.api.call('post', `/tasks/${tid}/comments`, { body: 'draft one' })).body;
    expect(c.edited_at).toBeNull();
    expect(c.edit_history).toEqual([]);

    const e1 = await a.api.call('put', `/comments/${c.id}`, { body: 'draft two' });
    expect(e1.status).toBe(200);
    expect(e1.body.body).toBe('draft two');
    expect(e1.body.edited_at).toBeTruthy();
    const e2 = await a.api.call('put', `/comments/${c.id}`, { body: 'draft three' });
    expect(e2.body.edit_history.map((h: { body: string }) => h.body)).toEqual(['draft one', 'draft two']);
    // the same text again changes nothing
    const same = await a.api.call('put', `/comments/${c.id}`, { body: 'draft three' });
    expect(same.body.edit_history).toHaveLength(2);

    expect((await a.api.call('put', `/comments/${c.id}`, { body: '   ' })).status).toBe(422);
    expect((await other.api.call('put', `/comments/${c.id}`, { body: 'not mine' })).status).toBe(403);
    const list = (await a.api.call('get', `/tasks/${tid}/comments`)).body.items;
    expect(list[0].body).toBe('draft three');
    expect(list[0].edit_history).toHaveLength(2);
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'comment_edit' AND entity_id = $1", [c.id]);
    expect(audit.rows[0].n).toBe(2);
  });

  it('after 15 minutes the edit is refused with 409 and the text stays', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const c = (await a.api.call('post', `/tasks/${tid}/comments`, { body: 'old words' })).body;
    await db.query("ALTER TABLE comments DISABLE TRIGGER USER");
    try { await db.query("UPDATE comments SET created_at = now() - interval '16 minutes' WHERE id = $1", [c.id]); } finally { await db.query("ALTER TABLE comments ENABLE TRIGGER USER"); }
    const r = await a.api.call('put', `/comments/${c.id}`, { body: 'new words' });
    expect(r.status).toBe(409);
    expect((await a.api.call('get', `/tasks/${tid}/comments`)).body.items[0].body).toBe('old words');
  });

  it('register comment: the author edits, a stranger from another region gets 404', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const stranger = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'edit'), regions: [1], modules: null });
    const rec = await createRec(t, PROC);
    const path = recPath('procurement', rec.id, '/comments');
    const c = (await t.entry.api.call('post', path, { body: 'order arrived?' })).body;
    expect((await stranger.api.call('put', `/comments/${c.id}`, { body: 'hijack' })).status).toBe(404);
    const e = await t.entry.api.call('put', `/comments/${c.id}`, { body: 'order arrived on time?' });
    expect(e.status).toBe(200);
    expect((await t.entry.api.call('get', path)).body.items.at(-1).edit_history[0].body).toBe('order arrived?');
  });
});
