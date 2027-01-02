import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiConnectionFingerprint, callEmbeddings, callModel, checkAiEndpoint, providerModel, redactText, withAiRetry, AiHttpError, type AiProviderCfg } from '../src/ai/ai.client';
import { resolvePinnedUrl } from '../src/integrations/pinned-https';
import { q } from './calc-helpers';
import { beginAs, delegate, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** AI foundation (migration 1661, contract 0.15.1661): access off by default (no read, no write); config and keys are admin doors; every call is audited; caps, the provider lock and the endpoint rule hold. The suite puts the setting back at the end. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let viewer: Actor;
let aiUser: Actor;
let regDelegate: Actor;
const REASON = 'AI foundation test';
const PROV = { endpoint_url: 'http://127.0.0.1:9/v1', models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 };
const CFG = {
  access: 'read', provider: 'local',
  providers: { local: { ...PROV }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } },
  external_allowed: false, fallback: true,
  features: { draft_text: true, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false },
  per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365,
};
const OFF = { ...CFG, access: 'off' };

beforeAll(async () => {
  // Own database (TEST_DATABASE_URL_AI, see global-setup): this suite rewrites ai.config; the features suite does the same.
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_AI });
  await db.connect();
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  aiUser = await actor(app, db, { level: 'view', grants: G('ai', 'view'), regions: null, modules: null });
  regDelegate = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, regDelegate.user.id, [['ai', 'edit']], [5]);
});
afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`DELETE FROM ai_provider`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF)]);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/ai');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/ai', body, tag === undefined ? {} : { 'If-Match': tag });

