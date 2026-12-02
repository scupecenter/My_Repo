import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callModel, checkAiEndpoint, guardedLookup, providerModel, redactText, type AiProviderCfg } from '../src/ai/ai.client';
import { q } from './calc-helpers';
import { beginAs, delegate, startApp, superDb } from './helpers';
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
  features: { draft_text: true, summarize: false, nl_search: false, data_quality: false, doc_reading: false },
  per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365,
};
const OFF = { ...CFG, access: 'off' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  aiUser = await actor(app, db, { level: 'view', grants: G('ai', 'view'), regions: [5], modules: null });
  regDelegate = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, regDelegate.user.id, [['ai', 'edit']], [5]);
});
afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`DELETE FROM ai_provider`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF)]);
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
  it('redactText replaces the listed substrings; providerModel picks the default, then the first', () => {
    expect(redactText('call 091-2345 or 092-9999 now', ['091-2345', '092-9999'])).toBe('call … or … now');
    expect(providerModel({ endpoint_url: '', models: ['a', 'b'], default_model: 'b', timeout_ms: 3000 })).toBe('b');
    expect(providerModel({ endpoint_url: '', models: ['a'], default_model: '', timeout_ms: 3000 })).toBe('a');
    expect(providerModel({ endpoint_url: '', models: [], default_model: '', timeout_ms: 3000 })).toBe('');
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
  it('clears a key (reason, audit without a value); a second clear and a viewer are refused; the row stays and has_key turns false', async () => {
    await admin.api.call('put', '/settings/ai/key', { provider: 'external', key: 'sk-clear-1234567890', reason: REASON });
    expect((await viewer.api.call('post', '/settings/ai/key/clear', { provider: 'external', reason: REASON })).status).toBe(403);
    expect((await admin.api.call('post', '/settings/ai/key/clear', { provider: 'external', reason: 'x' })).status).toBe(422);
    const c = await admin.api.call('post', '/settings/ai/key/clear', { provider: 'external', reason: REASON });
    expect(c.status).toBe(200);
    expect(c.body.has_key.external).toBe(false);
    const row = await q<{ key_enc: string | null }>(db, `SELECT key_enc FROM ai_provider WHERE provider = 'external'`);
    expect(row[0]?.key_enc).toBeNull();
    const a = await q<{ after: { provider: string; has_key: boolean } }>(db, `SELECT after FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_key_clear' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.after).toMatchObject({ provider: 'external', has_key: false });
    expect((await admin.api.call('post', '/settings/ai/key/clear', { provider: 'external', reason: REASON })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/ai/key/clear', { provider: 'nowhere', reason: REASON })).status).toBe(422);
  });
});

describe('the call doors', () => {
  it('a call needs the mode, the feature switch, the ai view right and the provider lock; the daily cap holds; text stays out while keep_text is off', async () => {
    await put(admin, { ...OFF, reason: REASON }, etag(await read(admin)));
    await beginAs(db, aiUser.user.id);
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'hello')`)).rejects.toThrow(/switched off/);
    await put(admin, { ...CFG, per_user_daily: 1, reason: REASON }, etag(await read(admin)));
    await beginAs(db, viewer.user.id);
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'hello')`)).rejects.toThrow(/No right/);
    await beginAs(db, aiUser.user.id);
    await expect(db.query(`SELECT ai_call_begin('summarize', 'local', 'm', 10, 'hello')`)).rejects.toThrow(/feature is switched off/);
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'external', 'm', 10, 'hello')`)).rejects.toThrow(/external provider is locked/i);
    const first = await db.query(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'secret prompt') AS id`);
    const id = first.rows[0]!.id as string;
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'local', 'm', 10, 'again')`)).rejects.toThrow(); // per_user_daily 1
    await db.query(`SELECT ai_call_finish($1::uuid, 'local', 'm', 'ok', 42, NULL, 'the answer')`, [id]);
    const row = await q<{ status: string; provider: string; prompt_text: string | null; response_text: string | null; response_bytes: number }>(db, `SELECT status, provider, prompt_text, response_text, response_bytes FROM ai_calls WHERE id = $1`, [id]);
    expect(row[0]).toMatchObject({ status: 'ok', provider: 'local', prompt_text: null, response_text: null, response_bytes: 42 });
    await beginAs(db, admin.user.id);
    const calls = await admin.api.call('get', '/settings/ai/calls');
    expect(calls.status).toBe(200);
    expect(calls.body.items).toMatchObject([{ id, feature: 'draft_text', provider: 'local', status: 'ok' }]);
    expect((await viewer.api.call('get', '/settings/ai/calls')).status).toBe(403);
  });
});

describe('the retention sweep (1662)', () => {
  it('ai_retention_tick deletes only the audit rows older than retention_days', async () => {
    await put(admin, { ...CFG, retention_days: 30, reason: REASON }, etag(await read(admin)));
    await beginAs(db, aiUser.user.id);
    await db.query(`INSERT INTO ai_calls (user_id, feature, provider, model, status, created_at)
                    VALUES ($1, 'draft_text', 'local', 'm', 'ok', now() - interval '40 days'), ($1, 'draft_text', 'local', 'm', 'ok', now() - interval '2 days')`, [aiUser.user.id]);
    const n = await db.query(`SELECT ai_retention_tick() AS n`);
    expect(Number(n.rows[0]!.n)).toBe(1);
    const left = await q<{ created_at: string }>(db, `SELECT created_at FROM ai_calls WHERE user_id = $1 AND status = 'ok' AND model = 'm'`, [aiUser.user.id]);
    expect(left.length).toBe(1);
    const reg = await q<{ code: string; cadence: string }>(db, `SELECT code, cadence FROM job_registry WHERE code = 'ai_retention'`);
    expect(reg).toEqual([{ code: 'ai_retention', cadence: 'daily' }]);
  });
});

