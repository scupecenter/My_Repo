import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDb } from './helpers';

// U-16: GET /me/conversations/unread reads each store by its own rule (no table, no key of its own).
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await app.close(); await db.end(); });

describe('GET /me/conversations/unread', () => {
  it('needs a signed-in session', async () => {
    expect((await new Api(app).raw('get', '/me/conversations/unread')).status).toBe(401);
  });

  it('counts an unread thread for the receiver only, and clears it when the thread is read', async () => {
    const boss = await makeUser(db, { assigned: true });
    const emp = await makeUser(db, { assigned: true });
    await db.query('UPDATE users SET manager_id = $1 WHERE id = $2', [boss.id, emp.id]);
    const bossApi = await loggedIn(app, boss);
    const empApi = await loggedIn(app, emp);
    const started = await empApi.call('post', '/messages/threads', { to_user_id: boss.id, subject: 'Leave', body: 'Two days next week?' });
    expect(started.status).toBe(201);
    const mine = await empApi.call('get', '/me/conversations/unread');
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ messages: 0, announcements: 0, mentions: 0, total: 0 });
    const theirs = await bossApi.call('get', '/me/conversations/unread');
    expect(theirs.body).toEqual({ messages: 1, announcements: 0, mentions: 0, total: 1 });
    await bossApi.call('post', `/messages/threads/${started.body.id}/read`);
    expect((await bossApi.call('get', '/me/conversations/unread')).body.total).toBe(0);
  });
});