describe('the endpoint rule and redaction (unit)', () => {
  it('external needs https and a public address; local needs a loopback or private address', async () => {
    await expect(checkAiEndpoint('external', 'http://api.example.com/v1')).resolves.toBe('https only');
    await expect(checkAiEndpoint('external', 'https://127.0.0.1:8080/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('external', 'https://localhost:8080/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('local', 'http://127.0.0.1:11434/v1')).resolves.toBeNull();
    await expect(checkAiEndpoint('local', 'http://192.168.1.10:11434/v1')).resolves.toBeNull();
    await expect(checkAiEndpoint('local', 'http://8.8.8.8:8080/v1')).resolves.toBe('not a private address');
    await expect(checkAiEndpoint('local', 'not a url')).resolves.toBe('not a URL');
  });
  it('the connection-test fingerprint binds kind, endpoint, chat model and embeddings model (package 25)', () => {
    const base: AiProviderCfg = { endpoint_url: 'https://api.example.com/v1', models: ['m'], default_model: 'm', timeout_ms: 3000, embeddings_model: 'e' };
    const fp = aiConnectionFingerprint('external', base);
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(aiConnectionFingerprint('external', { ...base })).toBe(fp);
    expect(aiConnectionFingerprint('local', base)).not.toBe(fp);
    expect(aiConnectionFingerprint('external', { ...base, endpoint_url: 'https://other.example.com/v1' })).not.toBe(fp);
    expect(aiConnectionFingerprint('external', { ...base, default_model: 'm2', models: ['m2'] })).not.toBe(fp);
    expect(aiConnectionFingerprint('external', { ...base, embeddings_model: 'e2' })).not.toBe(fp);
    expect(aiConnectionFingerprint('external', { ...base, embeddings_model: '' })).not.toBe(fp);
  });
  it('redactText replaces the listed substrings; providerModel picks the default, then the first', () => {
    expect(redactText('call 091-2345 or 092-9999 now', ['091-2345', '092-9999'])).toBe('call … or … now');
    expect(providerModel({ endpoint_url: '', models: ['a', 'b'], default_model: 'b', timeout_ms: 3000, embeddings_model: '' })).toBe('b');
    expect(providerModel({ endpoint_url: '', models: ['a'], default_model: '', timeout_ms: 3000, embeddings_model: '' })).toBe('a');
    expect(providerModel({ endpoint_url: '', models: [], default_model: '', timeout_ms: 3000, embeddings_model: '' })).toBe('');
  });
});

describe('GET and PUT /settings/ai', () => {
  it('a plain user reads the public part only; an admin reads the full state; edits need the step-up and If-Match', async () => {
    const r = await read(viewer);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, access: 'off', can_edit: false });
    expect(r.body.providers).toBeUndefined();
    const a = await read(admin);
    expect(a.body).toMatchObject({ enabled: false, access: 'off', can_edit: true, has_key: { local: false, external: false } });
    expect(a.body.usage).toBeDefined();
    const tag = etag(a);
    const body = { ...CFG, reason: REASON };
    expect((await put(viewer, body, tag)).status).toBe(403);
    expect((await put(regDelegate, body, tag)).status).toBe(403);
    expect((await put(admin, body)).status).toBe(428);
    expect((await put(admin, body, '"999"')).status).toBe(412);
    expect((await put(noStep, body, tag)).body.code).toBe('step_up_required');
    for (const bad of [
      { ...body, access: 'write' },
      { ...body, providers: { ...CFG.providers, external: { endpoint_url: 'http://api.example.com/v1', models: [], default_model: '', timeout_ms: 30000 } } },
      { ...body, providers: { ...CFG.providers, local: { ...PROV, default_model: 'not-in-list' } } },
      { ...body, providers: { ...CFG.providers, local: { ...PROV, timeout_ms: 100 } } },
      { ...body, per_user_daily: 0 }, { ...body, retention_days: 3 }, { ...body, features: { ...CFG.features, nope: true } }, { ...body, reason: 'ab' }, { ...body, extra: 1 },
    ]) expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
  });

  it('saves and audits; the same values again are a 409; a key is write-only, per provider and stored as ciphertext', async () => {
    const cur = await read(admin);
    const ok = await put(admin, { ...CFG, reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ access: 'read', provider: 'local' });
    expect((await put(admin, { ...CFG, reason: REASON }, etag(ok))).status).toBe(409);
    const a = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_config_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.reason).toBe(REASON);
    const k = await admin.api.call('put', '/settings/ai/key', { provider: 'local', key: 'sk-test-1234567890', reason: REASON });
    expect(k.status).toBe(200);
    expect(k.body.has_key).toMatchObject({ local: true, external: false });
    const row = await q<{ key_enc: string }>(db, `SELECT key_enc FROM ai_provider WHERE provider = 'local'`);
    expect(row[0]?.key_enc).toMatch(/^v1:/);
    expect(row[0]?.key_enc).not.toContain('sk-test');
    expect(JSON.stringify(k.body)).not.toContain('sk-test');
    expect((await viewer.api.call('put', '/settings/ai/key', { provider: 'local', key: 'sk-nope-nope', reason: REASON })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/ai/key', { provider: 'nowhere', key: 'sk-nope-nope', reason: REASON })).status).toBe(422);
  });
});

describe('the union save (governance/eval/memory/semantic/report in one AiService)', () => {
  it('an older client that omits memory, embeddings_model and the newer switches wipes none of them', async () => {
    const memory = {
      session_ttl_hours: 24, max_turns: 7, max_sessions: 20, context_turns: 10, context_chars: 6000,
      emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true,
    };
    const full = {
      ...CFG,
      providers: { local: { ...PROV, embeddings_model: 'embed-model' }, external: CFG.providers.external },
      features: { ...CFG.features, ask: true, ask_memory: true, semantic_index: true, report_summary: true },
      memory, reason: REASON,
    };
    const saved = await put(admin, full, etag(await read(admin)));
    expect(saved.status).toBe(200);
    expect(saved.body.memory).toMatchObject({ max_turns: 7 });
    expect(saved.body.providers.local.embeddings_model).toBe('embed-model');
    expect(saved.body.features).toMatchObject({ ask: true, ask_memory: true, semantic_index: true, report_summary: true });
    // The older client: only the six switches it knows, no memory section, no embeddings_model.
    const older = await put(admin, { ...CFG, per_user_daily: 31, features: { ...CFG.features, ask: true }, reason: REASON }, etag(saved));
    expect(older.status).toBe(200);
    expect(older.body.memory).toMatchObject({ max_turns: 7 });
    expect(older.body.providers.local.embeddings_model).toBe('embed-model');
    expect(older.body.features).toMatchObject({ ask_memory: true, semantic_index: true, report_summary: true });
    // Restore the plain CFG shape for the suites below: every union switch off, memory and model explicit.
    const restored = await put(admin, {
      ...CFG,
      providers: { local: { ...PROV, embeddings_model: '' }, external: CFG.providers.external },
      features: { ...CFG.features, ask: false, ask_memory: false, semantic_index: false, report_summary: false },
      memory: { ...memory, max_turns: 50 }, reason: REASON,
    }, etag(older));
    expect(restored.status).toBe(200);
  });
});

describe('clear key and audited connection test (999712)', () => {
  it('clearing a key needs admin, step-up and a reason; the sealed row goes, has_key turns false, the audit carries no value; clearing again is a 409', async () => {
    const k = await admin.api.call('put', '/settings/ai/key', { provider: 'local', key: 'sk-clear-me-123', reason: REASON });
    expect(k.status).toBe(200);
    expect(k.body.has_key).toMatchObject({ local: true });
    expect((await viewer.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'local', reason: REASON })).status).toBe(403);
    expect((await noStep.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'local', reason: REASON })).body.code).toBe('step_up_required');
    expect((await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'local', reason: 'ab' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'nowhere', reason: REASON })).status).toBe(422);
    const cleared = await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'local', reason: REASON });
    expect(cleared.status).toBe(200);
    expect(cleared.body.has_key).toMatchObject({ local: false, external: false });
    expect(JSON.stringify(cleared.body)).not.toContain('sk-clear-me');
    expect(await q(db, `SELECT provider FROM ai_provider WHERE provider = 'local'`)).toEqual([]);
    const a = await q<{ after: { provider: string; has_key: boolean }; reason: string }>(db, `SELECT after, reason FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_key_clear' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.after).toMatchObject({ provider: 'local', has_key: false });
    expect(a[0]?.reason).toBe(REASON);
    expect(JSON.stringify(a)).not.toContain('sk-clear-me');
    expect((await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'local', reason: REASON })).status).toBe(409);
    expect((await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'external', reason: REASON })).status).toBe(409);
  });

  it('full provider delete removes endpoint, models and key together and switches AI off; calls page with no hard cap', async () => {
    expect((await put(admin, { ...CFG, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    expect((await admin.api.call('put', '/settings/ai/key', { provider: 'local', key: 'sk-delete-me-123', reason: REASON })).status).toBe(200);
    expect((await viewer.api.call('put', '/settings/ai/key', { action: 'delete_provider', provider: 'local', reason: REASON })).status).toBe(403);
    expect((await noStep.api.call('put', '/settings/ai/key', { action: 'delete_provider', provider: 'local', reason: REASON })).body.code).toBe('step_up_required');
    const deleted = await admin.api.call('put', '/settings/ai/key', { action: 'delete_provider', provider: 'local', reason: REASON });
    expect(deleted.status).toBe(200);
    expect(deleted.body.access).toBe('off');
    expect(deleted.body.fallback).toBe(false);
    expect(deleted.body.has_key).toMatchObject({ local: false });
    expect(deleted.body.providers.local).toMatchObject({ endpoint_url: '', models: [], default_model: '' });
    expect(JSON.stringify(deleted.body)).not.toContain('sk-delete-me');
    expect(await q(db, `SELECT provider FROM ai_provider WHERE provider = 'local'`)).toEqual([]);
    const a = await q<{ after: { provider: string; configured: boolean } }>(db, `SELECT after FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_provider_delete' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.after).toMatchObject({ provider: 'local', configured: false });
    // Pagination: seed three calls today and walk them one by one via next_offset.
    const uid = (await q<{ id: string }>(db, `SELECT id FROM users LIMIT 1`))[0]!.id;
    for (let i = 0; i < 3; i++)
      await db.query(`INSERT INTO ai_calls (user_id, feature, provider, model, status) VALUES ($1, 'draft_text', 'local', 'page-model', 'ok')`, [uid]);
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await admin.api.call('get', `/settings/ai/calls?limit=1&offset=${offset}`);
      expect(page.status).toBe(200);
      seen.push(...page.body.items.map((x: { id: string }) => x.id));
      offset = page.body.next_offset;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect((await admin.api.call('get', '/settings/ai/calls?limit=0')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/ai/calls?limit=1001')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/ai/calls?limit=abc')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/ai/calls?offset=-1')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/ai/calls?offset=2147483648')).status).toBe(422);
    await db.query(`DELETE FROM ai_calls WHERE model = 'page-model'`);
    expect((await put(admin, { ...OFF, reason: REASON }, etag(await read(admin)))).status).toBe(200);
  });

  it('every connection-test outcome is audited with a short code and no ai_calls row; a locked or unconfigured provider never leaves', async () => {
    const callsBefore = (await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM ai_calls`))[0]?.n;
    const auditCount = async () => Number((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_connection_test'`))[0]?.n);
    const before = await auditCount();
    // External is unconfigured and locked: refused before any network call, still audited.
    expect((await admin.api.call('post', '/settings/ai/test', { provider: 'external' })).status).toBe(422);
    expect((await viewer.api.call('post', '/settings/ai/test', { provider: 'local' })).status).toBe(403);
    // A fake local model server: the fixed ping succeeds and is audited ok.
    const seen: string[] = [];
    const fake = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        seen.push(req.url ?? '');
        if ((req.url ?? '').endsWith('/embeddings')) { res.setHeader('content-type', 'application/json'); res.end('{"data":[{"embedding":[0.1,0.2]}]}'); return; }
        res.setHeader('content-type', 'text/event-stream'); res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
    const saved = await put(admin, { ...CFG, providers: { local: { ...PROV, endpoint_url: url, embeddings_model: 'embed-model' }, external: CFG.providers.external }, reason: REASON }, etag(await read(admin)));
    expect(saved.status).toBe(200);
    const ok = await admin.api.call('post', '/settings/ai/test', { provider: 'local' });
    expect(ok.status).toBe(200);
    // Package 25: chat AND the configured embeddings model are tested, and the success is
    // bound to the forced fingerprint of exactly that endpoint/model/embeddings model.
    expect(seen.some((u) => u.endsWith('/embeddings'))).toBe(true);
    expect(ok.body).toMatchObject({ ok: true, provider: 'local', model: 'test-model', embeddings_tested: true,
      fingerprint: aiConnectionFingerprint('local', { ...PROV, endpoint_url: url, embeddings_model: 'embed-model' }) });
    await new Promise((r) => fake.close(r));
    // The same endpoint now refuses the connection: the failure is audited too, never a silent success.
    const bad = await admin.api.call('post', '/settings/ai/test', { provider: 'local' });
    expect(bad.status).not.toBe(200);
    const rows = await q<{ after: { provider: string; ok: boolean; error: string; fingerprint: string } }>(db, `SELECT after FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_connection_test' ORDER BY id DESC LIMIT 3`);
    expect(rows.map((r) => r.after.ok).reverse()).toEqual([false, true, false]);
    expect(rows.every((r) => typeof r.after.error === 'string' && r.after.error.length <= 200)).toBe(true);
    expect(rows.map((r) => r.after.fingerprint).reverse()[1]).toMatch(/^[0-9a-f]{64}$/);
    // The audit carries a short code only: no endpoint address, no provider text, no key.
    expect(rows.map((r) => r.after.error).reverse()).toEqual(['not_configured', '', expect.stringMatching(/^[A-Z][A-Z0-9_]+$/)]);
    expect(await auditCount()).toBe(before + 3);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM ai_calls`))[0]?.n).toBe(callsBefore);
    // Restore the plain CFG endpoint for the suites below (embeddings model cleared explicitly:
    // an omitted one is preserved by the no-wipe save).
    expect((await put(admin, { ...CFG, providers: { local: { ...PROV, embeddings_model: '' }, external: CFG.providers.external }, reason: REASON }, etag(await read(admin)))).status).toBe(200);
  });

  it('PLAN14-10: a failed connection test never activates, and the external provider needs a current successful test', async () => {
    // The previous case left the latest local test failed and access on. Switching off is free;
    // switching back on rides that failed test and is refused until a fresh test passes.
    expect((await put(admin, { ...OFF, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    const refused = await put(admin, { ...CFG, reason: REASON }, etag(await read(admin)));
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('connection test');
    // The external provider (Claude/ChatGPT/custom) never activates untested either.
    const ext = { ...CFG, provider: 'external', external_allowed: true,
      providers: { local: { ...PROV }, external: { endpoint_url: 'https://api.anthropic.com/v1', models: ['claude-test'], default_model: 'claude-test', timeout_ms: 30000 } } };
    expect((await put(admin, { ...ext, reason: REASON }, etag(await read(admin)))).status).toBe(422);
    // Save the local endpoint while off, test it against a fake model server, then activation passes.
    const fake = createServer((req, res) => {
      req.resume();
      req.on('end', () => { res.setHeader('content-type', 'text/event-stream'); res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'); });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
    const offFake = { ...OFF, providers: { local: { ...PROV, endpoint_url: url }, external: CFG.providers.external } };
    expect((await put(admin, { ...offFake, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    expect((await admin.api.call('post', '/settings/ai/test', { provider: 'local' })).status).toBe(200);
    expect((await put(admin, { ...offFake, access: 'read', reason: REASON }, etag(await read(admin)))).status).toBe(200);
    await new Promise((r) => fake.close(r));
    // Restore the plain CFG for the suites below (already on, same provider: no new activation).
    expect((await put(admin, { ...CFG, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    // The successful test is stale once the config was saved after it (the activation save and
    // the restore above), so it can no longer carry an external activation.
    await db.query('BEGIN');
    await beginAs(db, admin.user.id);
    const stale = await db.query(`SELECT ai_connection_test_state('local', $1) AS s`, [aiConnectionFingerprint('local', { ...PROV, embeddings_model: '' })]);
    await db.query('ROLLBACK');
    expect(stale.rows[0]?.s).toBe('none');
  });

  it('PLAN14-10: the external provider cannot become live through the fallback slot untested', async () => {
    // Access is on with the local provider (previous case). Configuring and unlocking the
    // external provider while fallback is off keeps it out of every call order, so the save
    // itself is free; enabling fallback would make it live, and that rides no successful
    // test of the saved endpoint, model and key, so it is refused and nothing changes.
    const ext = { endpoint_url: 'https://api.anthropic.com/v1', models: ['claude-test'], default_model: 'claude-test', timeout_ms: 30000 };
    const configured = { ...CFG, external_allowed: true, fallback: false, providers: { local: { ...PROV }, external: ext } };
    expect((await put(admin, { ...configured, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    const refused = await put(admin, { ...configured, fallback: true, reason: REASON }, etag(await read(admin)));
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('connection test');
    const after = await read(admin);
    expect(after.body).toMatchObject({ provider: 'local', external_allowed: true, fallback: false });
    // Restore the plain CFG for the suites below (external locked and unconfigured again).
    expect((await put(admin, { ...CFG, reason: REASON }, etag(after))).status).toBe(200);
  });

  it('PLAN14-10: the external key cannot be replaced while live untested; clearing stays immediate', async () => {
    const ext = { endpoint_url: 'https://api.anthropic.com/v1', models: ['claude-test'], default_model: 'claude-test', timeout_ms: 30000 };
    const configured = { ...CFG, external_allowed: true, fallback: false, providers: { local: { ...PROV }, external: ext } };
    expect((await put(admin, { ...configured, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    // Not live yet: setting the key is free. A current successful test is then on record
    // (seeded as the audit row a passing test writes; no real external call in the suite).
    expect((await admin.api.call('put', '/settings/ai/key', { provider: 'external', key: 'sk-live-external-1', reason: REASON })).status).toBe(200);
    await db.query(`INSERT INTO audit_log (action, entity_type, entity_id, after, reason) VALUES ('ai_connection_test', 'setting', 'ai.config', $1::jsonb, 'AI connection test')`,
      [JSON.stringify({ provider: 'external', ok: true, error: '', ms: 1, fingerprint: aiConnectionFingerprint('external', { ...ext, embeddings_model: '' }) })]);
    expect((await put(admin, { ...configured, fallback: true, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    // Live through the fallback slot: a replacement key would enter service untested.
    const refused = await admin.api.call('put', '/settings/ai/key', { provider: 'external', key: 'sk-live-external-2', reason: REASON });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('live');
    // Revocation never waits for deactivation.
    const cleared = await admin.api.call('put', '/settings/ai/key', { action: 'clear', provider: 'external', reason: REASON });
    expect(cleared.status).toBe(200);
    expect(cleared.body.has_key).toMatchObject({ external: false });
    expect((await put(admin, { ...CFG, reason: REASON }, etag(await read(admin)))).status).toBe(200);
  });

  it('the endpoint is resolved once and pinned: every answer must satisfy the kind rule (no rebinding between check and call)', async () => {
    // External rule (https + public): localhost and a private literal never pin.
    await expect(resolvePinnedUrl('https://localhost/v1', { schemes: ['https'], address: 'public' })).resolves.toEqual({ error: 'address not allowed' });
    await expect(resolvePinnedUrl('https://127.0.0.1/v1', { schemes: ['https'], address: 'public' })).resolves.toEqual({ error: 'address not allowed' });
    await expect(resolvePinnedUrl('http://api.example.com/v1', { schemes: ['https'], address: 'public' })).resolves.toEqual({ error: 'https only' });
    // Local rule (http/https + private only): localhost pins to loopback answers, a public literal is refused.
    const local = await resolvePinnedUrl('http://localhost:11434/v1', { schemes: ['http', 'https'], address: 'private' });
    expect('target' in local && local.target.addresses.length).toBeGreaterThan(0);
    if ('target' in local) for (const a of local.target.addresses) expect(a.address).toMatch(/^(127\.0\.0\.1|::1)$/);
    await expect(resolvePinnedUrl('http://8.8.8.8/v1', { schemes: ['http', 'https'], address: 'private' })).resolves.toEqual({ error: 'not a private address' });
    await expect(resolvePinnedUrl('file:///v1', { schemes: ['http', 'https'], address: 'private' })).resolves.toEqual({ error: 'http or https only' });
    // Blocked-for-webhooks is not private: documentation, multicast, reserved and
    // link-local (cloud metadata) addresses are not a local model server.
    for (const bad of ['http://203.0.113.10/v1', 'http://224.0.0.1/v1', 'http://169.254.169.254/v1', 'http://0.0.0.0/v1', 'http://[2001:db8::1]/v1'])
      await expect(resolvePinnedUrl(bad, { schemes: ['http', 'https'], address: 'private' })).resolves.toEqual({ error: 'not a private address' });
    await expect(checkAiEndpoint('local', 'http://203.0.113.10/v1')).resolves.toBe('not a private address');
    // Unique-local and v4-mapped loopback are private and pin.
    const ula = await resolvePinnedUrl('http://[fd00::1]:11434/v1', { schemes: ['http', 'https'], address: 'private' });
    expect('target' in ula && ula.target.addresses).toEqual([{ address: 'fd00::1', family: 6 }]);
    const mapped = await resolvePinnedUrl('http://[::ffff:127.0.0.1]:11434/v1', { schemes: ['http', 'https'], address: 'private' });
    expect('target' in mapped && mapped.target.addresses.length).toBe(1);
    await expect(resolvePinnedUrl('http://user:pass@127.0.0.1/v1', { schemes: ['http', 'https'], address: 'private' })).resolves.toEqual({ error: 'no credentials in the URL' });
    // The save-time check is the same resolution the connection pins (no divergent second DNS
    // rule): a trailing-dot localhost is still localhost for the external kind, and a query or
    // fragment in the saved endpoint is refused, because the client appends its fixed path to
    // the endpoint text and a smuggled `?`/`#` would move that path out of the request target
    // the key was configured for.
    await expect(checkAiEndpoint('external', 'https://localhost.:8080/v1')).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint('local', 'http://127.0.0.1:11434/v1?next=/elsewhere')).resolves.toBe('no query or fragment in the endpoint');
    await expect(checkAiEndpoint('external', 'https://api.example.com/v1#frag')).resolves.toBe('no query or fragment in the endpoint');
    await expect(checkAiEndpoint('local', 'http://127.0.0.1:11434/v1')).resolves.toBeNull();
  });

  it('bounded retry: transient statuses retry inside the budget, refusals and streamed tokens never do', async () => {
    const noSleep = async () => undefined;
    let n = 0;
    const ok = await withAiRetry(10_000, async () => { n += 1; if (n < 3) throw new AiHttpError(503); return 'done'; }, { sleep: noSleep, random: () => 0 });
    expect(ok).toEqual({ value: 'done', attempts: 3 });
    // A redirect or another 4xx is a refusal, not a transient failure: one attempt only.
    let m = 0;
    await expect(withAiRetry(10_000, async () => { m += 1; throw new AiHttpError(302); }, { sleep: noSleep })).rejects.toThrow('http 302');
    expect(m).toBe(1);
    // Once a token streamed, a later failure never re-sends (no second billed generation).
    let k = 0;
    await expect(withAiRetry(10_000, async () => { k += 1; throw new AiHttpError(503); }, { sleep: noSleep, emitted: () => true })).rejects.toThrow('http 503');
    expect(k).toBe(1);
    // Exhaustion reports the attempt count for the audit trace; the error carries no key or body.
    const err = await withAiRetry(10_000, async () => { throw new AiHttpError(429, 10); }, { sleep: noSleep }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiHttpError);
    expect((err as AiHttpError).attempts).toBe(3);
    expect((err as Error).message).toBe('http 429');
  });
});