describe('POST /settings/ai/test (3812)', () => {
  it('sends one fixed message while AI is off, reports ok or a short code, audits each test, and the external lock holds', async () => {
    let seenAuth = ''; let seenBody = '';
    const fake = createServer((req, res) => {
      seenAuth = String(req.headers.authorization ?? '');
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => {
        seenBody = b;
        if (b.includes('"model":"bad-model"')) { res.statusCode = 404; res.end('no'); return; }
        res.setHeader('content-type', 'text/event-stream');
        res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
    const cfg = (model: string) => ({ ...OFF, providers: { ...OFF.providers, local: { ...PROV, endpoint_url: url, models: [model], default_model: model } }, reason: REASON });
    const callsBefore = (await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM ai_calls`))[0]?.n;
    expect((await put(admin, cfg('good-model'), etag(await read(admin)))).status).toBe(200);
    expect((await read(admin)).body.access).toBe('off');
    await admin.api.call('put', '/settings/ai/key', { provider: 'local', key: 'sk-test-1234567890', reason: REASON });
    expect((await viewer.api.call('post', '/settings/ai/test', { provider: 'local' })).status).toBe(403);
    expect((await admin.api.call('post', '/settings/ai/test', { provider: 'nowhere' })).status).toBe(422);
    const ok = await admin.api.call('post', '/settings/ai/test', { provider: 'local' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, provider: 'local', model: 'good-model' });
    expect(seenAuth).toBe('Bearer sk-test-1234567890');
    expect(seenBody).not.toMatch(/site|user|email/i);
    expect(JSON.stringify(ok.body)).not.toContain('sk-test');
    expect((await put(admin, cfg('bad-model'), etag(await read(admin)))).status).toBe(200);
    const bad = await admin.api.call('post', '/settings/ai/test', { provider: 'local' });
    expect(bad.body).toMatchObject({ ok: false, error: 'http 404' });
    const ext = await admin.api.call('post', '/settings/ai/test', { provider: 'external' });
    expect(ext.body).toMatchObject({ ok: false, error: 'not configured' });
    const a = await q<{ after: { ok: boolean } }>(db, `SELECT after FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_connection_test' ORDER BY id`);
    expect(a.map((x) => x.after.ok)).toEqual([true, false, false]);
    expect((await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM ai_calls`))[0]?.n).toBe(callsBefore);
    await new Promise((r) => fake.close(r));
  });
  it('the connection resolves the name itself and refuses an address the rule forbids (no rebinding between check and call)', async () => {
    const lookupFor = (kind: 'local' | 'external', host: string) => new Promise<unknown>((resolve) => guardedLookup(kind)(host, { all: true }, (err, addr) => resolve(err ? err.message : addr)));
    expect(await lookupFor('external', 'localhost')).toBe('address not allowed');
    expect(await lookupFor('local', 'localhost')).toEqual(expect.arrayContaining([expect.objectContaining({ address: expect.stringMatching(/^(127\.0\.0\.1|::1)$/) })]));
  });
});

describe('the client against a fake model server', () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let n = 0;
      req.on('data', (c: Buffer) => { n += c.length; });
      req.on('end', () => {
        expect(req.headers.authorization).toBe('Bearer sk-fake');
        expect(String(n)).toBeDefined();
        res.setHeader('content-type', 'text/event-stream');
        res.end('data: {"choices":[{"delta":{"content":"generated "}}]}\n\ndata: {"choices":[{"delta":{"content":"draft"}}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => { await new Promise((r) => server.close(r)); });
  it('streams one chat completion, accumulates the tokens and returns the text and byte counts', async () => {
    const p: AiProviderCfg = { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 };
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
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(plain.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000 };
    await expect(callModel('local', p, 'm', null, 'hi')).rejects.toThrow();
    await new Promise((r) => plain.close(r));
  });
  it('does not follow a redirect (the checked endpoint is the only place the key goes)', async () => {
    let hit = false;
    const target = createServer((_q, r) => { hit = true; r.end('x'); });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const redir = createServer((req, res) => { req.resume(); req.on('end', () => { res.statusCode = 302; res.setHeader('location', `http://127.0.0.1:${(target.address() as AddressInfo).port}/v1/chat/completions`); res.end(); }); });
    await new Promise<void>((r) => redir.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(redir.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000 };
    await expect(callModel('external', p, 'm', 'sk-fake-key', 'hi')).rejects.toThrow();
    expect(hit).toBe(false);
    await new Promise((r) => redir.close(r)); await new Promise((r) => target.close(r));
  });
  it('refuses a stream line that never ends', async () => {
    const endless = createServer((req, res) => { req.resume(); req.on('end', () => { res.setHeader('content-type', 'text/event-stream'); res.write('data: ' + 'a'.repeat(1_100_000)); res.end(); }); });
    await new Promise<void>((r) => endless.listen(0, '127.0.0.1', r));
    const p: AiProviderCfg = { endpoint_url: `http://127.0.0.1:${(endless.address() as AddressInfo).port}/v1`, models: ['m'], default_model: 'm', timeout_ms: 30000 };
    await expect(callModel('local', p, 'm', null, 'hi')).rejects.toThrow();
    await new Promise((r) => endless.close(r));
  });
});
