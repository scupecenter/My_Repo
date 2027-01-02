import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Ask memory (contract 0.15.9734, migration 9734): short multi-turn sessions for the free-form ask. A session belongs
 * to its owner alone (404 for anyone else, existence never leaked), holds at most 50 turns, lives 24 hours from its
 * last turn, and needs the ask and ask_memory switches on (both default off; the config door refuses one without the
 * other). Every turn stays an ai_calls row (feature ask); redact[] is applied before storage. The suite puts every
 * setting back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let aiUser: Actor;
let otherAi: Actor;
let admin: Actor;
let server: Server;
let askPresent = false;
const ASK_ON = '{"enabled":true,"tier":"deterministic","audit_all":true,"confirm_query":true,"max_question_chars":2000,"daily_questions_per_user":0,"require_citations":true,"answer_language":"auto"}';

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };

interface SessionBody { id: string; title: string; expires_at: string; state?: Record<string, unknown>; turns?: { seq: number; question: string; answer: string }[] }

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [5], modules: null });
  otherAi = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [5], modules: null });
  admin = await plainAdmin(app, db);
  // Own readable record in the actor's region: the ask path refuses to answer
  // with no matching records, and a shard subset may not contain the suite
  // that used to seed one into the shared AI database.
  const site = await makeSite(db, 5, { prefix: 'AIM' });
  // The reader word-searches the question across record kinds; for register
  // records it matches register_key/record_type only (not data or site name),
  // so the own record carries the question's first word as its record_type.
  await db.query(`INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data) VALUES (gen_random_uuid(), 'issues', 'First', $1, 5, false, true, 'approved', 1, 3, 0, $2, '{"title":"First question here"}'::jsonb)`, [site.id, admin.user.id]);
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end('data: {"choices":[{"delta":{"content":"generated answer"}}]}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const cfg = { ...OFF_CFG, access: 'read', features: { ...OFF_CFG.features, ask: true, ask_memory: true }, providers: { ...OFF_CFG.providers, local: { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 } } };
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
  // POST /ai/ask also follows ask.features (99987): on for this suite, restored after.
  const rows = await db.query(`SELECT value FROM settings WHERE key = 'ask.features'`).catch(() => ({ rows: [] as unknown[] }));
  askPresent = rows.rows.length > 0;
  if (askPresent) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]).catch(() => undefined);
});

