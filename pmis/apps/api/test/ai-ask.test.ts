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
 * The one Ask answer path (contracts 0.15.9588 + 0.15.9940): there is no
 * parallel POST /ai/ask door. Questions run through POST /ask with anchored
 * records, a visible context envelope and history (the one panel), consuming
 * the AI record reader through the one AiInterface; GET /ai/ask/availability
 * gates the one Ask entry so a shown entry never fails with a delegation
 * 503, and ask.features.experience.visibility governs that entry, panel and
 * shortcut. The suite puts every setting back at the end.
 */
let app: NestExpressApplication;
let regionId = 5;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;
let server: Server;

let askPresent = false;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const ASK_ON = '{"enabled":true,"tier":"deterministic","audit_all":true,"confirm_query":true,"max_question_chars":2000,"daily_questions_per_user":0,"require_citations":true,"answer_language":"auto"}';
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
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [regionId], modules: null });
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
  // Ask consumes the model through the one AiInterface; the ask feature switch
  // (9588) and the mapped feature are on for this suite.
  const cfg = { ...OFF_CFG, access: 'read', features: { ...OFF_CFG.features, ask: true, nl_search: true }, providers: { ...OFF_CFG.providers, local: { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 } } };
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
  const rows = await db.query(`SELECT value FROM settings WHERE key = 'ask.features'`).catch(() => ({ rows: [] as unknown[] }));
  askPresent = rows.rows.length > 0;
  if (askPresent) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]).catch(() => undefined);
});

afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
  if (askPresent) await db.query(`UPDATE settings SET value = '{"enabled":false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ask.features'`).catch(() => undefined);
  await new Promise((r) => server.close(r));
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const ask = (who: Actor, body: unknown) => who.api.call('post', '/ai/ask', body);

