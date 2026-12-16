import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * ISDP-09 (contract 0.15.12232, migration 12232): the visual settings door (reason + If-Match + audit),
 * the feature/emergency gates, region-membership scoping, and the human decision on a draft - approving
 * settles only the draft (auto_accepted stays false; no photo or task is touched). The model round-trip
 * is covered by ai-visual.test.ts (fake provider) and the web mocks; here the draft is recorded through
 * the door exactly as the service records it. Every setting is put back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let requester: Actor;
let reviewer: Actor;
let outsider: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000, embeddings_model: '' }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000, embeddings_model: '' } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false, visual_inspection: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const OFF_VIS = { scope_kinds: ['quality_photo', 'site', 'task', 'kcp'], model: '', max_images: 4, max_image_mb: 10, min_confidence: 0.6, retention_days: 365, draft_ttl_days: 30, daily_cost_cap: 0, cost_per_call: 0, cost_unit: 'USD', allow_external: false, emergency_stop: false, auto_request_on_photo: false, notify_reviewers: true, require_different_reviewer: true, escalation_hours: 48 };

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(12232001)`);
  admin = await plainAdmin(app, db);
  const grants = [...G('ai', 'view'), ...G('sites', 'view')];
  requester = await actor(app, db, { level: 'view', grants, regions: [5], modules: null });
  reviewer = await actor(app, db, { level: 'view', grants, regions: [5], modules: null });
  outsider = await actor(app, db, { level: 'view', grants, regions: [6], modules: null });
});

afterAll(async () => {
  await db.query(`DELETE FROM ai_visual_inspections WHERE quality_ref = 'ISDP09-TEST'`);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.visual'`, [JSON.stringify(OFF_VIS)]);
  await db.query(`SELECT pg_advisory_unlock(12232001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const readState = () => admin.api.call('get', '/settings/ai');

describe('the visual settings door (0.15.12232)', () => {
  it('the admin state carries the visual block; a plain user never sees it', async () => {
    const st = await readState();
    expect(st.status).toBe(200);
    const vis = (st.body as { visual?: { settings: { max_images: number; emergency_stop: boolean }; version: number } }).visual;
    expect(vis?.settings.max_images).toBe(4);
    expect(vis?.settings.emergency_stop).toBe(false);
    const pub = await requester.api.call('get', '/settings/ai');
    expect((pub.body as Record<string, unknown>).visual).toBeUndefined();
  });

  it('validation, save + audit, same values 409, stale tag 412', async () => {
    const st = await readState();
    const tag = `"${(st.body as { visual: { version: number } }).visual.version}"`;
    for (const bad of [
      { ...OFF_VIS, scope_kinds: ['nope'] }, { ...OFF_VIS, scope_kinds: [] },
      { ...OFF_VIS, max_images: 9 }, { ...OFF_VIS, min_confidence: 2 },
      { ...OFF_VIS, emergency_stop: 'yes' }, { ...OFF_VIS, extra: 1 },
    ]) {
      const r = await admin.api.call('put', '/settings/ai/visual', { ...bad, reason: 'visual validation test' }, { 'If-Match': tag });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    const on = { ...OFF_VIS, cost_per_call: 0.25, reason: 'visual settings test save' };
    const ok = await admin.api.call('put', '/settings/ai/visual', on, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect((await admin.api.call('put', '/settings/ai/visual', on, { 'If-Match': String(ok.headers.etag) })).status).toBe(409);
    expect((await admin.api.call('put', '/settings/ai/visual', { ...on, max_images: 2, reason: 'visual stale tag test' }, { 'If-Match': '"999"' })).status).toBe(412);
    const a = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE entity_id = 'ai.visual' AND action = 'ai_visual_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.reason).toBe('visual settings test save');
  });

  it('a plain user cannot write the visual settings (403)', async () => {
    const r = await requester.api.call('put', '/settings/ai/visual', { ...OFF_VIS, reason: 'a plain user cannot save this' });
    expect(r.status).toBe(403);
  });
});

describe('the draft queue and the human decision (0.15.12232)', () => {
  it('feature off refuses; on, a draft waits for a different reviewer and approval settles only the draft', async () => {
    const off = await requester.api.call('get', '/ai/visual-inspection');
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(jsonb_set(value, '{access}', '"read"'), '{features,visual_inspection}', 'true') WHERE key = 'ai.config'`);
    const ins = await q<{ id: string }>(db,
      `INSERT INTO ai_visual_inspections (status, requested_by, region_id, quality_ref, kcp_code, checklist, summary, findings, diff, sources, overall_confidence)
       VALUES ('draft', $1, 5, 'ISDP09-TEST', 'KCP-1', '[{"code":"antenna","label":"Antenna mounted"}]'::jsonb,
               'Draft summary', '[{"code":"antenna","status":"unclear","confidence":0.5,"evidence":"frame edge","note":""}]'::jsonb,
               '[{"code":"antenna","label":"Antenna mounted","expected":null,"observed":"unclear","confidence":0.5,"evidence":"frame edge"}]'::jsonb,
               '[{"entity":"kcp","id":"KCP-1","display":"KCP-1"}]'::jsonb, 0.5) RETURNING id`, [requester.user.id]);
    const id = ins[0]!.id;
    const list = await requester.api.call('get', '/ai/visual-inspection');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(id);
    expect(JSON.stringify(list.body)).toContain('"auto_accepted":false');
    // Region membership: the outsider (region 6) cannot see it.
    expect((await outsider.api.call('get', `/ai/visual-inspection/${id}`)).status).toBe(404);
    // Maker-checker: the requester cannot decide their own draft.
    expect((await requester.api.call('post', `/ai/visual-inspection/${id}/decision`, { decision: 'approved' })).status).toBe(403);
    // A different reviewer approves the draft; nothing else is accepted.
    const ok = await reviewer.api.call('post', `/ai/visual-inspection/${id}/decision`, { decision: 'approved', reason: 'Checked against the photo' });
    expect(ok.status).toBe(200);
    expect((ok.body as { status: string; auto_accepted: boolean }).status).toBe('approved');
    expect((ok.body as { auto_accepted: boolean }).auto_accepted).toBe(false);
    // Settled is final.
    expect((await reviewer.api.call('post', `/ai/visual-inspection/${id}/decision`, { decision: 'rejected', reason: 'too late' })).status).toBe(409);
  });

  it('stats answer live counts in scope and never claim auto-acceptance', async () => {
    const r = await requester.api.call('get', '/ai/visual-inspection/stats');
    expect(r.status).toBe(200);
    expect((r.body as { auto_accepted: boolean }).auto_accepted).toBe(false);
    const out = await outsider.api.call('get', '/ai/visual-inspection/stats');
    expect(out.status).toBe(200);
    expect((out.body as { pending: number }).pending).toBe(0);
  });
});