afterAll(async () => {
  await db.query(`DELETE FROM ai_ask_turns`).catch(() => undefined);
  await db.query(`DELETE FROM ai_ask_sessions`).catch(() => undefined);
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  if (askPresent) await db.query(`UPDATE settings SET value = '{"enabled":false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ask.features'`).catch(() => undefined);
  await new Promise((r) => server.close(r));
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const newSession = (who: Actor) => who.api.call('post', '/ai/ask/sessions', {});
const listSessions = (who: Actor) => who.api.call('get', '/ai/ask/sessions');
const getSession = (who: Actor, id: string) => who.api.call('get', `/ai/ask/sessions/${id}`);
const delSession = (who: Actor, id: string) => who.api.call('delete', `/ai/ask/sessions/${id}`);
const ask = (who: Actor, body: unknown) => who.api.call('post', '/ai/ask', body);

describe('ask sessions (0.15.9734)', () => {
  it('create, ask with the session, the turn is stored and audited; the list shows it', async () => {
    const s = await newSession(aiUser);
    expect(s.status).toBe(200);
    const id = (s.body as SessionBody).id;
    const callsBefore = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM ai_calls WHERE feature = 'ask'`);
    const r = await ask(aiUser, { question: 'First question here', session_id: id });
    expect(r.status).toBe(200);
    const g = await getSession(aiUser, id);
    expect(g.status).toBe(200);
    const body = g.body as SessionBody;
    expect(body.title).toBe('First question here');
    expect(body.turns?.length).toBe(1);
    expect(body.turns?.[0]).toMatchObject({ seq: 1, question: 'First question here', answer: 'generated answer' });
    const callsAfter = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM ai_calls WHERE feature = 'ask'`);
    expect(callsAfter[0]!.n).toBe(callsBefore[0]!.n + 1);
    const l = await listSessions(aiUser);
    expect((l.body as SessionBody[]).some((x) => x.id === id)).toBe(true);
  });

  it('a second user cannot read, continue or delete the session: 404, existence never leaked', async () => {
    const s = await newSession(aiUser);
    const id = (s.body as SessionBody).id;
    expect((await getSession(otherAi, id)).status).toBe(404);
    expect((await ask(otherAi, { question: 'hijack?', session_id: id })).status).toBe(404);
    expect((await delSession(otherAi, id)).status).toBe(404);
    expect((await listSessions(otherAi)).body).toEqual([]);
  });

  it('an expired session is refused as not found, and the owner can still delete it', async () => {
    const s = await newSession(aiUser);
    const id = (s.body as SessionBody).id;
    await db.query(`UPDATE ai_ask_sessions SET created_at = now() - interval '2 hours', updated_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1`, [id]);
    expect((await getSession(aiUser, id)).status).toBe(404);
    expect((await ask(aiUser, { question: 'too late?', session_id: id })).status).toBe(404);
    expect((await delSession(aiUser, id)).status).toBe(200);
  });

  it('the 51st turn is a 422 too_many', async () => {
    const s = await newSession(aiUser);
    const id = (s.body as SessionBody).id;
    await db.query(
      `INSERT INTO ai_ask_turns (session_id, seq, question, answer) SELECT $1, g, 'q', 'a' FROM generate_series(1, 50) g`,
      [id],
    );
    const r = await ask(aiUser, { question: 'one more?', session_id: id });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain('too_many');
  });

  it('the 21st live session expires the caller’s own oldest; creating never fails', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const s = await newSession(aiUser);
      expect(s.status).toBe(200);
      ids.push((s.body as SessionBody).id);
    }
    const expired = await q<{ expires_at: string }>(db, `SELECT expires_at::text FROM ai_ask_sessions WHERE id = $1`, [ids[0]]);
    expect(new Date(expired[0]!.expires_at).getTime()).toBeLessThanOrEqual(Date.now());
    const live = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM ai_ask_sessions WHERE user_id = $1 AND expires_at > now()`, [aiUser.user.id]);
    expect(live[0]!.n).toBe(20);
  });

  it('the config door refuses ask_memory without ask, and ask off while ask_memory stays on', async () => {
    const cur = await admin.api.call('get', '/settings/ai');
    expect(cur.status).toBe(200);
    const cfg = cur.body as Record<string, unknown>;
    const noAsk = { ...cfg, features: { ...OFF_CFG.features, ask: false, ask_memory: true }, reason: 'dependency test of ask memory' };
    const r1 = await admin.api.call('put', '/settings/ai', noAsk, { 'If-Match': '*' });
    expect(r1.status).toBe(422);
    expect(JSON.stringify(r1.body)).toContain('/features/ask_memory');
    const r2 = await admin.api.call('put', '/settings/ai', { ...cfg, features: { ...OFF_CFG.features, ask: false, ask_memory: true }, reason: 'dependency test of ask memory' }, { 'If-Match': '*' });
    expect(r2.status).toBe(422);
  });

  it('the redact list is applied to the stored question and answer', async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{redact}', '["topsecret"]'::jsonb) WHERE key = 'ai.config'`);
    try {
      const s = await newSession(aiUser);
      const id = (s.body as SessionBody).id;
      await ask(aiUser, { question: 'is topsecret in scope?', session_id: id });
      const row = await q<{ question: string }>(db, `SELECT question FROM ai_ask_turns WHERE session_id = $1 ORDER BY seq DESC LIMIT 1`, [id]);
      expect(row[0]!.question).toBe('is … in scope?');
    } finally {
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{redact}', '[]'::jsonb) WHERE key = 'ai.config'`);
    }
  });

  it('the owner renames a session; a stranger gets 404 and a bad title 422', async () => {
    const s = await newSession(aiUser);
    const id = (s.body as SessionBody).id;
    const r = await aiUser.api.call('patch', `/ai/ask/sessions/${id}`, { title: 'Month close follow-up' });
    expect(r.status).toBe(200);
    expect((r.body as SessionBody).title).toBe('Month close follow-up');
    expect((await otherAi.api.call('patch', `/ai/ask/sessions/${id}`, { title: 'hijack' })).status).toBe(404);
    expect((await aiUser.api.call('patch', `/ai/ask/sessions/${id}`, { title: '' })).status).toBe(422);
    const l = await listSessions(aiUser);
    expect((l.body as SessionBody[]).find((x) => x.id === id)?.title).toBe('Month close follow-up');
  });

  it('a switched-off ask_memory refuses the session doors', async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,ask_memory}', 'false'::jsonb) WHERE key = 'ai.config'`);
    try {
      expect((await newSession(aiUser)).status).toBe(403);
      expect((await listSessions(aiUser)).status).toBe(403);
    } finally {
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,ask_memory}', 'true'::jsonb) WHERE key = 'ai.config'`);
    }
  });

  it('structured state, clarification, bundle and proposal conversion (AI-02/ASK/INT-02)', async () => {
    const forged = '00000000-0000-4000-8000-000000000099';
    const s = await aiUser.api.call('post', '/ai/ask/sessions', { context: { surface: 'record', selection: [{ kind: 'company', id: forged }], filters: { state: 'open' }, period: { from: '2026-01-01', to: '2026-01-31' }, language: 'en' } });
    expect(s.status).toBe(200);
    const id = (s.body as SessionBody).id;
    // The forged/hidden selection never enters the visible state (server re-reads it as the caller).
    expect(JSON.stringify((s.body as SessionBody).state)).not.toContain(forged);
    expect((s.body as SessionBody).state).toMatchObject({ context: { surface: 'record', selection: [], filters: { state: 'open' } } });

    const callsBefore = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM ai_calls WHERE feature = 'ask'`);
    const clar = await ask(aiUser, { question: 'Please fix the number', session_id: id });
    expect(clar.status).toBe(200);
    const clarBody = clar.body as { id: string | null; bundle: { execution_status: string; clarification: { code: string; options: { id: string }[] } } };
    expect(clarBody.id).toBeNull();
    expect(clarBody.bundle.execution_status).toBe('needs_clarification');
    expect(clarBody.bundle.clarification.options.map((o) => o.id)).toEqual(['report_definition', 'source_data']);
    const callsAfterClar = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM ai_calls WHERE feature = 'ask'`);
    expect(callsAfterClar[0]!.n).toBe(callsBefore[0]!.n); // no model call for a clarification

    const r = await ask(aiUser, { question: 'What is in scope?', session_id: id, clarification_answer: 'report_definition' });
    expect(r.status).toBe(200);
    const body = r.body as { bundle: { version: number; execution_status: string; plan: { filters: unknown; period: unknown }; proposed_actions: { kind: string }[]; state: Record<string, unknown> } };
    expect(body.bundle.version).toBe(1);
    expect(body.bundle.plan.filters).toEqual({ state: 'open' });
    expect(body.bundle.plan.period).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(body.bundle.proposed_actions.map((a) => a.kind)).toEqual(['task', 'report', 'decision']);
    // Context survived the turn append (state union, never overwritten).
    expect(body.bundle.state).toMatchObject({ context: { surface: 'record' }, clarification_answer: 'report_definition' });

    const conv = await aiUser.api.call('post', '/ai/ask/convert', { session_id: id, kind: 'decision', title: 'Decide the scope', note: 'From the ask answer' });
    expect(conv.status).toBe(200);
    expect(conv.body).toMatchObject({ execution_status: 'proposed', proposal: { kind: 'decision', title: 'Decide the scope', status: 'proposed' } });
    expect((await otherAi.api.call('post', '/ai/ask/convert', { session_id: id, kind: 'task', title: 'Hijack' })).status).toBe(404);
    const g = await getSession(aiUser, id);
    const proposals = ((g.body as SessionBody).state?.proposals ?? []) as { kind: string; status: string }[];
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ kind: 'decision', status: 'proposed' });
  });
});
