import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G, PROC, createRec, recPath, team } from './reg-helpers';
import { putUiFeatures } from './ui-features-write';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * ENG-27 (migrations 3120, 3121, 3123): one shared comment door (comment_post) and one thread-action door (comment_thread_action: react, unreact, resolve, unresolve). The same script runs with the switch off (the legacy doors) and on (the shared bodies) and the
 * observable result must be identical: statuses, the comment shape, the mentions kept, the notification, the audit action. The suite puts the switch back off. Region 7.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await putUiFeatures(admin, { sections: { comment_engine: { enabled: false } }, reason: 'ENG-27 test done' });
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const shape = (c: { status: number; body: Record<string, unknown> }) => ({
  status: c.status,
  parent: c.body.parent_id === undefined ? undefined : c.body.parent_id === null ? 'none' : 'set',
  cell: c.body.cell_key ?? null,
  rejection: c.body.is_rejection_note,
  mentions: Array.isArray(c.body.mentions) ? c.body.mentions.length : undefined,
  code: c.body.code,
});

async function script(enabled: boolean): Promise<unknown[]> {
  expect((await putUiFeatures(admin, { sections: { comment_engine: { enabled } }, reason: `ENG-27 test ${enabled ? 'on' : 'off'}` })).status).toBe(200);
  const author = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  const peer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
  const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  const task = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
  const out: unknown[] = [];
  const post = (who: Actor, path: string, body: unknown) => who.api.call('post', path, body);

  const tp = `/tasks/${task}/comments`;
  const top = await post(author, tp, { body: 'task note', mention_user_ids: [peer.user.id, stranger.user.id] });
  out.push(shape(top));
  out.push(shape(await post(peer, tp, { body: 'answer', parent_id: top.body.id, cell_key: 'actual_date' })));
  out.push(shape(await post(peer, tp, { body: 'second level', parent_id: (await post(peer, tp, { body: 'x', parent_id: top.body.id })).body.id })));
  out.push(shape(await post(author, tp, { body: '   ' })));
  out.push(shape(await post(stranger, tp, { body: 'not mine' })));
  out.push(shape(await post(author, tp, { body: 'bad parent', parent_id: '00000000-0000-0000-0000-000000000000' })));
  out.push((await author.api.call('get', tp)).body.items.length);
  // thread actions (3123): react twice (idempotent), a second reactor, a stranger, a bad emoji, unreact, resolve, unresolve, resolve again
  const act = (who: Actor, method: 'delete' | 'patch' | 'get' | 'put' | 'post', path: string, body?: unknown) => who.api.call(method, path, body);
  out.push((await act(peer, 'put', `/comments/${top.body.id}/reactions`, { emoji: '👍' })).status);
  out.push((await act(peer, 'put', `/comments/${top.body.id}/reactions`, { emoji: '👍' })).status);
  out.push((await act(author, 'put', `/comments/${top.body.id}/reactions`, { emoji: '👍' })).status);
  out.push((await act(stranger, 'put', `/comments/${top.body.id}/reactions`, { emoji: '👍' })).status);
  out.push((await act(peer, 'put', `/comments/${top.body.id}/reactions`, { emoji: '🎉' })).status);
  out.push((await act(author, 'delete', `/comments/${top.body.id}/reactions`, { emoji: '👍' })).status);
  out.push((await act(stranger, 'put', `/comments/${top.body.id}/resolved`)).status);
  out.push((await act(peer, 'put', `/comments/${top.body.id}/resolved`)).status);
  out.push((await act(peer, 'delete', `/comments/${top.body.id}/resolved`)).status);
  out.push((await act(peer, 'put', `/comments/${top.body.id}/resolved`)).status);
  const thread = (await author.api.call('get', tp)).body.items[0];
  out.push({ reactions: thread.reactions, resolved: thread.resolved !== null, resolved_by_peer: thread.resolved?.by?.id === peer.user.id });
  const notes = await db.query(`SELECT title FROM notifications WHERE user_id = ANY($1::uuid[]) ORDER BY title`, [[peer.user.id, stranger.user.id]]);
  out.push(notes.rows.map((r: { title: string }) => r.title).filter((t) => t === 'You were mentioned' || t === 'Reply to your comment').sort());
  const audit = await db.query(`SELECT action, count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'task_comment' GROUP BY action`, [task]);
  out.push(audit.rows);

  const t = await team(app, db, 'procurement', 'procurement', REGION);
  const reader = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [REGION], modules: null });
  const outsider = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [1], modules: null });
  const rec = await createRec(t, PROC);
  const rp = recPath('procurement', rec.id, '/comments');
  const rtop = await post(t.entry, rp, { body: 'record note', mention_user_ids: [reader.user.id, outsider.user.id] });
  out.push(shape(rtop));
  out.push(shape(await post(reader, rp, { body: 'reply', parent_id: rtop.body.id })));
  out.push(shape(await post(t.entry, rp, { body: 'field', cell_key: 'quantity' })));
  out.push(shape(await post(t.entry, rp, { body: '' })));
  out.push(shape(await post(outsider, rp, { body: 'not mine' })));
  out.push((await reader.api.call('get', rp)).body.items.length);
  const raudit = await db.query(`SELECT action, count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'register_record_comment' GROUP BY action`, [rec.id]);
  out.push(raudit.rows);
  const rnotes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = ANY($1::uuid[]) AND title = 'You were mentioned' AND link LIKE $2`, [[reader.user.id, outsider.user.id], `%${rec.id}%`]);
  out.push(rnotes.rows[0].n);
  return out;
}

describe('shared comment engine (3121, 3123)', () => {
  it('is off by default and the shared body gives the same result as the two legacy doors', async () => {
    expect((await db.query(`SELECT public.comment_engine_enabled() AS on`)).rows[0].on).toBe(false);
    const off = await script(false);
    expect((await db.query(`SELECT public.comment_engine_enabled() AS on`)).rows[0].on).toBe(false);
    const on = await script(true);
    expect((await db.query(`SELECT public.comment_engine_enabled() AS on`)).rows[0].on).toBe(true);
    expect(on).toEqual(off);
    // the legacy outcomes the script pins (so a drift of both bodies is caught too)
    expect(off[0]).toMatchObject({ status: 201, parent: 'none', mentions: 1 });
    expect(off[1]).toMatchObject({ status: 201, parent: 'set', cell: 'actual_date' });
    expect(off[2]).toMatchObject({ status: 422 });
    expect(off[3]).toMatchObject({ status: 422 });
    expect(off[4]).toMatchObject({ status: 404 });
  });
});