async function fixtures() {
  const company = await q<{ id: string; name: string }>(db, `SELECT id::text, name FROM external_parties ORDER BY name LIMIT 1`);
  const regIn = await q<Row>(db, `SELECT r.id::text FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key WHERE r.region_id = ${regionId} AND d.module_key = 'issues' ORDER BY r.created_at LIMIT 1`);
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

  it('ask.features off stops POST /ai/ask too; the daily cap and ask_query audit bind this door (99987)', async () => {
    if (!askPresent) return;
    const f = await fixtures();
    // the answered questions above wrote ask_query rows through this door
    const rows = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM system_log WHERE message = 'ask_query' AND at >= date_trunc('day', now())`);
    expect(rows[0]!.n).toBeGreaterThan(0);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false'::jsonb) WHERE key = 'ask.features'`);
    try {
      const off = await ask(aiUser, { question: 'Anything?', records: [{ kind: 'company', id: f.company.id }] });
      expect(off.status).toBe(403);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]);
    }
    // daily cap of 1 is already spent by the answers above: the next question is a 429
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{daily_questions_per_user}', '1'::jsonb) WHERE key = 'ask.features'`);
    try {
      const capped = await ask(aiUser, { question: 'One more?', records: [{ kind: 'company', id: f.company.id }] });
      expect(capped.status).toBe(429);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]);
    }
  });

  it('the ai.config.ask scope_kinds allowlist filters what /ai/ask reads and cites (99987)', async () => {
    const f = await fixtures();
    await db.query(`UPDATE settings SET value = value || jsonb_build_object('ask', '{"max_records":0,"max_answer_chars":8000,"allow_unanchored":true,"scope_kinds":["company"],"temperature":0.2,"system_prompt_extra":""}'::jsonb) WHERE key = 'ai.config'`);
    try {
      const r = await ask(aiUser, { question: 'Describe these.', records: [{ kind: 'register-record', id: f.regIn }, { kind: 'company', id: f.company.id }] });
      expect(r.status).toBe(200);
      expect((r.body as { sources: { entity: string }[] }).sources.map((s) => s.entity)).toEqual(['company']);
    } finally {
      await db.query(`UPDATE settings SET value = value - 'ask' WHERE key = 'ai.config'`);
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

describe('the one Ask answer path (union with the memory/semantic carrier)', () => {
  it('availability answers 200 and matches the Ask module presence (no 503 entry is ever shown)', async () => {
    const r = await aiUser.api.call('get', '/ai/ask/availability');
    expect(r.status).toBe(200);
    expect((r.body as { available: boolean }).available).toBe(askPresent);
  });

  it('POST /ai/ask is the memory/semantic carrier door (union): gated by the ask switch, never a 404', async () => {
    const r = await aiUser.api.call('post', '/ai/ask', { question: 'Anything?' });
    expect(r.status).toBe(200);
  });

  it('ask.features carries the one visibility set with the unified defaults', async () => {
    if (!askPresent) return;
    const r = await aiUser.api.call('get', '/ask/features');
    expect(r.status).toBe(200);
    const exp = (r.body as { experience: { visibility: unknown } }).experience;
    expect(exp.visibility).toEqual({
      show: true, position: 'header_end', size: 'md',
      shortcut: 'ctrl+shift+k', excluded_surfaces: [],
    });
  });

  it('a stored visibility is read back exactly (show/position/size/shortcut/excluded surfaces)', async () => {
    if (!askPresent) return;
    const vis = { show: false, position: 'header_start', size: 'lg', shortcut: 'ctrl+.', excluded_surfaces: ['tables', 'maps'] };
    await db.query(
      `UPDATE settings SET value = jsonb_set(value, '{experience}', jsonb_build_object('visibility', $1::jsonb)) WHERE key = 'ask.features'`,
      [JSON.stringify(vis)],
    );
    try {
      const r = await aiUser.api.call('get', '/ask/features');
      expect(r.status).toBe(200);
      expect((r.body as { experience: { visibility: unknown } }).experience.visibility).toEqual(vis);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]);
    }
  });

  it('an anchored question with context and history answers through the one bundle', async () => {
    if (!askPresent) return;
    const company = await q<Row & { name: string }>(db, `SELECT id::text, name FROM external_parties ORDER BY name LIMIT 1`);
    const r = await aiUser.api.call('post', '/ask', {
      question: 'What is this company?',
      records: [{ kind: 'company', id: company[0]!.id }],
      context: { surface: 'records', screen: `/companies/${company[0]!.id}`, entity: { kind: 'company', id: company[0]!.id } },
      history: [{ role: 'question', text: 'Earlier question' }, { role: 'answer', text: 'Earlier answer' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const body = r.body as { context?: { entity?: { id: string } }; sources?: unknown[] };
    expect(body.context?.entity?.id).toBe(company[0]!.id);
    expect(Array.isArray(body.sources)).toBe(true);
  });

  it('the ask switch off refuses POST /ask; the body is validated', async () => {
    if (!askPresent) return;
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false'::jsonb) WHERE key = 'ask.features'`);
    try {
      const off = await viewer.api.call('post', '/ask', { question: 'Anything at all?' });
      expect(off.status).toBe(403);
    } finally {
      await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ask.features'`, [ASK_ON]);
    }
    const bad = await aiUser.api.call('post', '/ask', { question: '' });
    expect(bad.status).toBe(422);
  });
});

describe('PMO39 explicit project scope in Ask (two projects, no crossing)', () => {
  it('a member of project A reads A only; naming project B is refused 403 on both doors', async () => {
    const stamp = Date.now().toString(36).toUpperCase();
    const mkProject = async (suffix: string) => {
      const r = await db.query(
        `INSERT INTO projects (code, name_en, is_active, status) VALUES ($1, $2, true, 'draft') RETURNING id::text AS id`,
        [`PMO39${suffix}${stamp}`.slice(0, 30), `PMO39 project ${suffix}`],
      );
      return r.rows[0].id as string;
    };
    const projectA = await mkProject('A');
    const projectB = await mkProject('B');
    await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, aiUser.user.id]);
    const siteA = await makeSite(db, regionId, { prefix: 'P39A' });
    const siteB = await makeSite(db, regionId, { prefix: 'P39B' });
    await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [projectA, siteA.id]);
    await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [projectB, siteB.id]);
    const mkRecord = async (siteId: string) => {
      const r = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), 'issues', $1, $2, false, true, 'approved', 1, 3, 0, $3, '{"title":"PMO39 scope fixture"}'::jsonb) RETURNING id::text AS id`,
        [siteId, regionId, aiUser.user.id],
      );
      return r.rows[0].id as string;
    };
    const recA = await mkRecord(siteA.id);
    const recB = await mkRecord(siteB.id);
    const f = await fixtures();

    // /ai/ask inside project A: B's anchor and the global company are dropped, A stays.
    const scoped = await ask(aiUser, {
      question: 'Describe these records.',
      records: [
        { kind: 'register-record', id: recA },
        { kind: 'register-record', id: recB },
        { kind: 'company', id: f.company.id },
      ],
      context: { surface: 'global', project_id: projectA, selection: [], filters: {} },
    });
    expect(scoped.status, JSON.stringify(scoped.body)).toBe(200);
    const scopedIds = (scoped.body as { sources: { id: string }[] }).sources.map((x) => x.id);
    expect(scopedIds).toEqual([recA]);

    // Naming project B without membership is refused on both doors.
    const deniedAi = await ask(aiUser, {
      question: 'Describe these records.',
      records: [{ kind: 'register-record', id: recB }],
      context: { surface: 'global', project_id: projectB, selection: [], filters: {} },
    });
    expect(deniedAi.status).toBe(403);
    if (askPresent) {
      const deniedAsk = await aiUser.api.call('post', '/ask', {
        question: 'What is in this project?',
        records: [{ kind: 'register-record', id: recB }],
        context: { surface: 'global', project_id: projectB },
      });
      expect(deniedAsk.status).toBe(403);
      const okAsk = await aiUser.api.call('post', '/ask', {
        question: 'Describe these records.',
        records: [{ kind: 'register-record', id: recA }, { kind: 'register-record', id: recB }],
        context: { surface: 'global', project_id: projectA },
      });
      expect(okAsk.status).toBe(200);
      const okIds = ((okAsk.body as { sources?: { id: string }[] }).sources ?? []).map((x) => x.id);
      expect(okIds).not.toContain(recB);
    }
  });
});
