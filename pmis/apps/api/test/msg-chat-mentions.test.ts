import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

interface Team { boss: TestUser; emp: TestUser; stranger: TestUser; bossApi: Api; empApi: Api; strangerApi: Api }

/** A manager with one report, and a third person who is neither. */
async function team(): Promise<Team> {
  const boss = await makeUser(db, { assigned: true });
  const emp = await makeUser(db, { assigned: true });
  const stranger = await makeUser(db, { assigned: true });
  await db.query('UPDATE users SET manager_id = $1 WHERE id = $2', [boss.id, emp.id]);
  return { boss, emp, stranger, bossApi: await loggedIn(app, boss), empApi: await loggedIn(app, emp), strangerApi: await loggedIn(app, stranger) };
}

const notifications = async (userId: string) =>
  (await db.query(`SELECT kind, title, link FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC`, [userId])).rows;

describe('FT-10 chat @mentions', () => {
  it('mentions the other participant by @token and by explicit id, and notifies them', async () => {
    const t = await team();
    // @token in the first message: the boss is mentioned and notified with a link to the thread.
    const created = await t.empApi.call('post', '/messages/threads', {
      to_user_id: t.boss.id, subject: 'Leave request', body: `Hi @${t.boss.employeeId}, may I take two days?`,
    });
    expect(created.status).toBe(201);
    const id: string = created.body.id;
    expect(created.body.original.mentions).toEqual([{ id: t.boss.id, display_name: t.boss.name, employee_id: t.boss.employeeId }]);
    const notes = await notifications(t.boss.id);
    expect(notes[0]).toEqual({ kind: 'mention', title: 'You were mentioned', link: `/messages/${id}` });
    // An explicit id in a reply mentions the same way.
    const r1 = await t.bossApi.call('post', `/messages/threads/${id}/replies`, { body: 'Approved.', mention_user_ids: [t.emp.id] });
    expect(r1.status).toBe(201);
    expect(r1.body.replies[0].mentions).toEqual([{ id: t.emp.id, display_name: t.emp.name, employee_id: t.emp.employeeId }]);
    expect((await notifications(t.emp.id))[0]).toEqual({ kind: 'mention', title: 'You were mentioned', link: `/messages/${id}` });
  });

  it('drops a mention of someone outside the thread silently, and never mentions the author', async () => {
    const t = await team();
    const created = await t.empApi.call('post', '/messages/threads', {
      to_user_id: t.boss.id, subject: 'Hi', body: `Hi @${t.stranger.employeeId} and @${t.emp.employeeId}`,
      mention_user_ids: [t.stranger.id, t.emp.id],
    });
    expect(created.status).toBe(201);
    expect(created.body.original.mentions).toEqual([]);
    expect(await notifications(t.stranger.id)).toEqual([]);
  });

  it('answers 401 without a session and 422 on a bad mention list', async () => {
    const t = await team();
    expect((await new Api(app).raw('get', '/messages/threads')).status).toBe(401);
    const id: string = (await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Hi', body: 'hello' })).body.id;
    expect((await t.empApi.call('post', `/messages/threads/${id}/replies`, { body: 'x', mention_user_ids: ['nope'] })).status).toBe(422);
    expect((await t.empApi.call('post', `/messages/threads/${id}/replies`, { body: 'x', mention_user_ids: Array.from({ length: 21 }, () => t.boss.id) })).status).toBe(422);
  });
});
