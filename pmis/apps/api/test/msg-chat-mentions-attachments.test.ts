import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDbFor, TestUser } from './helpers';

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CMEN as string });
  db = await superDbFor('CMEN');
  // Attachments link only while the messaging switch is on (the 8056 union-door check); the 4256-era flow predates it.
  await db.query(`UPDATE settings SET value = jsonb_build_object('enabled', true), updated_at = now() WHERE key = 'messaging.features'`);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = jsonb_build_object('enabled', false), updated_at = now() WHERE key = 'messaging.features'`);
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

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, 1)]);
const upload = (api: Api, threadId: string | null, buf: Buffer, name = 'report.pdf') =>
  api.call('post', threadId ? `/messages/threads/${threadId}/attachments` : '/messages/attachments')
    .attach('file', buf, { filename: name, contentType: 'application/octet-stream' });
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

describe('FT-10 chat attachments', () => {
  it('uploads a file, links it to a reply, and serves it to the other participant only', async () => {
    const t = await team();
    const id: string = (await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Report', body: 'See the file.' })).body.id;
    const up = await upload(t.empApi, id, PDF);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ original_name: 'report.pdf', mime_type: 'application/pdf' });
    const attId: string = up.body.id;
    const r1 = await t.empApi.call('post', `/messages/threads/${id}/replies`, { body: 'Attached.', attachment_ids: [attId] });
    expect(r1.status).toBe(201);
    expect(r1.body.replies[0].attachments).toEqual([{ id: attId, original_name: 'report.pdf', ext: 'pdf', mime_type: 'application/pdf', size_bytes: PDF.length }]); // ext rides along on the M1 DTO
    // the other participant downloads it; a stranger gets 404
    const dl = await request(app.getHttpServer()).get(`/api/v1/messages/threads/${id}/attachments/${attId}`)
      .set('Cookie', `pmis_session=${t.bossApi.token}`).set('X-Forwarded-For', t.bossApi.ip);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toBe('application/pdf');
    expect((await t.strangerApi.call('get', `/messages/threads/${id}/attachments/${attId}`)).status).toBe(404);
    // the same file cannot be linked to a second message: the claim door refuses it (2100 check_violation -> 422; the
    // 4256-era link door silently skipped it - the refusal is the tighten-only contract)
    const r2 = await t.empApi.call('post', `/messages/threads/${id}/replies`, { body: 'Again.', attachment_ids: [attId] });
    expect(r2.status).toBe(422);
  });

  it('stages a file with no thread yet and links it to the first message on start', async () => {
    const t = await team();
    const up = await upload(t.empApi, null, PDF, 'plan.pdf');
    expect(up.status).toBe(201);
    const created = await t.empApi.call('post', '/messages/threads', {
      to_user_id: t.boss.id, subject: 'Plan', body: 'Here it is.', attachment_ids: [up.body.id],
    });
    expect(created.status).toBe(201);
    expect(created.body.original.attachments).toHaveLength(1);
    expect(created.body.original.attachments[0].original_name).toBe('plan.pdf');
  });

  it('refuses an executable, an oversize file, and an upload from a stranger', async () => {
    const t = await team();
    const id: string = (await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Hi', body: 'hello' })).body.id;
    expect((await upload(t.empApi, id, EXE, 'report.pdf')).status).toBe(422);
    expect((await upload(t.empApi, id, Buffer.alloc(26 * 1024 * 1024, 1), 'big.pdf')).status).toBe(413);
    expect((await upload(t.strangerApi, id, PDF)).status).toBe(404);
    expect((await upload(t.strangerApi, null, PDF)).status).toBe(201); // staging needs no thread; the file stays invisible until linked
    expect((await new Api(app).raw('post', '/messages/attachments')).status).toBe(401);
  });

  it('keeps the old msg_reply / msg_start signatures working (db-security cases use them)', async () => {
    const t = await team();
    const id: string = (await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Hi', body: 'hello' })).body.id;
    // the 2-arg call runs as the employee (the actor is set for this transaction only)
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [t.emp.id]);
      const r = await db.query(`SELECT msg_reply($1::uuid, 'old-style reply') IS NOT NULL AS ok`, [id]);
      expect(r.rows[0].ok).toBe(true);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
    const n = await db.query('SELECT count(*)::int AS n FROM messages WHERE thread_id = $1', [id]);
    expect(n.rows[0].n).toBe(2);
  });
});