describe('the call doors', () => {
  it('a call needs the mode, the feature switch, the ai view right and the provider lock; the daily cap holds; text stays out while keep_text is off', async () => {
    // One direct call as a user runs in its own transaction: beginAs signs the context for that transaction only,
    // and a refused call aborts its transaction, so the calls cannot share one. The transaction commits, so the
    // audit row of the successful call is there for the calls page below.
    await put(admin, { ...OFF, reason: REASON }, etag(await read(admin)));
    // beginAs signs for one transaction: the context and every door call it covers share that transaction,
    // and a refused call rolls back to its savepoint so the transaction can continue.
    const refused = async (sql: string, pattern: RegExp) => {
      await db.query('SAVEPOINT refused');
      await expect(db.query(sql)).rejects.toThrow(pattern);
      await db.query('ROLLBACK TO SAVEPOINT refused');
    };
    await db.query('BEGIN');
    await beginAs(db, aiUser.user.id);
    await refused(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'hello')`, /switched off/);
    await db.query('ROLLBACK');
    await put(admin, { ...CFG, per_user_daily: 1, reason: REASON }, etag(await read(admin)));
    await db.query('BEGIN');
    await beginAs(db, viewer.user.id);
    await refused(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'hello')`, /No right/);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, aiUser.user.id);
    await refused(`SELECT ai_call_begin('summarize', 'local', 'm', 10, 'hello')`, /feature is switched off/);
    await refused(`SELECT ai_call_begin('draft_text', 'external', 'm', 10, 'hello')`, /external provider is locked/i);
    const first = await db.query(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'secret prompt') AS id`);
    const id = first.rows[0]!.id as string;
    await refused(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'again')`, /daily AI limit/); // per_user_daily 1
    await db.query(`SELECT ai_call_finish($1::uuid, 'local', 'm', 'ok', 42, NULL, 'the answer')`, [id]);
    await db.query('COMMIT');
    const row = await q<{ status: string; provider: string; prompt_text: string | null; response_text: string | null; response_bytes: number }>(db, `SELECT status, provider, prompt_text, response_text, response_bytes FROM ai_calls WHERE id = $1`, [id]);
    expect(row[0]).toMatchObject({ status: 'ok', provider: 'local', prompt_text: null, response_text: null, response_bytes: 42 });
    const calls = await admin.api.call('get', '/settings/ai/calls');
    expect(calls.status).toBe(200);
    expect(calls.body.items).toMatchObject([{ id, feature: 'draft_text', provider: 'local', status: 'ok' }]);
    expect((await viewer.api.call('get', '/settings/ai/calls')).status).toBe(403);
    // The row served its purpose; the retention test below counts this user's rows, so it goes now.
    await db.query(`DELETE FROM ai_calls WHERE id = $1`, [id]);
  });
});

