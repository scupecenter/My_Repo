import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** AI write side (migration 2020): off by default; admin-only switches and tokens; the right ai.write; a proposal waits for the asker's approval; a refused execution is recorded as failed; every step is audited. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let admin2: Actor;
let writer: Actor;
let reader: Actor;
let writer2: Actor;
let server: Server;
let reply = '';
const REASON = 'AI write test';
const CFG_OFF = {
  access: 'off', provider: 'local',
  providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } },
  external_allowed: false, fallback: false,
  features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false },
  per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365,
};
const WRITE = {
  enabled: true,
  scopes: {
    draft_records: { enabled: true, approval_required: true, phase: 'general', pilot_users: [], providers: ['local'], models: ['m'] },
    comments: { enabled: false, approval_required: true, phase: 'off', pilot_users: [], providers: [], models: [] },
    status_moves: { enabled: false, approval_required: true, phase: 'off', pilot_users: [], providers: [], models: [] },
    documents: { enabled: false, approval_required: true, phase: 'off', pilot_users: [], providers: [], models: [] },
  },
  per_user_daily_writes: 20, global_daily_writes: 500, proposal_ttl_hours: 24, maker_checker_scopes: ['status_moves', 'documents'], require_reason: false,
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  admin = await plainAdmin(app, db);
  admin2 = await plainAdmin(app, db);
  writer = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai', 'create')], regions: [5], modules: null });
  writer2 = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai', 'create')], regions: [5], modules: null });
  reader = await actor(app, db, { level: 'view', grants: G('ai', 'view'), regions: [5], modules: null });
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const cfg = { ...CFG_OFF, access: 'read_write', providers: { ...CFG_OFF.providers, local: { endpoint_url: url, models: ['m'], default_model: 'm', timeout_ms: 30000 } } };
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
});
afterAll(async () => {
  await db.query(`DELETE FROM ai_write_requests`).catch(() => undefined);
  await db.query(`DELETE FROM ai_write_keys`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(CFG_OFF)]);
  await new Promise<void>((r) => server.close(() => r()));
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const propose = (who: Actor, client_id: string) => who.api.call('post', '/ai/write/propose', { scope: 'draft_records', client_id, instruction: 'Create a draft record', target: {} });
/** A relaxing governance save is staged; a second admin confirms it (9661 two-admin rule). */
async function saveWrite(body: Record<string, unknown>) {
  const r = await admin.api.call('put', '/settings/ai/write', { ...body, reason: REASON }, { 'If-Match': '*' });
  if (r.status === 200 && (r.body as { staged?: unknown }).staged) {
    const c = await admin2.api.call('post', '/settings/ai/write/confirm', { reason: REASON }, { 'If-Match': '*' });
    expect(c.status).toBe(200);
    return c;
  }
  return r;
}

describe('AI write', () => {
  it('is off by default: no scope is usable and a proposal is refused before any model call', async () => {
    expect((await admin.api.call('get', '/ai/write')).body).toMatchObject({ can_write: false, can_edit: true });
    expect((await propose(writer, 'client-off-0001')).status).toBe(409);
    // AI-04 QC and governed preview are off by default too (9946).
    expect((await writer.api.call('post', '/ai/write/qc', { records: [{ id: 'r1', fields: {} }] })).status).toBe(422);
    expect((await writer.api.call('post', '/ai/write/preview', { scope: 'draft_records', proposal: { kind: 'record_create', register_key: 'x', body: {} } })).status).toBe(422);
    // AI-05 ops/automation draft is off by default (9942, simulate_only).
    expect((await writer.api.call('post', '/ai/write/ops-plan', { instruction: 'When a task is overdue, notify the owner' })).status).toBe(422);
  });

  it('the switches and the tokens are admin-only, need the step-up, and a token is write-only ciphertext', async () => {
    const st = await admin.api.call('get', '/ai/write');
    const tag = etag(st);
    expect((await writer.api.call('put', '/settings/ai/write', { ...WRITE, reason: REASON }, { 'If-Match': tag })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/ai/write', { ...WRITE, scopes: { ...WRITE.scopes, nope: { enabled: true, approval_required: true } }, reason: REASON }, { 'If-Match': tag })).status).toBe(422);
    const ok = await saveWrite({ ...WRITE });
    expect(ok.status).toBe(200);
    expect(ok.body.write.scopes.draft_records.approval_required).toBe(true);
    const k = await admin.api.call('put', '/settings/ai/write/key', { scope: 'draft_records', key: 'sk-write-1234567890', reason: REASON });
    expect(k.status).toBe(200);
    expect(JSON.stringify(k.body)).not.toContain('sk-write');
    const row = await q<{ key_enc: string }>(db, `SELECT key_enc FROM ai_write_keys WHERE scope = 'draft_records'`);
    expect(row[0]?.key_enc).toMatch(/^v1:/);
    // the connection save keeps the stored write block
    const cur = await admin.api.call('get', '/settings/ai');
    const cfg = { ...cur.body }; for (const k of ['write','enabled','updated_at','updated_by','version','can_edit','has_key','usage']) delete cfg[k];
    const saved = await admin.api.call('put', '/settings/ai', { ...cfg, per_user_daily: 31, reason: REASON }, { 'If-Match': '*' });
    expect(saved.status).toBe(200);
    expect((await admin.api.call('get', '/ai/write')).body.write.enabled).toBe(true);
  });

  it('needs the ai.write right: a reader is refused, the writer proposes, only the asker approves, a refused execution is recorded as failed', async () => {
    expect((await propose(reader, 'client-read-0001')).status).toBe(403);
    reply = 'Here: {"kind":"comment_task","task_id":"00000000-0000-4000-8000-000000000000","text":"x"}';
    expect((await propose(writer, 'client-wrong-0001')).status).toBe(422); // a kind outside the scope is not accepted
    reply = '{"kind":"record_create","register_key":"no_such_register","body":{"a":1}}';
    const p = await propose(writer, 'client-ok-0001');
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ status: 'proposed', approval_required: true, kind: 'record_create' });
    expect((await propose(writer, 'client-ok-0001')).body.id).toBe(p.body.id); // idempotent by client id
    expect((await reader.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(404);
    const a = await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {});
    expect(a.status).toBe(200);
    expect(a.body.status).toBe('failed'); // the register service refused the unknown register, as it would for a person
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(409); // runs once
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE entity_type = 'ai_write' AND entity_id = $1 ORDER BY id`, [p.body.id]);
    expect(audit.map((x) => x.action)).toEqual(['ai_write_proposed', 'ai_write_approved', 'ai_write_failed']);
    const mine = await writer.api.call('get', '/ai/write/requests');
    expect(mine.body.items.some((r: { id: string }) => r.id === p.body.id)).toBe(true);
    expect((await reader.api.call('get', '/ai/write/requests')).body.items).toHaveLength(0);
  });

  it('a rejected proposal never runs; the daily write cap refuses more', async () => {
    reply = '{"kind":"record_create","register_key":"no_such_register","body":{"a":1}}';
    const p = await propose(writer, 'client-rej-0001');
    const r = await writer.api.call('post', `/ai/write/requests/${p.body.id}/reject`, {});
    expect(r.body.status).toBe('rejected');
    await saveWrite({ ...WRITE, per_user_daily_writes: 1 });
    expect((await propose(writer, 'client-cap-0001')).status).toBe(409);
  });
});

describe('AI write second approver (optional, off by default)', () => {
  it('while on, the asker needs another holder of ai.write to confirm first; the asker never confirms their own; it still runs as the asker', async () => {
    const cur = await admin.api.call('get', '/ai/write');
    expect(cur.body.write.second_approver).toBe(false);
    const on = await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: true });
    expect(on.status).toBe(200);
    reply = '{"kind":"record_create","register_key":"no_such_register","body":{"a":1}}';
    const p = await propose(writer, 'client-two-0001');
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(409);
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(404);
    expect((await reader.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(403);
    expect((await writer2.api.call('get', '/ai/write/requests?pending=1')).body.items.map((r: { id: string }) => r.id)).toContain(p.body.id);
    expect((await writer2.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(200);
    expect((await writer2.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(404); // only the asker settles
    const a = await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {});
    expect(a.status).toBe(200);
    expect(a.body.status).toBe('failed');
  });
});

describe('AI write maker-checker scopes and proposal expiry', () => {
  it('a maker-checker scope needs a second approver even with second_approver off; an expired proposal cannot be approved', async () => {
    await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: false, maker_checker_scopes: ['draft_records'] });
    reply = '{"kind":"record_create","register_key":"no_such_register","body":{"a":1}}';
    const p = await propose(writer, 'client-maker-0001');
    expect(p.status).toBe(201);
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(409);
    expect((await writer2.api.call('get', '/ai/write/requests?pending=1')).body.items.map((r: { id: string }) => r.id)).toContain(p.body.id);
    expect((await writer2.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(200);
    await db.query(`UPDATE ai_write_requests SET created_at = now() - interval '25 hours' WHERE id = $1`, [p.body.id]);
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(409);
    await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: false });
  });
});

describe('item 37 independent maker-checker and sovereign ban (999696)', () => {
  it('a sensitive draft needs an independent checker even with every switch off; a low-risk draft does not', async () => {
    await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: false, maker_checker_scopes: [] });
    reply = '{"kind":"record_create","register_key":"invoices","body":{"amount":5}}';
    const p = await propose(writer, 'client-item37-sensitive');
    expect(p.status).toBe(201);
    expect(p.body.hitl.maker_checker_required).toBe(true);
    // The asker alone cannot settle it, and cannot check their own work.
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(422);
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(404);
    // It waits in the independent checker's pending list.
    expect((await writer2.api.call('get', '/ai/write/requests?pending=1')).body.items.map((r: { id: string }) => r.id)).toContain(p.body.id);
    expect((await writer2.api.call('post', `/ai/write/requests/${p.body.id}/second`, {})).status).toBe(200);
    expect((await writer.api.call('post', `/ai/write/requests/${p.body.id}/approve`, {})).status).toBe(200);
    // Low-risk draft: normal single human review, no checker.
    reply = '{"kind":"record_create","register_key":"no_such_register","body":{"a":1}}';
    const low = await propose(writer, 'client-item37-lowrisk');
    expect(low.status).toBe(201);
    expect(low.body.hitl.maker_checker_required).toBe(false);
    expect((await writer.api.call('post', `/ai/write/requests/${low.body.id}/approve`, {})).status).toBe(200);
  });

  it('PAC/FAC/custody/retention proposals are refused outright and never stored', async () => {
    await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: false, maker_checker_scopes: [] });
    for (const [client, payload] of [
      ['client-item37-pac', '{"kind":"record_create","register_key":"pac_certificates","body":{"title":"x"}}'],
      ['client-item37-fac', '{"kind":"record_create","register_key":"fac","body":{"title":"x"}}'],
      ['client-item37-custody', '{"kind":"record_create","register_key":"custody_transfers","body":{"title":"x"}}'],
      ['client-item37-retention', '{"kind":"record_create","register_key":"sites","body":{"retention_release":true}}'],
    ] as const) {
      reply = payload;
      expect((await propose(writer, client)).status).toBe(422);
      const rows = await db.query(`SELECT count(*)::int AS n FROM ai_write_requests WHERE client_id = $1`, [client]);
      expect(rows.rows[0].n).toBe(0);
    }
    await saveWrite({ ...WRITE, per_user_daily_writes: 50, second_approver: false });
  });
});
