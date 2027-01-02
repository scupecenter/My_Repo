import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, grantProfile, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

// The Connect Ask assistant surface (migration 8080, contract 0.15.9881; design docs/spec/connect-ask.md): the guarded
// master door connect.features.ask (OFF by default: no Ask entry, no question processed), the ask_ask door (a missing
// thread opens a conversation; refuses while off, past the asker's View scope with the plain sentence, or over the
// daily cap), per-person private conversations (owner-only RLS; a stranger reads nothing), the answer-writer door
// (citations or no answer; the engine calls it when it lands), share-to-thread through the ordinary reply door, the
// retention sweep, the audit rows, and the settings door. Stacked on the M1/M2 + ... + external chain.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CASK as string });
  db = await superDbFor('CASK');
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const MSG_ON = { enabled: true, allow_edit: true, allow_delete: true, allow_forward: true, show_read_state: true };
const ASK_ON = { enabled: true, daily_questions_per_user: 100, conversation_retention_days: 90, allow_share_to_thread: true };
// 9939: the single ask.features set governs the switch and daily cap for every
// surface including Connect; connect.features.ask keeps retention/share/scope.
const askOn = async (over: Record<string, unknown> = {}) => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.ask'`, [JSON.stringify({ ...ASK_ON, ...over })]);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'ask.features'`,
    [JSON.stringify({ enabled: true, daily_questions_per_user: over.daily_questions_per_user ?? 100 })]);
};
const askOff = async () => {
  await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.ask'`);
  await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'ask.features'`);
};

beforeAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(MSG_ON)]);
  await askOn();
});

/** A user holding View on one in-scope register module (the scope check passes) and one holding nothing. */
async function viewerPair(): Promise<{ v: TestUser; p: TestUser; vApi: Api; pApi: Api }> {
  const v = await makeUser(db, { assigned: true });
  await grantProfile(db, v.id, [['acceptance_tests', 'view']]);
  const p = await makeUser(db, { assigned: true });
  return { v, p, vApi: await loggedIn(app, v), pApi: await loggedIn(app, p) };
}

const ask = (api: Api, question: string, thread_id?: string) =>
  api.call('post', '/connect/ask/questions', thread_id ? { thread_id, question } : { question });

describe('the connect.features.ask switch', () => {
  it('is off by default: the features read is closed and no question is processed', async () => {
    await askOff();
    const q = await viewerPair();
    expect((await q.vApi.call('get', '/connect/ask/features')).body.enabled).toBe(false);
    const r = await ask(q.vApi, 'open incidents?');
    expect(r.status).toBe(403);
    expect((await q.vApi.call('get', '/connect/ask/threads')).body).toEqual([]);
    await askOn();
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    const q = await viewerPair();
    const plain = await q.pApi.call('get', '/settings/connect-ask');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    expect(plain.body.modules_in_scope).toContain('acceptance_tests');
    await q.pApi.stepUp(q.p.password);
    expect((await q.pApi.call('put', '/settings/connect-ask', { reason: 'Not allowed', value: { enabled: false } }, { 'If-Match': plain.headers['etag'] as string })).status).toBe(403);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-ask');
    const tag = cur.headers['etag'] as string;
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'Bad cap', value: { daily_questions_per_user: 0 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'Bad retention', value: { conversation_retention_days: 400 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'Bad scope', value: { modules_in_scope: ['BAD KEY!'] } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'No match', value: { enabled: true } })).status).toBe(428);
    expect((await admin.call('put', '/settings/connect-ask', { reason: 'Stale', value: { enabled: true } }, { 'If-Match': '999999' })).status).toBe(412);
    const ok = await admin.call('put', '/settings/connect-ask', { reason: 'Set the Ask module for the test', value: { daily_questions_per_user: 50 } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    // 9939: the daily cap is governed by the single ask.features set (100 here);
    // the Connect value is the pre-Ask fallback only.
    expect(ok.body.daily_questions_per_user).toBe(100);
    const audit = await db.query(`SELECT action, reason FROM audit_log WHERE action = 'connect_ask_update' ORDER BY at DESC LIMIT 1`);
    expect(audit.rows[0]?.reason).toBe('Set the Ask module for the test');
  });
});

describe('ask_ask', () => {
  it('a user with no View on any in-scope module gets the plain no-access sentence, never a hint', async () => {
    const q = await viewerPair();
    const r = await ask(q.pApi, 'how many open incidents?');
    expect(r.status).toBe(403);
    expect(r.body.detail).toBe('You do not have View on this data.');
  });

  it('a scoped user asks: a new conversation opens titled from the question, audited', async () => {
    const q = await viewerPair();
    const r = await ask(q.vApi, 'open incidents in Al Waha?');
    expect(r.status).toBe(200);
    expect(r.body.thread_id).toBeTruthy();
    // 9939: the one Ask engine is present, so the bridge writes its answer
    // through ask_answer_write in the same call.
    expect(r.body.answer.written).toBe(true);
    const threads = (await q.vApi.call('get', '/connect/ask/threads')).body as { id: string; title: string; message_count: number }[];
    expect(threads.map((t) => t.id)).toContain(r.body.thread_id);
    expect(threads.find((t) => t.id === r.body.thread_id)?.title).toBe('open incidents in Al Waha?');
    const audit = await db.query(`SELECT actor_id FROM audit_log WHERE action = 'ask_question' AND entity_id = $1`, [r.body.thread_id]);
    expect(audit.rows[0]?.actor_id).toBe(q.v.id);
  });

  it('follow-ups keep the conversation; the daily cap refuses 429', async () => {
    await askOn({ daily_questions_per_user: 2 });
    const q = await viewerPair();
    const first = await ask(q.vApi, 'first question');
    expect(first.status).toBe(200);
    const second = await ask(q.vApi, 'and the follow-up?', first.body.thread_id);
    expect(second.status).toBe(200);
    expect(second.body.thread_id).toBe(first.body.thread_id);
    const third = await ask(q.vApi, 'one too many');
    expect(third.status).toBe(429); // the one Ask daily-cap refusal, identical on every door
    const threads = (await q.vApi.call('get', '/connect/ask/threads')).body as { id: string; message_count: number }[];
    expect(threads.find((t) => t.id === first.body.thread_id)?.message_count).toBe(4); // 2 questions + 2 engine answers (9939)
    await askOn();
  });

  it('an empty question refuses 422', async () => {
    const q = await viewerPair();
    expect((await q.vApi.call('post', '/connect/ask/questions', { question: '  ' })).status).toBe(422);
  });
});

describe('per-person privacy', () => {
  it('nobody else reads, lists, asks into or drops another person\'s conversation', async () => {
    const q = await viewerPair();
    const r = await ask(q.vApi, 'private conversation');
    const tid = r.body.thread_id as string;
    const other = await makeUser(db, { assigned: true });
    await grantProfile(db, other.id, [['acceptance_tests', 'view']]);
    const oApi = await loggedIn(app, other);
    expect(((await oApi.call('get', '/connect/ask/threads')).body as unknown[]).length).toBe(0);
    expect((await oApi.call('get', `/connect/ask/threads/${tid}/messages`)).status).toBe(404);
    expect((await oApi.call('delete', `/connect/ask/threads/${tid}`)).status).toBe(404);
    expect((await ask(oApi, 'into someone else', tid)).status).toBe(403);
    expect((await q.vApi.call('get', `/connect/ask/threads/${tid}/messages`)).status).toBe(200);
    expect((await q.vApi.call('delete', `/connect/ask/threads/${tid}`)).status).toBe(204);
    expect((await q.vApi.call('get', `/connect/ask/threads/${tid}/messages`)).status).toBe(404);
  });

  it('the app role holds no direct write on the tables', async () => {
    const r = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_name IN ('ask_threads','ask_messages') AND grantee IN ('pmis_app','sham_app') AND privilege_type IN ('INSERT','UPDATE','DELETE')`);
    expect(r.rows[0].n).toBe(0);
  });
});

