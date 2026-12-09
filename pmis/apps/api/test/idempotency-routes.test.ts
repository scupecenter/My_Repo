import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask } from './wf-helpers';

/** The audit of the queued POST routes (migration 1406): a replay with the same Idempotency-Key answers the first answer and writes nothing twice. */
const REGION = 5;
const TAG = `${Date.now()}`;
let app: NestExpressApplication;
let db: PgClient;
let a: Actor;
let task: string;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
  task = await makeTask(db, await makeSite(db, REGION), 'A1', 'open');
});
afterAll(async () => {
  await db.query(`DELETE FROM idempotency_keys WHERE id LIKE $1`, [`${a.user.id}|%`]);
  await db.end();
  await app.close();
});

describe('replayed queue actions', () => {
  it('a task comment sent twice with one key is stored once; another key stores another', async () => {
    const h = { 'Idempotency-Key': `comment-${TAG}` };
    const one = await a.api.call('post', `/tasks/${task}/comments`, { body: 'queued note' }, h);
    const two = await a.api.call('post', `/tasks/${task}/comments`, { body: 'queued note' }, h);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.body.id).toBe(one.body.id);
    const n = await db.query(`SELECT count(*)::int AS n FROM comments WHERE task_id = $1 AND body = 'queued note'`, [task]);
    expect(n.rows[0].n).toBe(1);
    const other = await a.api.call('post', `/tasks/${task}/comments`, { body: 'queued note' }, { 'Idempotency-Key': `comment-b-${TAG}` });
    expect(other.body.id).not.toBe(one.body.id);
  });

  it('the same key with another body is refused (422)', async () => {
    const h = { 'Idempotency-Key': `comment-body-${TAG}` };
    expect((await a.api.call('post', `/tasks/${task}/comments`, { body: 'first body' }, h)).status).toBe(201);
    expect((await a.api.call('post', `/tasks/${task}/comments`, { body: 'second body' }, h)).status).toBe(422);
  });

  it('a checklist item sent twice with one key is added once', async () => {
    const h = { 'Idempotency-Key': `check-${TAG}` };
    const one = await a.api.call('post', `/tasks/${task}/checklist`, { label: 'Earthing checked' }, h);
    const two = await a.api.call('post', `/tasks/${task}/checklist`, { label: 'Earthing checked' }, h);
    expect(one.status).toBe(201);
    expect(two.body.id).toBe(one.body.id);
    const list = (await a.api.call('get', `/tasks/${task}/checklist`)).body;
    expect(list.total).toBe(1);
  });

  it('without a key nothing changes: two comments are two comments', async () => {
    const x = await a.api.call('post', `/tasks/${task}/comments`, { body: 'no key' });
    const y = await a.api.call('post', `/tasks/${task}/comments`, { body: 'no key' });
    expect(y.body.id).not.toBe(x.body.id);
  });
});
