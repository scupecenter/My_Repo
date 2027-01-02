import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, groupWith, makeSite, makeTask } from './wf-helpers';

/**
 * AI record reader (contract 0.15.9586): GET /ai/records/{kind}/{id} reads one register record, task, document, company
 * or warehouse item as the caller - row security is the only gate, so a row outside the caller's regions answers 404,
 * the same shape as an id that does not exist. A caller without the ai view right, or a mode of off, is refused 403.
 * Masked field codes (privacy.masked_fields, scope ai or both) are omitted from the answer. The suite puts every
 * setting back at the end.
 */
let app: NestExpressApplication;
let regionId = 5;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;
let aiNoScope: Actor;
let aiCompanyOnly: Actor;
let groupMember: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };

interface Row { id: string }
const MISSING = '00000000-0000-4000-8000-000000000000';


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
  aiNoScope = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [regionId], modules: null });
  aiCompanyOnly = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read.companies', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [regionId], modules: null });
  groupMember = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [regionId], modules: null });
  await groupWith(db, [groupMember.user.id]);
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const read = (who: Actor, kind: string, id: string) => who.api.call('get', `/ai/records/${kind}/${id}`);

/** One row of the kind in region 5 (allow) and, for the region-gated kinds, one outside it (deny). */
async function fixtures() {
  const regIn = await q<Row>(db, `SELECT r.id::text FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key WHERE r.region_id = ${regionId} AND d.module_key = 'issues' ORDER BY r.created_at LIMIT 1`);
  const regOut = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id IS NOT NULL AND region_id <> ${regionId} ORDER BY created_at LIMIT 1`);
  const taskIn = await q<Row>(db, `SELECT id::text FROM task_instances WHERE region_id = ${regionId} ORDER BY created_at LIMIT 1`);
  const taskOut = await q<Row>(db, `SELECT id::text FROM task_instances WHERE region_id <> ${regionId} ORDER BY created_at LIMIT 1`);
  const docIn = await q<Row>(db, `SELECT f.id::text FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id WHERE sl.region_id = ${regionId} AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at LIMIT 1`);
  const docOut = await q<Row>(db, `SELECT f.id::text FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id WHERE sl.region_id <> ${regionId} AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at LIMIT 1`);
  const company = await q<Row>(db, `SELECT id::text FROM external_parties ORDER BY name LIMIT 1`);
  const item = await q<Row>(db, `SELECT id::text FROM warehouse_items ORDER BY item_code LIMIT 1`);
  return { regIn: regIn[0]?.id, regOut: regOut[0]?.id ?? MISSING, taskIn: taskIn[0]?.id, taskOut: taskOut[0]?.id ?? MISSING, docIn: docIn[0]?.id, docOut: docOut[0]?.id ?? MISSING, company: company[0]?.id, item: item[0]?.id };
}

describe('GET /ai/records/{kind}/{id}', () => {
  it('reads each of the five kinds as the caller and answers the record fields', async () => {
    const f = await fixtures();
    const cases: [string, string | undefined][] = [
      ['register-record', f.regIn],
      ['task', f.taskIn],
      ['document', f.docIn],
      ['company', f.company],
      ['warehouse-item', f.item],
    ];
    for (const [kind, id] of cases) {
      expect(id, `seed has a ${kind}`).toBeTruthy();
      const r = await read(aiUser, kind, id!);
      expect(r.status, `${kind} reads`).toBe(200);
      expect(r.body).toMatchObject({ kind, id });
      expect(typeof (r.body as { display: string }).display).toBe('string');
      expect(Array.isArray((r.body as { fields: unknown[] }).fields)).toBe(true);
    }
  });

  it('a row outside the caller regions is a 404, the same shape as a missing id', async () => {
    const f = await fixtures();
    for (const [kind, id] of [['register-record', f.regOut], ['task', f.taskOut], ['document', f.docOut]] as const) {
      const denied = await read(aiUser, kind, id);
      expect(denied.status, `${kind} denied is 404`).toBe(404);
      const missing = await read(aiUser, kind, MISSING);
      expect(missing.status).toBe(404);
      expect((denied.body as { code?: string }).code).toBe((missing.body as { code?: string }).code);
    }
  });

  it('a caller without the ai view right is refused; mode off is refused; an unknown kind is a 422', async () => {
    const f = await fixtures();
    const noRight = await read(viewer, 'company', f.company!);
    expect(noRight.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"off"'::jsonb) WHERE key = 'ai.config'`);
    const off = await read(aiUser, 'company', f.company!);
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
    const badKind = await read(aiUser, 'site', f.company!);
    expect([400, 422]).toContain(badKind.status);
  });

  it('the ai_read scope gates each kind: no scope is 403, one scope opens only its kind, group membership grants nothing', async () => {
    const f = await fixtures();
    for (const [kind, id] of [['register-record', f.regIn], ['task', f.taskIn], ['document', f.docIn], ['company', f.company], ['warehouse-item', f.item]] as const) {
      const denied = await read(aiNoScope, kind, id!);
      expect(denied.status, `${kind} without its ai_read scope is 403`).toBe(403);
    }
    const allowed = await read(aiCompanyOnly, 'company', f.company!);
    expect(allowed.status, 'companies scope reads a company').toBe(200);
    for (const [kind, id] of [['register-record', f.regIn], ['task', f.taskIn], ['document', f.docIn], ['warehouse-item', f.item]] as const) {
      const denied = await read(aiCompanyOnly, kind, id!);
      expect(denied.status, `${kind} stays closed for a companies-only scope`).toBe(403);
    }
    const member = await read(groupMember, 'company', f.company!);
    expect(member.status, 'group membership without an ai grant is 403').toBe(403);
  });

  it('a masked field code is omitted from the answer; unmasking restores it', async () => {
    const f = await fixtures();
    const before = await read(aiUser, 'company', f.company!);
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body)).toContain('"code":"name"');
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', value -> 'fields' || jsonb_build_object('field', 'name', 'scope', 'ai', 'note_en', 'test', 'note_ar', 'test')) WHERE key = 'privacy.masked_fields'`);
    const masked = await read(aiUser, 'company', f.company!);
    expect(masked.status).toBe(200);
    expect(JSON.stringify(masked.body)).not.toContain('"code":"name"');
    expect((masked.body as { display: string }).display.length).toBeGreaterThan(0);
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(f2), '[]'::jsonb) FROM jsonb_array_elements(value -> 'fields') f2 WHERE f2 ->> 'field' <> 'name')) WHERE key = 'privacy.masked_fields'`);
    // The setting is shared with test files that run at the same time (the AI features tests add a 'name' entry for a
    // moment and remove it again): read again a few times before judging.
    let after = await read(aiUser, 'company', f.company!);
    for (let attempt = 0; attempt < 10 && !JSON.stringify(after.body).includes('"code":"name"'); attempt++) {
      await new Promise((r) => setTimeout(r, 1000));
      after = await read(aiUser, 'company', f.company!);
    }
    expect(JSON.stringify(after.body)).toContain('"code":"name"');
  });
});
