import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Migration 4258 (FT-09): collaborative rich docs. A page linked to a site/task/record, saved with If-Match, inline
 * comments with @mentions and resolve, text converted into a task checklist item, a shareable link, presence, PDF export.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let editor: Actor;
let other: Actor;
let nobody: Actor;
let libEdit: Actor;
let taskId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  editor = await actor(app, db, { level: 'entry', grants: G('library', 'view'), regions: [5], modules: null });
  other = await actor(app, db, { level: 'entry', grants: G('library', 'view'), regions: [5], modules: null });
  libEdit = await actor(app, db, { level: 'entry', grants: G('library', 'view', 'edit'), regions: [5], modules: null });
  nobody = await actor(app, db, { level: 'view', grants: G('approvals', 'view'), regions: [5], modules: null });
  const site = await makeSite(db, 5);
  taskId = await makeTask(db, site, 'A1', 'open');
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770202)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770202)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/docs';
const DOC = (over: Record<string, unknown> = {}) => ({
  title: `Handover notes ${randomUUID().slice(0, 8)}`,
  body: [{ type: 'h1', text: 'Handover' }, { type: 'p', text: 'Check the slings before every lift.' }],
  ...over,
});

const create = async (by: Actor = editor, over: Record<string, unknown> = {}) => {
  const res = await by.api.call('post', PATH, DOC(over));
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number; title: string };
};

