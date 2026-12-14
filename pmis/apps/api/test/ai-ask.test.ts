import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask } from './wf-helpers';

/**
 * Free-form ask (contract 0.15.9588, migration 9588): POST /ai/ask answers one question over the records of the AI
 * record reader - anchor records when given, a text filter across the kinds otherwise. Every record is read as the
 * caller (row security, masked fields omitted), at most the record cap; the answer cites the records read and the call
 * is an ai_calls row (feature ask, its own switch, default off). The suite puts every setting back at the end.
 */
let app: NestExpressApplication;
let regionId = 5;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;
let server: Server;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const MISSING = '00000000-0000-4000-8000-000000000000';

interface Row { id: string }


async function seedAiFixtures(userIdIn: string) {
  const userId = userIdIn || String((await db.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id);
  const other = Number((await db.query(`SELECT id FROM regions WHERE id <> 5 ORDER BY id LIMIT 1`)).rows[0]?.id ?? 6);
  const siteIn = await makeSite(db, 5, { prefix: 'AIR' });
  const siteOut = await makeSite(db, other, { prefix: 'AIO' });
  for (const [site, region] of [[siteIn, 5], [siteOut, other]] as const) {
    await db.query(`INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data) VALUES (gen_random_uuid(), 'issues', $1, $2, false, true, 'approved', 1, 3, 0, $3, '{"title":"AiReader fixture"}'::jsonb)`, [site.id, region, userId]);
    const dt = await db.query(`INSERT INTO document_types (code, name_en, kind, updated_at) VALUES ($1, 'AiReader proof', 'photo', now()) RETURNING id`, [`AIR${Math.random().toString(36).slice(2, 8).toUpperCase()}`]);
    const slot = await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id) VALUES ($1, $2, $3) RETURNING id`, [site.id, region, dt.rows[0].id]);
    await db.query(`INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, ext, size_bytes, sha256, uploaded_by, is_current) VALUES ($1, gen_random_uuid(), 'aireader.png', 'aireader.png', $2, 'image/png', 'png', 10, $3, $4, true)`, [slot.rows[0].id, `aireader/${site.id}.png`, 'b'.repeat(64), userId]);
  }
  const code = (await db.query(`SELECT td.code FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.is_active ORDER BY td.code LIMIT 1`)).rows[0]?.code as string;
  if (code) { await makeTask(db, siteIn, code); await makeTask(db, siteOut, code); }
  await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true)`, [`Aaa AiReader Company ${Date.now()}`]);
  await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', 'AiReader item') ON CONFLICT DO NOTHING`, [`AIR-${Date.now()}`]);
}

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  const seedRegion = await db.query(`SELECT region_id FROM (SELECT region_id FROM register_records WHERE region_id IS NOT NULL UNION ALL SELECT region_id FROM task_instances WHERE region_id IS NOT NULL UNION ALL SELECT region_id FROM document_slots WHERE region_id IS NOT NULL) s GROUP BY region_id ORDER BY count(*) DESC LIMIT 1`);
  if (seedRegion.rows[0]?.region_id) regionId = Number(seedRegion.rows[0].region_id);
  await seedAiFixtures('');
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view')], regions: [regionId], modules: null });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [regionId], modules: null });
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
});

afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
  await new Promise((r) => server.close(r));
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const ask = (who: Actor, body: unknown) => who.api.call('post', '/ai/ask', body);

async function fixtures() {
  const company = await q<{ id: string; name: string }>(db, `SELECT id::text, name FROM external_parties ORDER BY name LIMIT 1`);
  const regIn = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id = ${regionId} ORDER BY created_at LIMIT 1`);
  const regOut = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id IS NOT NULL AND region_id <> ${regionId} ORDER BY created_at LIMIT 1`);
  return { company: company[0]!, regIn: regIn[0]?.id, regOut: regOut[0]?.id ?? MISSING };
}

describe('POST /ai/ask', () => {
  it('answers about the anchor records and cites them; the call is audited', async () => {
    const f = await fixtures();
    const r = await ask(aiUser, { question: 'What is this company?', records: [{ kind: 'company', id: f.company.id }] });
    expect(r.status).toBe(200);
    expect((r.body as { text: string }).text).toBe('generated answer');
    expect((r.body as { sources: { entity: string; id: string }[] }).sources).toEqual([{ entity: 'company', id: f.company.id, display: f.company.name }]);
    const calls = await q<{ feature: string; status: string }>(db, `SELECT feature, status FROM ai_calls WHERE feature = 'ask' ORDER BY created_at DESC LIMIT 1`);
    expect(calls[0]).toMatchObject({ feature: 'ask', status: 'ok' });
  });

  it('without anchors the question is the text filter across the kinds and the matches are the sources', async () => {
    const f = await fixtures();
    const word = f.company.name.split(/\s+/).find((w) => w.length >= 4) ?? f.company.name;
    const r = await ask(aiUser, { question: `Tell me about ${word}` });
    expect(r.status).toBe(200);
    const sources = (r.body as { sources: { entity: string; id: string }[] }).sources;
    expect(sources.some((s) => s.entity === 'company' && s.id === f.company.id)).toBe(true);
  });

  it('an answer on no records says so through the prompt path and carries no sources', async () => {
    const r = await ask(aiUser, { question: 'zz-no-such-record-zz anywhere?' });
    expect(r.status).toBe(200);
    expect((r.body as { sources: unknown[] }).sources).toEqual([]);
  });

  it('a hidden anchor is silently dropped, never revealed', async () => {
    const f = await fixtures();
    const r = await ask(aiUser, { question: 'Describe these.', records: [{ kind: 'register-record', id: f.regIn }, { kind: 'register-record', id: f.regOut }, { kind: 'register-record', id: MISSING }] });
    expect(r.status).toBe(200);
    const ids = (r.body as { sources: { id: string }[] }).sources.map((s) => s.id);
    expect(ids).toEqual([f.regIn]);
  });

  it('more anchors than the record cap is a 422 naming the cap; the cap change needs no deploy', async () => {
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
