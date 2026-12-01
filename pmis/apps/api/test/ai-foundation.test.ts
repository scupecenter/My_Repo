import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callModel, checkAiEndpoint, redactText, type AiConfig } from '../src/ai/ai.client';
import { q } from './calc-helpers';
import { beginAs, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** AI foundation (migration 1661, contract 0.15.1661): off by default; config and key are admin doors; every call is audited; caps and the endpoint rule hold. The suite puts the setting back at the end. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let viewer: Actor;
let aiUser: Actor;
let regDelegate: Actor;
const REASON = 'AI foundation test';
const CFG = {
  enabled: true, mode: 'local', endpoint_url: 'http://127.0.0.1:9/v1', model: 'test-model',
  features: { draft_text: true, summarize: false, nl_search: false, data_quality: false, doc_reading: false },
  per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [],
};
const OFF = { ...CFG, enabled: false };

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
    await expect(checkAiEndpoint({ mode: 'external', endpoint_url: 'http://api.example.com/v1' })).resolves.toBe('https only');
    await expect(checkAiEndpoint({ mode: 'external', endpoint_url: 'https://127.0.0.1:8080/v1' })).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint({ mode: 'external', endpoint_url: 'https://localhost:8080/v1' })).resolves.toBe('address not allowed');
    await expect(checkAiEndpoint({ mode: 'local', endpoint_url: 'http://127.0.0.1:11434/v1' })).resolves.toBeNull();
    await expect(checkAiEndpoint({ mode: 'local', endpoint_url: 'http://192.168.1.10:11434/v1' })).resolves.toBeNull();
    await expect(checkAiEndpoint({ mode: 'local', endpoint_url: 'http://8.8.8.8:8080/v1' })).resolves.toBe('not a private address');
    await expect(checkAiEndpoint({ mode: 'local', endpoint_url: 'not a url' })).resolves.toBe('not a URL');
  });
  it('redactText replaces the listed substrings', () => {
    expect(redactText('call 091-2345 or 092-9999 now', ['091-2345', '092-9999'])).toBe('call … or … now');
  });
});

describe('GET and PUT /settings/ai', () => {
  it('a plain user reads the public part only; an admin reads the full state; edits need the step-up and If-Match', async () => {
    const r = await read(viewer);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, can_edit: false });
    expect(r.body.endpoint_url).toBeUndefined();
    const a = await read(admin);
    expect(a.body).toMatchObject({ enabled: false, can_edit: true, has_key: false });
    expect(a.body.usage).toBeDefined();
    const tag = etag(a);
    const body = { ...CFG, reason: REASON };
    expect((await put(viewer, body, tag)).status).toBe(403);
    expect((await put(regDelegate, body, tag)).status).toBe(403);
    expect((await put(admin, body)).status).toBe(428);
    expect((await put(admin, body, '"999"')).status).toBe(412);
    expect((await put(noStep, body, tag)).body.code).toBe('step_up_required');
    for (const bad of [
      { ...body, mode: 'external', endpoint_url: 'http://api.example.com/v1' },
      { ...body, per_user_daily: 0 }, { ...body, features: { ...CFG.features, nope: true } }, { ...body, reason: 'ab' }, { ...body, extra: 1 },
    ]) expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
  });

  it('saves and audits; the same values again are a 409; the key is write-only and stored as ciphertext', async () => {
    const cur = await read(admin);
    const ok = await put(admin, { ...CFG, reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true, model: 'test-model' });
    expect((await put(admin, { ...CFG, reason: REASON }, etag(ok))).status).toBe(409);
    const a = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE entity_id = 'ai.config' AND action = 'ai_config_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.reason).toBe(REASON);
    const k = await admin.api.call('put', '/settings/ai/key', { key: 'sk-test-1234567890', reason: REASON });
    expect(k.status).toBe(200);
    expect(k.body.has_key).toBe(true);
    const row = await q<{ key_enc: string }>(db, `SELECT key_enc FROM ai_provider WHERE id = 1`);
    expect(row[0]?.key_enc).toMatch(/^v1:/);
    expect(row[0]?.key_enc).not.toContain('sk-test');
    expect(JSON.stringify(k.body)).not.toContain('sk-test');
    expect((await viewer.api.call('put', '/settings/ai/key', { key: 'sk-nope-nope', reason: REASON })).status).toBe(403);
  });
});

describe('the call doors', () => {
  it('a call needs the master switch, the feature switch and the ai view right; the daily cap holds; text stays out while keep_text is off', async () => {
    await put(admin, { ...OFF, reason: REASON }, etag(await read(admin)));
    await beginAs(db, aiUser.user.id);
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'm', 10, 'hello')`)).rejects.toThrow(/switched off/);
    await put(admin, { ...CFG, per_user_daily: 1, reason: REASON }, etag(await read(admin)));
    await beginAs(db, viewer.user.id);
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'm', 10, 'hello')`)).rejects.toThrow(/No right/);
    await beginAs(db, aiUser.user.id);
    await expect(db.query(`SELECT ai_call_begin('summarize', 'm', 10, 'hello')`)).rejects.toThrow(/feature is switched off/);
    const first = await db.query(`SELECT ai_call_begin('draft_text', 'm', 10, 'secret prompt') AS id`);
    const id = first.rows[0]!.id as string;
    await expect(db.query(`SELECT ai_call_begin('draft_text', 'm', 10, 'again')`)).rejects.toThrow(); // per_user_daily 1
    await db.query(`SELECT ai_call_finish($1::uuid, 'ok', 42, NULL, 'the answer')`, [id]);
    const row = await q<{ status: string; prompt_text: string | null; response_text: string | null; response_bytes: number }>(db, `SELECT status, prompt_text, response_text, response_bytes FROM ai_calls WHERE id = $1`, [id]);
    expect(row[0]).toMatchObject({ status: 'ok', prompt_text: null, response_text: null, response_bytes: 42 });
    await beginAs(db, admin.user.id);
    const calls = await admin.api.call('get', '/settings/ai/calls');
    expect(calls.status).toBe(200);
    expect(calls.body.items).toMatchObject([{ id, feature: 'draft_text', status: 'ok' }]);
    expect((await viewer.api.call('get', '/settings/ai/calls')).status).toBe(403);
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
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: 'generated draft' } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => { await new Promise((r) => server.close(r)); });
  it('posts one chat completion and returns the text and byte counts', async () => {
    const cfg = { ...CFG, endpoint_url: url } as unknown as AiConfig;
    const reply = await callModel(cfg, 'sk-fake', 'say hello');
    expect(reply.text).toBe('generated draft');
    expect(reply.requestBytes).toBeGreaterThan(10);
    expect(reply.responseBytes).toBeGreaterThan(5);
  });
});
