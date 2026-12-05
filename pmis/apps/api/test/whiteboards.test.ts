import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Whiteboards (migration 0835, N-096). Everyone signed in reads; documents.edit changes; a note keeps its place, colour and branch; boards and notes are hidden, never deleted;
 * a System Admin switches the section with a reason, If-Match and audit. The suite puts the setting back to its default.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let writer: Actor;
let reader: Actor;
const REASON = 'Whiteboards for rollout planning';
const DEFAULT = { enabled: true, max_notes: 200 };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  writer = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('documents', 'edit')], regions: null, modules: null });
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'whiteboard.canvas'`, [JSON.stringify(DEFAULT)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

describe('Whiteboards (0835)', () => {
  it('everyone reads the settings, only a System Admin edits (reason, If-Match, audit), a signed-out caller gets 401', async () => {
    for (const [who, can] of [[reader, false], [admin, true]] as [Actor, boolean][]) {
      const r = await who.api.call('get', '/settings/whiteboard');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ...DEFAULT, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/whiteboard')).status).toBe(401);
    const tag = etag(await admin.api.call('get', '/settings/whiteboard'));
    const put = (who: Actor, body: unknown, t?: string) => who.api.call('put', '/settings/whiteboard', body, t === undefined ? {} : { 'If-Match': t });
    expect((await put(reader, { ...DEFAULT, reason: REASON }, tag)).status).toBe(403);
    expect((await put(admin, { ...DEFAULT, reason: REASON })).status).toBe(428);
    expect((await put(admin, { enabled: true, max_notes: 5, reason: REASON }, tag)).status).toBe(422);
    const ok = await put(admin, { enabled: true, max_notes: 20, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    expect((await put(admin, { enabled: true, max_notes: 20, reason: REASON }, etag(ok))).status).toBe(409);
    const rows = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'whiteboard_update' AND entity_id = 'whiteboard.canvas' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ max_notes: 20 });
    await put(admin, { ...DEFAULT, reason: REASON }, etag(ok));
  });

  it('a writer makes a board and notes, moves and recolours a note, branches one from another, and hides them; a reader only reads', async () => {
    expect((await reader.api.call('post', '/whiteboards', { title: 'Wave 2' })).status).toBe(403);
    const board = await writer.api.call('post', '/whiteboards', { title: 'Wave 2 rollout' });
    expect(board.status).toBe(201);
    const bid = (board.body as { id: string }).id;
    const root = await writer.api.call('post', `/whiteboards/${bid}/notes`, { body: 'Tower survey', x: 100, y: 80 });
    expect(root.status).toBe(201);
    expect(root.body).toMatchObject({ color: 'yellow', x: 100, y: 80, version: 1 });
    const rid = (root.body as { id: string }).id;
    const child = await writer.api.call('post', `/whiteboards/${bid}/notes`, { body: 'Power', x: 300, y: 80, color: 'green', parent_id: rid });
    expect(child.status).toBe(201);
    const cid = (child.body as { id: string }).id;
    const moved = await writer.api.call('patch', `/whiteboard-notes/${rid}`, { body: 'Tower survey', color: 'blue', x: 150, y: 90, parent_id: null, version: 1 });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ color: 'blue', x: 150, version: 2 });
    expect([409, 412]).toContain((await writer.api.call('patch', `/whiteboard-notes/${rid}`, { body: 'x', color: 'blue', x: 1, y: 1, parent_id: null, version: 1 })).status);
    expect((await writer.api.call('patch', `/whiteboard-notes/${rid}`, { body: 'Tower survey', color: 'blue', x: 150, y: 90, parent_id: null, version: 2 })).status).toBe(409);
    expect((await writer.api.call('patch', `/whiteboard-notes/${rid}`, { body: 'Tower survey', color: 'blue', x: 150, y: 90, parent_id: cid, version: 2 })).status).toBe(422);
    const read = await reader.api.call('get', `/whiteboards/${bid}`);
    expect(read.status).toBe(200);
    expect((read.body as { notes: unknown[] }).notes).toHaveLength(2);
    expect((await reader.api.call('post', `/whiteboard-notes/${cid}/hide`)).status).toBe(403);
    expect((await writer.api.call('post', `/whiteboard-notes/${rid}/hide`)).status).toBe(200);
    const after = await reader.api.call('get', `/whiteboards/${bid}`);
    expect((after.body as { notes: { id: string; parent_id: string | null }[] }).notes).toEqual([expect.objectContaining({ id: cid, parent_id: null })]);
    expect((await writer.api.call('post', `/whiteboards/${bid}/hide`)).status).toBe(200);
    expect((await reader.api.call('get', `/whiteboards/${bid}`)).status).toBe(404);
    const kept = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM whiteboard_notes WHERE board_id = $1`, [bid]);
    expect(kept[0]?.n).toBe('2');
  });

  it('refuses a place off the canvas, an unknown colour, a long note, a parent from another board, and a board over the note limit', async () => {
    const a = (await writer.api.call('post', '/whiteboards', { title: 'A' })).body as { id: string };
    const b = (await writer.api.call('post', '/whiteboards', { title: 'B' })).body as { id: string };
    const n = (await writer.api.call('post', `/whiteboards/${a.id}/notes`, { body: 'one', x: 0, y: 0 })).body as { id: string };
    const add = (id: string, body: unknown) => writer.api.call('post', `/whiteboards/${id}/notes`, body);
    expect((await add(a.id, { body: 'x', x: 5001, y: 0 })).status).toBe(422);
    expect((await add(a.id, { body: 'x', x: 0, y: 0, color: 'red' })).status).toBe(422);
    expect((await add(a.id, { body: 'x'.repeat(301), x: 0, y: 0 })).status).toBe(422);
    expect((await add(b.id, { body: 'x', x: 0, y: 0, parent_id: n.id })).status).toBe(422);
    const tag = etag(await admin.api.call('get', '/settings/whiteboard'));
    const ok = await admin.api.call('put', '/settings/whiteboard', { enabled: true, max_notes: 10, reason: REASON }, { 'If-Match': tag });
    for (let i = 0; i < 9; i++) expect((await add(a.id, { body: `n${i}`, x: i, y: 0 })).status).toBe(201);
    expect((await add(a.id, { body: 'over', x: 0, y: 0 })).status).toBe(422);
    await admin.api.call('put', '/settings/whiteboard', { ...DEFAULT, reason: REASON }, { 'If-Match': etag(ok) });
  });
});