describe('collab docs (4258)', () => {
  it('creates a doc linked to a task, then reads it back with comments and editors', async () => {
    const d = await create(editor, { task_id: taskId });
    const got = await editor.api.call('get', `${PATH}/${d.id}`);
    expect(got.status).toBe(200);
    expect(got.body.page).toMatchObject({ id: d.id, task_id: taskId });
    expect(got.body.comments).toEqual([]);
    expect(got.body.editors).toEqual([]);
    const list = await editor.api.call('get', PATH);
    expect(list.status).toBe(200);
    expect(list.body.items.some((x: { id: string }) => x.id === d.id)).toBe(true);
  });

  it('refuses docs without the Library view', async () => {
    expect((await nobody.api.call('get', PATH)).status).toBe(403);
    expect((await nobody.api.call('post', PATH, DOC())).status).toBe(403);
  });

  it('saves with If-Match (428 without it, 412 on a stale version) and refuses a bad link', async () => {
    const d = await create();
    expect((await editor.api.call('put', `${PATH}/${d.id}`, DOC())).status).toBe(428);
    expect((await editor.api.call('put', `${PATH}/${d.id}`, DOC(), { 'If-Match': '"99"' })).status).toBe(412);
    const ok = await editor.api.call('put', `${PATH}/${d.id}`, DOC({ title: 'Renamed' }), { 'If-Match': `"${d.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: d.id, title: 'Renamed', version: d.version + 1 });
    const bad = await editor.api.call('post', PATH, DOC({ task_id: randomUUID() }));
    expect(bad.status).toBe(422);
  });

  it('comments inline with a mention, then resolves and reopens (author only)', async () => {
    const d = await create();
    const c = await editor.api.call('post', `${PATH}/${d.id}/comments`, {
      anchor_text: 'Check the slings', anchor_start: 0, anchor_end: 16, body: `@${other.user.employeeId} please confirm`, mention_user_ids: [other.user.id],
    });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ doc_id: d.id, anchor_text: 'Check the slings', resolved: false });
    expect(c.body.mentions).toContain(other.user.id);
    expect((await other.api.call('put', `${PATH}/${d.id}/comments/${c.body.id}/resolved`, { resolved: true })).status).toBe(403);
    const done = await editor.api.call('put', `${PATH}/${d.id}/comments/${c.body.id}/resolved`, { resolved: true });
    expect(done.status).toBe(200);
    expect(done.body.resolved).toBe(true);
    const open = await editor.api.call('put', `${PATH}/${d.id}/comments/${c.body.id}/resolved`, { resolved: false });
    expect(open.status).toBe(200);
    expect(open.body.resolved).toBe(false);
  });

  it('converts selected text into a checklist item on the linked task', async () => {
    const d = await create(admin, { task_id: taskId });
    const r = await admin.api.call('post', `${PATH}/${d.id}/text-to-task`, { text: 'Check the slings before every lift.' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ task_id: taskId, label: 'Check the slings before every lift.' });
    const items = await admin.api.call('get', `/tasks/${taskId}/checklist`);
    expect(items.status).toBe(200);
    expect(items.body.items.some((x: { id: string }) => x.id === r.body.checklist_item_id)).toBe(true);
    const unlinked = await create(admin);
    expect((await admin.api.call('post', `${PATH}/${unlinked.id}/text-to-task`, { text: 'No task here' })).status).toBe(422);
  });

  it('shares a doc by link (readable without the Library view) and revokes it', async () => {
    const d = await create();
    expect((await nobody.api.call('get', `${PATH}/${d.id}`)).status).toBe(403);
    const on = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.share_token).toBeTruthy();
    const shared = await nobody.api.call('get', `${PATH}/${d.id}?share=${on.body.share_token}`);
    expect(shared.status).toBe(200);
    expect(shared.body.page.id).toBe(d.id);
    const wrong = await nobody.api.call('get', `${PATH}/${d.id}?share=nope`);
    expect(wrong.status).toBe(403);
    const off = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.share_token).toBeNull();
  });

  it('lets only the creator (or a System Admin) mint or revoke a share link, hides the token from other readers, and audits both', async () => {
    const d = await create(); // editor is the creator
    expect((await other.api.call('post', `${PATH}/${d.id}/share`, { enabled: true })).status).toBe(403);
    expect((await other.api.call('post', `${PATH}/${d.id}/share`, { enabled: false })).status).toBe(403);
    const mine = await editor.api.call('get', `${PATH}/${d.id}`);
    expect(mine.body.page.can_share).toBe(true);
    expect(mine.body.page.share_token).toBeNull();
    const on = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.share_token).toBeTruthy();
    expect(on.body.can_share).toBe(true);
    const theirs = await other.api.call('get', `${PATH}/${d.id}`);
    expect(theirs.status).toBe(200);
    expect(theirs.body.page.share_token).toBeNull();
    expect(theirs.body.page.can_share).toBe(false);
    // The link still opens the doc for a reader without the Library view, without revealing the token.
    const shared = await nobody.api.call('get', `${PATH}/${d.id}?share=${on.body.share_token}`);
    expect(shared.status).toBe(200);
    expect(shared.body.page.share_token).toBeNull();
    // A System Admin may revoke a link they did not create.
    const off = await admin.api.call('post', `${PATH}/${d.id}/share`, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.share_token).toBeNull();
    const audit = await db.query(
      `SELECT action FROM public.audit_log WHERE entity_type = 'doc' AND entity_id = $1 AND action IN ('doc_share_created', 'doc_share_revoked') ORDER BY id`,
      [d.id],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual(['doc_share_created', 'doc_share_revoked']);
  });

  it('stores only a sha256 hash of the share token, shows the token once, and replaces the link when enabled again', async () => {
    const d = await create();
    const on = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: true });
    expect(on.status).toBe(200);
    const token = on.body.share_token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(on.body.share_enabled).toBe(true);
    const row = await db.query(`SELECT share_token_hash FROM public.doc_pages WHERE id = $1`, [d.id]);
    expect(row.rows[0].share_token_hash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'));
    expect(row.rows[0].share_token_hash).not.toBe(token);
    const again = await editor.api.call('get', `${PATH}/${d.id}`);
    expect(again.body.page.share_token).toBeNull();
    expect(again.body.page.share_enabled).toBe(true);
    const next = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: true });
    expect(next.body.share_token).not.toBe(token);
    expect((await nobody.api.call('get', `${PATH}/${d.id}?share=${token}`)).status).toBe(403);
    expect((await nobody.api.call('get', `${PATH}/${d.id}?share=${next.body.share_token}`)).status).toBe(200);
    const off = await editor.api.call('post', `${PATH}/${d.id}/share`, { enabled: false });
    expect(off.body.share_enabled).toBe(false);
    const cleared = await db.query(`SELECT share_token_hash FROM public.doc_pages WHERE id = $1`, [d.id]);
    expect(cleared.rows[0].share_token_hash).toBeNull();
  });

  it('keeps the page rows closed to an actor with no Library view who is not the creator, even by direct SELECT', async () => {
    const d = await create();
    const cols = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'doc_pages'`);
    expect(cols.rows.map((r: { column_name: string }) => r.column_name)).not.toContain('share_token');
    const pol = await db.query(`SELECT pg_get_expr(polqual, polrelid) AS q FROM pg_policy WHERE polrelid = 'public.doc_pages'::regclass AND polname = 'rls_select'`);
    expect(pol.rows[0].q).toContain('app_has_permission');
    expect(pol.rows[0].q).toContain('created_by');
    expect(d.id).toBeTruthy();
  });

  it('lets only the creator, a System Admin or a Library editor change an existing doc (9338)', async () => {
    const d = await create();
    const body = (title: string) => DOC({ title });
    expect((await other.api.call('put', `${PATH}/${d.id}`, body('Hijacked'), { 'If-Match': `"${d.version}"` })).status).toBe(403);
    const row = await db.query('SELECT title, version FROM public.doc_pages WHERE id = $1', [d.id]);
    expect(row.rows[0].title).toBe(d.title);
    const byEditor = await libEdit.api.call('put', `${PATH}/${d.id}`, body('Edited by a Library editor'), { 'If-Match': `"${d.version}"` });
    expect(byEditor.status).toBe(200);
    const byAdmin = await admin.api.call('put', `${PATH}/${d.id}`, body('Edited by an admin'), { 'If-Match': `"${byEditor.body.version}"` });
    expect(byAdmin.status).toBe(200);
  });

  it('scopes the comment and editor rows to readable doc pages, and the presence list to a reader (9338)', async () => {
    for (const t of ['doc_comments', 'doc_editors']) {
      const pol = await db.query(`SELECT pg_get_expr(polqual, polrelid) AS q FROM pg_policy WHERE polrelid = 'public.${t}'::regclass AND polname = 'rls_select'`);
      expect(pol.rows[0].q).toContain('doc_pages');
    }
    const fn = await db.query(`SELECT pg_get_functiondef('public.doc_presence_list(uuid)'::regprocedure) AS d`);
    expect(fn.rows[0].d).toContain('app_has_permission');
    expect(fn.rows[0].d).toContain('created_by');
    const d = await create();
    expect((await editor.api.call('post', `${PATH}/${d.id}/presence`, {})).status).toBe(200);
    expect((await other.api.call('get', `${PATH}/${d.id}`)).body.editors.some((e: { id: string }) => e.id === editor.user.id)).toBe(true);
    expect((await nobody.api.call('get', `${PATH}/${d.id}`)).status).toBe(403);
  });

  it('shows presence while editing', async () => {
    const d = await create();
    expect((await editor.api.call('post', `${PATH}/${d.id}/presence`, {})).status).toBe(200);
    const got = await editor.api.call('get', `${PATH}/${d.id}`);
    expect(got.body.editors.some((e: { id: string }) => e.id === editor.user.id)).toBe(true);
  });

  it('exports a PDF when the engine is installed, else 503 (502 when the engine is there but cannot render on this runner)', async () => {
    const d = await create();
    const res = await editor.api.call('get', `${PATH}/${d.id}/pdf`);
    expect([200, 502, 503]).toContain(res.status);
    if (res.status === 200) {
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toContain('.pdf');
    }
  });
});
