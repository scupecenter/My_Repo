import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask } from './wf-helpers';

/**
 * AI multi-record path (contract 0.15.9587): POST /ai/records/list, /ai/records/open and /ai/records/aggregate run
 * over the same reader as the single read - caller row security, masked fields omitted, hidden records never
 * revealed. One call touches at most the record cap kept in Settings (ai.reader.max_records, migration 9587); the
 * cap is read on every call, so a change takes effect without a deploy, which this suite proves by lowering the
 * cap mid-run. The suite puts every setting back at the end.
 */
let app: NestExpressApplication;
let regionId = 5;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const MISSING = '00000000-0000-4000-8000-000000000000';

interface Row { id: string }
interface ListBody { kind: string; items: { id: string; display: string }[]; total: number; next_cursor: number | null; max_records: number }
interface OpenBody { records: { kind: string; id: string }[]; max_records: number }
interface AggBody { kind: string; total: number; max_records: number }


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
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const list = (who: Actor, body: object) => who.api.call('post', '/ai/records/list', body);
const open = (who: Actor, body: object) => who.api.call('post', '/ai/records/open', body);
const aggregate = (who: Actor, body: object) => who.api.call('post', '/ai/records/aggregate', body);

async function fixtures() {
  const regIn = await q<Row>(db, `SELECT r.id::text FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key WHERE r.region_id = ${regionId} AND d.module_key = 'issues' ORDER BY r.created_at LIMIT 1`);
  const regOut = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id IS NOT NULL AND region_id <> ${regionId} ORDER BY created_at LIMIT 1`);
  const taskIn = await q<Row>(db, `SELECT id::text FROM task_instances WHERE region_id = ${regionId} ORDER BY created_at LIMIT 1`);
  return { regIn: regIn[0]?.id, regOut: regOut[0]?.id ?? MISSING, taskIn: taskIn[0]?.id };
}

describe('POST /ai/records/list', () => {
  it('pages through one kind: every page at most the cap, no id twice, the pages add up to the total', async () => {
    const r0 = await list(aiUser, { kind: 'company', limit: 2 });
    expect(r0.status).toBe(200);
    const first = r0.body as ListBody;
    expect(first.items.length).toBeLessThanOrEqual(2);
    expect(first.items.length).toBeLessThanOrEqual(first.max_records);
    const seen = new Set<string>(first.items.map((i) => i.id));
    let cursor = first.next_cursor;
    let hops = 0;
    while (cursor !== null && hops < 50) {
      const r = await list(aiUser, { kind: 'company', limit: 2, cursor });
      expect(r.status).toBe(200);
      const page = r.body as ListBody;
      for (const i of page.items) {
        expect(seen.has(i.id)).toBe(false);
        seen.add(i.id);
      }
      cursor = page.next_cursor;
      hops += 1;
    }
    expect(seen.size).toBe(first.total);
  });

  it('the text filter narrows the list and never widens it', async () => {
    const all = await list(aiUser, { kind: 'company' });
    expect(all.status).toBe(200);
    const some = await list(aiUser, { kind: 'company', q: 'zz-no-such-company-zz' });
    expect(some.status).toBe(200);
    expect((some.body as ListBody).total).toBe(0);
    expect((some.body as ListBody).total).toBeLessThanOrEqual((all.body as ListBody).total);
  });
});

describe('POST /ai/records/open', () => {
  it('opens several records of mixed kinds in one call', async () => {
    const f = await fixtures();
    expect(f.regIn).toBeTruthy();
    expect(f.taskIn).toBeTruthy();
    const r = await open(aiUser, { items: [{ kind: 'register-record', id: f.regIn }, { kind: 'task', id: f.taskIn }] });
    expect(r.status).toBe(200);
    const body = r.body as OpenBody;
    expect(body.records.map((x) => x.id).sort()).toEqual([f.regIn, f.taskIn].sort());
  });

  it('a hidden or missing id is silently omitted, never revealed', async () => {
    const f = await fixtures();
    const r = await open(aiUser, { items: [{ kind: 'register-record', id: f.regIn }, { kind: 'register-record', id: f.regOut }, { kind: 'register-record', id: MISSING }] });
    expect(r.status).toBe(200);
    const body = r.body as OpenBody;
    expect(body.records.map((x) => x.id)).toEqual([f.regIn]);
  });
});

describe('the record cap comes from Settings, with no deploy', () => {
  it('lowering the cap mid-run changes what one call may touch', async () => {
    const f = await fixtures();
    await db.query(`UPDATE settings SET value = '{"max_records": 2}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
    try {
      const over = await open(aiUser, { items: [{ kind: 'register-record', id: f.regIn }, { kind: 'task', id: f.taskIn }, { kind: 'register-record', id: MISSING }] });
      expect(over.status).toBe(422);
      expect(JSON.stringify(over.body)).toContain('2');
      const page = await list(aiUser, { kind: 'company', limit: 5 });
      expect(page.status).toBe(200);
      const body = page.body as ListBody;
      expect(body.max_records).toBe(2);
      expect(body.items.length).toBeLessThanOrEqual(2);
      const ok = await open(aiUser, { items: [{ kind: 'register-record', id: f.regIn }, { kind: 'task', id: f.taskIn }] });
      expect(ok.status).toBe(200);
    } finally {
      await db.query(`UPDATE settings SET value = '{"max_records": 20}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.reader'`);
    }
    const restored = await list(aiUser, { kind: 'company' });
    expect((restored.body as ListBody).max_records).toBe(20);
  });
});

describe('POST /ai/records/aggregate', () => {
  it('counts as the caller and matches the list total', async () => {
    const agg = await aggregate(aiUser, { kind: 'company' });
    expect(agg.status).toBe(200);
    const lst = await list(aiUser, { kind: 'company', limit: 1 });
    expect((agg.body as AggBody).total).toBe((lst.body as ListBody).total);
  });

  it('a region-gated kind counts only the caller-visible rows', async () => {
    const agg = await aggregate(aiUser, { kind: 'register-record' });
    expect(agg.status).toBe(200);
    const mine = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key WHERE r.region_id = ${regionId} AND d.module_key IN ('sites','contractors','library','warehouse','issues')`);
    expect((agg.body as AggBody).total).toBe(Number(mine[0]!.n));
  });
});

describe('the door', () => {
  it('a caller without the ai view right is refused on all three; mode off is refused', async () => {
    for (const call of [list, open, aggregate] as const) {
      const r = await call(viewer, call === open ? { items: [{ kind: 'company', id: MISSING }] } : { kind: 'company' });
      expect(r.status).toBe(403);
    }
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"off"'::jsonb) WHERE key = 'ai.config'`);
    const off = await list(aiUser, { kind: 'company' });
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
  });
});
