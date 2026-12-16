import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDbFor, TestUser } from './helpers';

// Settings > Messaging (messaging.features) limits on the chat-file upload of a thread (POST /messages/threads/:id/attachments):
// the size and the type list of the settings apply once the switch is on, 25 MB stays the ceiling, and while it is off nothing changes.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CATT as string });
  db = await superDbFor('CATT');
});
afterAll(async () => {
  await setFeatures({ enabled: false });
  await app.close();
  await db.end();
});

const FEATURES = {
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 1,
  allowed_attachment_types: ['pdf', 'png'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id',
};
const setFeatures = (over: Record<string, unknown>) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify({ ...FEATURES, ...over })]);

const PDF = (extra = 0) => Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n'), Buffer.alloc(extra, 32)]);
const TXT = Buffer.from('plain text file');
const send = (api: Api, threadId: string, buf: Buffer, name: string, type: string) =>
  api.call('post', `/messages/threads/${threadId}/attachments`).attach('file', buf, { filename: name, contentType: type });

async function pair(): Promise<{ boss: TestUser; emp: TestUser; empApi: Api; threadId: string }> {
  const boss = await makeUser(db, { assigned: true });
  const emp = await makeUser(db, { assigned: true });
  await db.query('UPDATE users SET manager_id = $1 WHERE id = $2', [boss.id, emp.id]);
  const empApi = await loggedIn(app, emp);
  const created = await empApi.call('post', '/messages/threads', { to_user_id: boss.id, subject: 'Files', body: 'hello' });
  expect(created.status).toBe(201);
  return { boss, emp, empApi, threadId: created.body.id as string };
}

describe('thread upload follows the messaging settings', () => {
  it('refuses a type outside the settings list and a file over the settings size; accepts one inside both', async () => {
    await setFeatures({});
    const t = await pair();
    const txt = await send(t.empApi, t.threadId, TXT, 'notes.txt', 'text/plain');
    expect(txt.status).toBe(422);
    expect(txt.body.reason ?? txt.body.extra?.reason ?? txt.body.code).toBeTruthy();
    const big = await send(t.empApi, t.threadId, PDF(1024 * 1024 + 10), 'big.pdf', 'application/pdf');
    expect(big.status).toBe(413);
    const ok = await send(t.empApi, t.threadId, PDF(), 'ok.pdf', 'application/pdf');
    expect(ok.status).toBe(201);
  });

  it('a larger setting does not lift the 25 MB ceiling, and an allowed list that names the type lets it in', async () => {
    await setFeatures({ max_attachment_size_mb: 100, allowed_attachment_types: ['pdf', 'txt'] });
    const t = await pair();
    expect((await send(t.empApi, t.threadId, TXT, 'notes.txt', 'text/plain')).status).toBe(201);
    const over = await send(t.empApi, t.threadId, PDF(25 * 1048576), 'huge.pdf', 'application/pdf');
    expect(over.status).toBe(413);
  });

  it('the older uploads path follows the same settings size, type list and count (12245)', async () => {
    await setFeatures({ max_attachments_per_message: 1 });
    const t = await pair();
    const up = (buf: Buffer, name: string, type: string) =>
      t.empApi.call('post', '/messages/uploads').attach('file', buf, { filename: name, contentType: type });
    expect((await up(TXT, 'notes.txt', 'text/plain')).status).toBe(422);
    expect((await up(PDF(1024 * 1024 + 10), 'big.pdf', 'application/pdf')).status).toBe(413);
    const one = await up(PDF(), 'one.pdf', 'application/pdf');
    expect(one.status).toBe(201);
    const two = await up(PDF(), 'two.pdf', 'application/pdf');
    expect(two.status).toBe(201);
    // The settings count (1) binds whichever path staged the files.
    const over = await t.empApi.call('post', `/messages/threads/${t.threadId}/replies`,
      { body: 'two files', attachment_ids: [one.body.id, two.body.id] });
    expect(over.status).toBe(422);
    const sent = await t.empApi.call('post', `/messages/threads/${t.threadId}/replies`,
      { body: 'one file', attachment_ids: [one.body.id] });
    expect(sent.status).toBe(201);
  });

  it('while the messaging switch is off, the default of the chat upload stands (txt allowed, 25 MB)', async () => {
    await setFeatures({ enabled: false, max_attachment_size_mb: 1, allowed_attachment_types: ['png'] });
    const t = await pair();
    expect((await send(t.empApi, t.threadId, TXT, 'notes.txt', 'text/plain')).status).toBe(201);
    expect((await send(t.empApi, t.threadId, PDF(1024 * 1024 + 10), 'two.pdf', 'application/pdf')).status).toBe(201);
  });
});