describe('the answer writer (the engine callback door)', () => {
  it('writes a plain no-records answer with empty citations, and refuses a citation that is not a labelled link into the system', async () => {
    const q = await viewerPair();
    const r = await ask(q.vApi, 'a question awaiting its engine');
    const tid = r.body.thread_id as string;
    const plain = await db.query(`SELECT ask_answer_write($1, 'No matching records were read, so there is no sourced answer.', '[]'::jsonb) AS id`, [tid]);
    expect(plain.rows[0].id).toBeTruthy();
    await expect(db.query(`SELECT ask_answer_write($1, 'There are three.', '[{"href": "https://evil.example/x", "label": "x"}]'::jsonb)`, [tid])).rejects.toThrow(/a citation is a labelled link/);
    await expect(db.query(`SELECT ask_answer_write($1, 'There are three.', '[{"href": "/registers/incidents", "label": ""}]'::jsonb)`, [tid])).rejects.toThrow(/a citation is a labelled link/);
    const ok = await db.query(`SELECT ask_answer_write($1, 'There are three open incidents.', '[{"href": "/registers/incidents?state=open", "label": "Incidents register"}]'::jsonb) AS id`, [tid]);
    expect(ok.rows[0].id).toBeTruthy();
    const msgs = (await q.vApi.call('get', `/connect/ask/threads/${tid}/messages`)).body as { role: string; body: string; citations: { href: string; label: string }[] }[];
    expect(msgs.map((m) => m.role)).toEqual(['question', 'answer', 'answer', 'answer']); // engine answer first (9939)
    expect(msgs[2]!.citations).toEqual([]);
    expect(msgs[3]!.citations[0]!.href).toBe('/registers/incidents?state=open');
    const audit = await db.query(`SELECT actor_id, after FROM audit_log WHERE action = 'ask_answer' AND entity_id = $1 ORDER BY at DESC, id DESC`, [tid]);
    expect(audit.rows[0]?.actor_id).toBeNull();
    expect(audit.rows[0]?.after?.citations?.[0]?.label).toBe('Incidents register');
  });
});

