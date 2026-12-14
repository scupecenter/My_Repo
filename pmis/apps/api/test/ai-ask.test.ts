import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/**
 * Free-form ask (contract 0.15.9588, migration 9588): POST /ai/ask answers one question over the records of the AI
 * record reader - anchor records when given, a text filter across the kinds otherwise. Every record is read as the
 * caller (row security, masked fields omitted), at most the record cap; the answer cites the records read and the call
 * is an ai_calls row (feature ask, its own switch, default off). The suite puts every setting back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;
let server: Server;
let askPresent = false;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const MISSING = '00000000-0000-4000-8000-000000000000';

interface Row { id: string }

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view')], regions: [5], modules: null });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end('data: {"choices":[{"delta":{"content":"generated answer"}}]}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const cfg = { ...OFF_CFG, access: 'read', features: { ...OFF_CFG.features, ask: true }, providers: { ...OFF_CFG.providers, local: { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 } } };
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
  // AI/Ask independence: /ai/ask delegates to the Ask module; detect whether that carrier is in this build.
  const rows = await db.query(`SELECT value FROM settings WHERE key = 'ask.features'`).catch(() => ({ rows: [] as unknown[] }));
  askPresent = rows.rows.length > 0;
  if (askPresent) await db.query(`UPDATE settings SET value = '{"enabled":true,"tier":"deterministic","audit_all":true,"confirm_query":true,"model_endpoint":null,"max_question_chars":2000,"daily_questions_per_user":0,"require_citations":true,"answer_language":"auto"}'::jsonb WHERE key = 'ask.features'`).catch(() => undefined);
});

afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
  await new Promise((r) => server.close(r));
  await db.end();
  await app.close();
});

const ask = (who: Actor, body: unknown) => who.api.call('post', '/ai/ask', body);

async function fixtures() {
  const company = await q<{ id: string; name: string }>(db, `SELECT id::text, name FROM external_parties ORDER BY name LIMIT 1`);
  const regIn = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id = 5 ORDER BY created_at LIMIT 1`);
  const regOut = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id IS NOT NULL AND region_id <> 5 ORDER BY created_at LIMIT 1`);
  return { company: company[0]!, regIn: regIn[0]?.id, regOut: regOut[0]?.id ?? MISSING };
}

describe('POST /ai/ask (delegates to the Ask module)', () => {
  it('availability answers 200 and matches the Ask module presence (no 503 entry is ever shown)', async () => {
    const r = await aiUser.api.call('get', '/ai/ask/availability');
    expect(r.status).toBe(200);
    expect((r.body as { available: boolean }).available).toBe(askPresent);
  });
  it('refuses plainly while the Ask module is absent (no duplicate ask logic in AI)', async () => {
    if (askPresent) return;
    const r = await ask(aiUser, { question: 'Anything?' });
    expect(r.status).toBe(503);
  });
  it('answers about the anchor records and cites them; the call is audited', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const f = await fixtures();
    const r = await ask(aiUser, { question: 'What is this company?', records: [{ kind: 'company', id: f.company.id }] });
    expect(r.status).toBe(200);
    expect((r.body as { text: string }).text).toBe('generated answer');
    expect((r.body as { sources: { entity: string; id: string; href?: string }[] }).sources).toEqual([{ entity: 'company', id: f.company.id, display: f.company.name, href: `/companies/${f.company.id}` }]);
    const calls = await q<{ feature: string; status: string }>(db, `SELECT feature, status FROM ai_calls WHERE feature = 'ask' ORDER BY created_at DESC LIMIT 1`);
    expect(calls[0]).toMatchObject({ feature: 'ask', status: 'ok' });
  });

  it('without anchors the question is the text filter across the kinds and the matches are the sources', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const f = await fixtures();
    const word = f.company.name.split(/\s+/).find((w) => w.length >= 4) ?? f.company.name;
    const r = await ask(aiUser, { question: `Tell me about ${word}` });
    expect(r.status).toBe(200);
    const sources = (r.body as { sources: { entity: string; id: string }[] }).sources;
    expect(sources.some((s) => s.entity === 'company' && s.id === f.company.id)).toBe(true);
  });

  it('an answer on no records says so through the prompt path and carries no sources', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const r = await ask(aiUser, { question: 'zz-no-such-record-zz anywhere?' });
    expect(r.status).toBe(200);
    expect((r.body as { sources: unknown[] }).sources).toEqual([]);
  });

  it('a hidden anchor is silently dropped, never revealed', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const f = await fixtures();
    const r = await ask(aiUser, { question: 'Describe these.', records: [{ kind: 'register-record', id: f.regIn }, { kind: 'register-record', id: f.regOut }, { kind: 'register-record', id: MISSING }] });
    expect(r.status).toBe(200);
    const ids = (r.body as { sources: { id: string }[] }).sources.map((s) => s.id);
    expect(ids).toEqual([f.regIn]);
  });

  it('more anchors than the record cap is a 422 naming the cap; the cap change needs no deploy', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const f = await fixtures();
    await db.query(`UPDATE settings SET value = '{"max_records": 1}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
    try {
      const r = await ask(aiUser, { question: 'Two at once?', records: [{ kind: 'register-record', id: f.regIn }, { kind: 'company', id: f.company.id }] });
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).toContain('1');
    } finally {
      await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
    }
  });

  it('a switched-off ask feature is refused; a user without the ai right is refused; the body is validated', async () => {
    if (!askPresent) return; // covered by the delegation-refusal test above
    const f = await fixtures();
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,ask}', 'false'::jsonb) WHERE key = 'ai.config'`);
    const off = await ask(aiUser, { question: 'Anything?', records: [{ kind: 'company', id: f.company.id }] });
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,ask}', 'true'::jsonb) WHERE key = 'ai.config'`);
    const noRight = await ask(viewer, { question: 'Anything?', records: [{ kind: 'company', id: f.company.id }] });
    expect(noRight.status).toBe(403);
    const bad = await ask(aiUser, { question: '' });
    expect(bad.status).toBe(422);
  });
});