describe('the retention sweep (1662)', () => {
  it('ai_retention_tick deletes only the audit rows older than retention_days', async () => {
    expect((await put(admin, { ...CFG, retention_days: 30, reason: REASON }, etag(await read(admin)))).status).toBe(200);
    // The sweep count is global to this suite's own database: start from an empty audit so only the two rows below count.
    await db.query(`DELETE FROM ai_calls`);
    await db.query(`INSERT INTO ai_calls (user_id, feature, provider, model, status, created_at)
                    VALUES ($1, 'draft_text', 'local', 'm', 'ok', now() - interval '40 days'), ($1, 'draft_text', 'local', 'm', 'ok', now() - interval '2 days')`, [aiUser.user.id]);
    // the sweep is a signed-job door (job_name ai_retention), in its own transaction
    await db.query('BEGIN');
    await beginAs(db, null, { jobName: 'ai_retention' });
    const n = await db.query(`SELECT ai_retention_tick() AS n`);
    await db.query('COMMIT');
    expect(Number(n.rows[0]!.n)).toBe(1);
    const left = await q<{ created_at: string }>(db, `SELECT created_at FROM ai_calls WHERE user_id = $1 AND status = 'ok' AND model = 'm'`, [aiUser.user.id]);
    expect(left.length).toBe(1);
    const reg = await q<{ code: string; cadence: string }>(db, `SELECT code, cadence FROM job_registry WHERE code = 'ai_retention'`);
    expect(reg).toEqual([{ code: 'ai_retention', cadence: 'daily' }]);
  });
});

