import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/**
 * Item 38 (999697): the AI record reader's O&M kinds read through the one
 * database door, gated by the ai_read.om scope, the caller's unit view
 * right, and region/project/custody visibility in the database. A hidden
 * row is absent (404 / not listed / not counted), the same shape as a
 * missing id. Kinds whose O&M table has not landed yet answer absent and
 * empty, never an invented row; once the O&M carriers merge, the same
 * assertions cover their real rows. The suite puts every setting back.
 */
let app: NestExpressApplication;
let db: PgClient;
let omUser: Actor;
let noScope: Actor;
let noUnit: Actor;
let assetIn = '';
let assetOut = '';
const MISSING = '00000000-0000-4000-8000-000000000000';
const OM_KINDS = ['om-handover-batch', 'om-custody-transfer', 'om-ticket', 'om-noc-event', 'om-asset'] as const;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734002)`);
  const other = Number((await db.query(`SELECT id FROM regions WHERE id <> 5 ORDER BY id LIMIT 1`)).rows[0]?.id ?? 6);
  const siteIn = await makeSite(db, 5, { prefix: 'OMR' });
  const siteOut = await makeSite(db, other, { prefix: 'OMX' });
  const userId = String((await db.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id);
  for (const [site, label] of [[siteIn, 'in'], [siteOut, 'out']] as const) {
    const siteCode = String((await db.query(`SELECT site_code FROM sites WHERE id = $1`, [site.id])).rows[0].site_code);
    const code = `OMR38-${label}-${Date.now()}`;
    const r = await db.query(
      `INSERT INTO asset_lifecycle (code, asset_ref, site_ref, asset_kind, title_en, condition, created_by, updated_by)
       VALUES ($1, $1, $2, 'rectifier', 'Item 38 asset', 'good', $3, $3) RETURNING id::text`,
      [code, siteCode, userId]);
    if (label === 'in') assetIn = r.rows[0].id; else assetOut = r.rows[0].id;
  }
  const grants = [...G('ai', 'view'), ...G('ai_read.om', 'view'), ...G('sites', 'view'),
    ...G('contract_lifecycle', 'view'), ...G('corrective_work_orders', 'view')];
  omUser = await actor(app, db, { level: 'view', grants, regions: [5], modules: null });
  noScope = await actor(app, db, {
    level: 'view',
    grants: [...G('ai', 'view'), ...G('sites', 'view'), ...G('contract_lifecycle', 'view'), ...G('corrective_work_orders', 'view')],
    regions: [5], modules: null,
  });
  noUnit = await actor(app, db, {
    level: 'view',
    grants: [...G('ai', 'view'), ...G('ai_read.om', 'view')],
    regions: [5], modules: null,
  });
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`SELECT pg_advisory_unlock(9734002)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const read = (who: Actor, kind: string, id: string) => who.api.call('get', `/ai/records/${kind}/${id}`);

describe('item 38 AI reader O&M kinds (999697)', () => {
  it('reads an in-scope asset; an out-of-region asset is absent, like a missing id', async () => {
    const ok = await read(omUser, 'om-asset', assetIn);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ kind: 'om-asset', id: assetIn });
    const fields = (ok.body as { fields: { code: string }[] }).fields.map((f) => f.code);
    expect(fields).toContain('code');
    expect(fields).not.toContain('owner_id');
    const denied = await read(omUser, 'om-asset', assetOut);
    const missing = await read(omUser, 'om-asset', MISSING);
    expect(denied.status).toBe(404);
    expect(missing.status).toBe(404);
    expect((denied.body as { code?: string }).code).toBe((missing.body as { code?: string }).code);
  });

  it('list and count never reveal the out-of-scope asset', async () => {
    const list = await omUser.api.call('post', '/ai/records/list', { kind: 'om-asset', q: 'OMR38', limit: 50 });
    expect(list.status).toBe(200);
    const ids = (list.body as { items: { id: string }[] }).items.map((i) => i.id);
    expect(ids).toContain(assetIn);
    expect(ids).not.toContain(assetOut);
    const agg = await omUser.api.call('post', '/ai/records/aggregate', { kind: 'om-asset', q: 'OMR38' });
    expect(agg.status).toBe(200);
    expect((agg.body as { total: number }).total).toBe(ids.length);
  });

  it('the ai_read.om scope and the unit right both gate every O&M kind', async () => {
    for (const kind of OM_KINDS) {
      expect((await read(noScope, kind, assetIn)).status, `${kind} without ai_read.om is 403`).toBe(403);
    }
    // Scope alone never widens past the unit permission: absent, not read.
    expect((await read(noUnit, 'om-asset', assetIn)).status).toBe(404);
    const list = await noUnit.api.call('post', '/ai/records/list', { kind: 'om-asset', q: 'OMR38', limit: 50 });
    expect(list.status).toBe(200);
    expect((list.body as { items: unknown[]; total: number }).total).toBe(0);
  });

  it('kinds whose O&M table has not landed answer absent/empty, never a row', async () => {
    for (const kind of OM_KINDS) {
      const r = await read(omUser, kind, MISSING);
      expect(r.status, `${kind} missing id is 404`).toBe(404);
      const list = await omUser.api.call('post', '/ai/records/list', { kind, q: 'no-such-om-row-38', limit: 5 });
      expect(list.status, `${kind} list answers`).toBe(200);
      expect((list.body as { total: number }).total).toBe(0);
    }
  });
});
