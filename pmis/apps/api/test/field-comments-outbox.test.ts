import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask } from './wf-helpers';

/**
 * Field mode comments outbox (WH-5, contract 0.15.1595): a comment sent from the offline queue carries its action id as Idempotency-Key. A replay after a lost answer
 * returns the first comment and writes no second one; the same key with another body is refused; a call without the header behaves as before.
 */
const REGION = 7;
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
afterAll(async () => { await db.end(); await app.close(); });

const count = async (): Promise<number> => Number((await db.query('SELECT count(*)::int AS n FROM comments WHERE task_id = $1', [task])).rows[0].n);

describe('POST /tasks/{id}/comments with Idempotency-Key', () => {
  it('a replay with the same key and body returns the first comment and writes one row', async () => {
    const key = `fc-${Date.now()}-a`;
    const first = await a.api.call('post', `/tasks/${task}/comments`, { body: 'Offline note' }, { 'Idempotency-Key': key });
    expect(first.status).toBe(201);
    const again = await a.api.call('post', `/tasks/${task}/comments`, { body: 'Offline note' }, { 'Idempotency-Key': key });
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    expect(await count()).toBe(1);
  });

  it('the same key with another body is refused; no header writes a new comment each time', async () => {
    const key = `fc-${Date.now()}-b`;
    expect((await a.api.call('post', `/tasks/${task}/comments`, { body: 'One' }, { 'Idempotency-Key': key })).status).toBe(201);
    const clash = await a.api.call('post', `/tasks/${task}/comments`, { body: 'Two' }, { 'Idempotency-Key': key });
    expect(clash.status).toBe(422);
    const before = await count();
    await a.api.call('post', `/tasks/${task}/comments`, { body: 'Plain' });
    await a.api.call('post', `/tasks/${task}/comments`, { body: 'Plain' });
    expect(await count()).toBe(before + 2);
  });
});