describe('the client against a fake model server', () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      req.on('data', () => undefined);
      req.on('end', () => {
        expect(req.headers.authorization).toBe('Bearer sk-fake');
        res.setHeader('content-type', 'text/event-stream');
        res.end('data: {"choices":[{"delta":{"content":"generated "}}]}\n\ndata: {"choices":[{"delta":{"content":"draft"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => { await new Promise((r) => server.close(r)); });
  it('streams one chat completion, accumulates the tokens and returns the text and byte counts', async () => {
    const p: AiProviderCfg = { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000, embeddings_model: '' };
    const seen: string[] = [];
    const reply = await callModel('local', p, 'test-model', 'sk-fake', 'say hello', { onToken: (tok) => seen.push(tok) });
    expect(reply.text).toBe('generated draft');
    expect(seen).toEqual(['generated ', 'draft']);
    expect(reply.requestBytes).toBeGreaterThan(10);
    expect(reply.responseBytes).toBeGreaterThan(5);
  });
  it('a non-stream answer is a bad-stream error, not a hang', async () => {
    const plain = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: 'x' } }] }));
      });
    });
    await new Promise<void>((r) => plain.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(plain.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000, embeddings_model: '' };
    await expect(callModel('local', p, 'm', null, 'hi')).rejects.toThrow();
    await new Promise((r) => plain.close(r));
  });
  it('does not follow a redirect: the checked endpoint is the only place the key goes (chat and embeddings)', async () => {
    let hit = false;
    const target = createServer((_q, r) => { hit = true; r.end('x'); });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const redir = createServer((req, res) => { req.resume(); req.on('end', () => { res.statusCode = 302; res.setHeader('location', `http://127.0.0.1:${(target.address() as AddressInfo).port}/v1/chat/completions`); res.end(); }); });
    await new Promise<void>((r) => redir.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(redir.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000, embeddings_model: 'm' };
    await expect(callModel('local', p, 'm', 'sk-fake-key', 'hi')).rejects.toThrow('http 302');
    await expect(callEmbeddings('local', p, 'm', 'sk-fake-key', 'hi')).rejects.toThrow('http 302');
    expect(hit).toBe(false);
    await new Promise((r) => redir.close(r)); await new Promise((r) => target.close(r));
  });
  it('refuses a forbidden endpoint at the connection itself, before any socket opens (chat and embeddings)', async () => {
    let hit = false;
    const server = createServer((_q, r) => { hit = true; r.end('x'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const cfg = (endpoint_url: string): AiProviderCfg => ({ endpoint_url, models: ['m'], default_model: 'm', timeout_ms: 30000, embeddings_model: 'm' });
    // Credentials in the URL and a non-https external endpoint are refused without touching the server.
    await expect(callModel('local', cfg(`http://user:pass@127.0.0.1:${port}/v1`), 'm', 'sk-fake-key', 'hi')).rejects.toThrow('no credentials in the URL');
    await expect(callEmbeddings('external', cfg(`http://127.0.0.1:${port}/v1`), 'm', 'sk-fake-key', 'hi')).rejects.toThrow('https only');
    // A public address for a local provider and a non-http(s) protocol never leave either.
    await expect(callModel('local', cfg('http://8.8.8.8:8080/v1'), 'm', null, 'hi')).rejects.toThrow('not a private address');
    await expect(callEmbeddings('local', cfg('file:///v1'), 'm', null, 'hi')).rejects.toThrow('http or https only');
    expect(hit).toBe(false);
    await new Promise((r) => server.close(r));
  });
  it('refuses a non-finite embeddings vector and an over-long stream line that does end', async () => {
    const bad = createServer((req, res) => { req.resume(); req.on('end', () => {
      if ((req.url ?? '').endsWith('/embeddings')) { res.setHeader('content-type', 'application/json'); res.end('{"data":[{"embedding":[0.1,1e999]}]}'); return; }
      res.setHeader('content-type', 'text/event-stream'); res.end('data: ' + 'a'.repeat(1_100_000) + '\n\ndata: [DONE]\n\n');
    }); });
    await new Promise<void>((r) => bad.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(bad.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000, embeddings_model: 'm' };
    await expect(callEmbeddings('local', p, 'm', null, 'hi')).rejects.toThrow('empty reply');
    await expect(callModel('local', p, 'm', null, 'hi')).rejects.toThrow('bad stream');
    await new Promise((r) => bad.close(r));
  });
  it('refuses a stream line that never ends', async () => {
    const endless = createServer((req, res) => { req.resume(); req.on('end', () => { res.setHeader('content-type', 'text/event-stream'); res.write('data: ' + 'a'.repeat(1_100_000)); res.end(); }); });
    await new Promise<void>((r) => endless.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(endless.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000, embeddings_model: '' };
    await expect(callModel('local', p, 'm', null, 'hi')).rejects.toThrow('bad stream');
    await new Promise((r) => endless.close(r));
  });
});