describe('share to thread', () => {
  it('shares an answer with its citations through the ordinary reply door; off 403; a question is not shareable', async () => {
    const q = await viewerPair();
    const r = await ask(q.vApi, 'what is the incident count?');
    const tid = r.body.thread_id as string;
    await db.query(`SELECT ask_answer_write($1, 'Three open incidents.', '[{"href": "/registers/incidents?state=open", "label": "Incidents register"}]'::jsonb)`, [tid]);
    const msgs = (await q.vApi.call('get', `/connect/ask/threads/${tid}/messages`)).body as { id: string; role: string; body: string }[];
    const answer = msgs.find((m) => m.role === 'answer' && m.body.includes('Three open incidents.'))!;
    const dm = (await q.vApi.call('post', '/messages/threads', { to_user_id: q.p.id, subject: 'Ask share', body: 'seed' })).body as { id: string };
    await askOn({ allow_share_to_thread: false });
    expect((await q.vApi.call('post', `/connect/ask/threads/${tid}/share`, { message_id: answer.id, target_thread_id: dm.id })).status).toBe(403);
    await askOn();
    const shared = await q.vApi.call('post', `/connect/ask/threads/${tid}/share`, { message_id: answer.id, target_thread_id: dm.id });
    expect(shared.status).toBe(200);
    const thread = (await q.vApi.call('get', `/messages/threads/${dm.id}`)).body as { replies: { body: string }[] };
    const bodies = thread.replies.map((m) => m.body).join('\n');
    expect(bodies).toContain('Three open incidents.');
    expect(bodies).toContain('Incidents register: /registers/incidents?state=open');
    const question = msgs.find((m) => m.role === 'question')!;
    expect((await q.vApi.call('post', `/connect/ask/threads/${tid}/share`, { message_id: question.id, target_thread_id: dm.id })).status).toBe(404);
  });
});

describe('the retention sweep', () => {
  it('drops conversations idle past the setting and keeps fresh ones', async () => {
    const q = await viewerPair();
    const old = await ask(q.vApi, 'an old conversation');
    const fresh = await ask(q.vApi, 'a fresh conversation');
    await db.query(`UPDATE ask_threads SET last_message_at = now() - interval '100 days' WHERE id = $1`, [old.body.thread_id]);
    const swept = await db.query(`SELECT ask_retention_sweep() AS n`);
    expect(swept.rows[0].n).toBe(1);
    const threads = (await q.vApi.call('get', '/connect/ask/threads')).body as { id: string }[];
    expect(threads.map((t) => t.id)).toContain(fresh.body.thread_id);
    expect(threads.map((t) => t.id)).not.toContain(old.body.thread_id);
  });

  it('the tables carry their data-reset KEEP rows', async () => {
    const r = await db.query(`SELECT string_agg(quote_literal(tbl), ',') AS def FROM data_reset_plan()`);
    expect(r.rows[0].def).toContain(`'ask_threads'`);
    expect(r.rows[0].def).toContain(`'ask_messages'`);
  });
});
