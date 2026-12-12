import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FT-32 PART 2: requests, role separation, release records, rollback, approval settings. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const B = '/settings/marketplace';
let n = 0;
const CARDS = ['switch:weather', 'switch:ocr', 'switch:outbound'];
const key = () => CARDS[n++ % CARDS.length];

async function admin() {
  const u = await makeAdmin(db);
  const api = await loggedIn(app, u);
  expect((await api.stepUp(u.password)).status).toBe(200);
  return { u, api };
}
const find = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id) as Record<string, unknown> | undefined;

describe('marketplace requests', () => {
  it('a request for an unknown part is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('post', `${B}/requests`, { card_key: 'switch:nosuch', action: 'install' })).status).toBe(422);
  });

  it('a plain user can ask and withdraw but cannot read the list or decide', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const made = await a.api.call('post', `${B}/requests`, { card_key: key(), action: 'install' });
    expect(made.status).toBe(201);
    expect((await a.api.call('get', `${B}/requests`)).status).toBe(403);
    expect((await a.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'self approve' }, { 'If-Match': '"1"' })).status).toBe(403);
    expect((await a.api.call('post', `${B}/requests/${made.body.id}/withdraw`, {})).status).toBe(200);
    const ad = await admin();
    const list = await ad.api.call('get', `${B}/requests`);
    expect(find(list.body, made.body.id)?.status).toBe('withdrawn');
  });

  it('the requester who is a System Admin cannot decide or apply their own request; the approver cannot apply either', async () => {
    const one = await admin();
    const two = await admin();
    const three = await admin();
    const made = await one.api.call('post', `${B}/requests`, { card_key: key(), action: 'install' });
    expect(made.status).toBe(201);
    const own = await one.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'my own request' }, { 'If-Match': '"1"' });
    expect(own.status).toBeGreaterThanOrEqual(400);
    const ok = await two.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'looks fine to me' }, { 'If-Match': '"1"' });
    expect(ok.status).toBe(200);
    const ownApply = await one.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(ownApply.status).toBeGreaterThanOrEqual(400);
    const approverApply = await two.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(approverApply.status).toBeGreaterThanOrEqual(400);
    const applied = await three.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(applied.status).toBe(200);
    const audit = await db.query(`SELECT count(*)::int AS c FROM audit_log WHERE entity_id = $1`, [made.body.id]);
    expect(audit.rows[0].c).toBeGreaterThan(0);
  });

  it('an open request past its expiry shows as expired', async () => {
    const ad = await admin();
    const made = await ad.api.call('post', `${B}/requests`, { card_key: key(), action: 'suspend' });
    await db.query(`UPDATE marketplace_requests SET expires_at = now() - interval '1 day' WHERE id = $1`, [made.body.id]);
    const list = await ad.api.call('get', `${B}/requests`);
    expect(find(list.body, made.body.id)?.status).toBe('expired');
  });
});

describe('marketplace releases', () => {
  it('a release that failed its scan cannot be enabled, and a rollback needs a second administrator', async () => {
    const one = await admin();
    const two = await admin();
    const card = key();
    const bad = await one.api.call('post', `${B}/releases`, { card_key: card, version: '1.0.0', fingerprint: 'sha256:deadbeef01', scan_status: 'scan_fail', scan_result: 'known issue', reason: 'record the scan' });
    expect(bad.status).toBe(201);
    expect((await one.api.call('put', `${B}/releases/${bad.body.id}/enabled`, { enabled: true, reason: 'try to enable' })).status).toBeGreaterThanOrEqual(400);
    const good = await one.api.call('post', `${B}/releases`, { card_key: card, version: '1.1.0', fingerprint: 'sha256:deadbeef02', scan_status: 'scan_pass', scan_result: 'clean', scanned_at: '2026-12-05T10:00:00Z', settings_snapshot: {}, reason: 'record the scan' });
    expect(good.status).toBe(201);
    const rb = await one.api.call('post', `${B}/requests`, { card_key: card, action: 'rollback', release_id: good.body.id });
    expect(rb.status).toBe(201);
    expect((await one.api.call('put', `${B}/requests/${rb.body.id}/decision`, { approve: true, reason: 'my own rollback' }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400);
    expect((await two.api.call('put', `${B}/requests/${rb.body.id}/decision`, { approve: true, reason: 'rollback is safe' }, { 'If-Match': '"1"' })).status).toBe(200);
  });
});

describe('marketplace approval settings', () => {
  it('needs a reason and the current version', async () => {
    const ad = await admin();
    const cur = await ad.api.call('get', `${B}/approvals`);
    expect(cur.status).toBe(200);
    const v = String(cur.body.version);
    const body = { request_ttl_days: 14, alerts: true, retention_days: 400 };
    expect((await ad.api.call('put', `${B}/approvals`, body, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await ad.api.call('put', `${B}/approvals`, { ...body, reason: 'tighten expiry' }, { 'If-Match': `"${Number(v) + 5}"` })).status).toBe(412);
    const ok = await ad.api.call('put', `${B}/approvals`, { ...body, reason: 'tighten expiry' }, { 'If-Match': `"${v}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.request_ttl_days).toBe(14);
  });
});
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FT-32 PART 2: requests, role separation, release records, rollback, approval settings. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const B = '/settings/marketplace';
let n = 0;
const CARDS = ['switch:weather', 'switch:ocr', 'switch:outbound'];
const key = () => CARDS[n++ % CARDS.length];

async function admin() {
  const u = await makeAdmin(db);
  const api = await loggedIn(app, u);
  expect((await api.stepUp(u.password)).status).toBe(200);
  return { u, api };
}
const find = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id) as Record<string, unknown> | undefined;

describe('marketplace requests', () => {
  it('a request for an unknown part is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('post', `${B}/requests`, { card_key: 'switch:nosuch', action: 'install' })).status).toBe(422);
  });

  it('a plain user can ask and withdraw but cannot read the list or decide', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const made = await a.api.call('post', `${B}/requests`, { card_key: key(), action: 'install' });
    expect(made.status).toBe(201);
    expect((await a.api.call('get', `${B}/requests`)).status).toBe(403);
    expect((await a.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'self approve' }, { 'If-Match': '"1"' })).status).toBe(403);
    expect((await a.api.call('post', `${B}/requests/${made.body.id}/withdraw`, {})).status).toBe(200);
    const ad = await admin();
    const list = await ad.api.call('get', `${B}/requests`);
    expect(find(list.body, made.body.id)?.status).toBe('withdrawn');
  });

  it('the requester who is a System Admin cannot decide or apply their own request; the approver cannot apply either', async () => {
    const one = await admin();
    const two = await admin();
    const three = await admin();
    const made = await one.api.call('post', `${B}/requests`, { card_key: key(), action: 'install' });
    expect(made.status).toBe(201);
    const own = await one.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'my own request' }, { 'If-Match': '"1"' });
    expect(own.status).toBeGreaterThanOrEqual(400);
    const ok = await two.api.call('put', `${B}/requests/${made.body.id}/decision`, { approve: true, reason: 'looks fine to me' }, { 'If-Match': '"1"' });
    expect(ok.status).toBe(200);
    const ownApply = await one.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(ownApply.status).toBeGreaterThanOrEqual(400);
    const approverApply = await two.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(approverApply.status).toBeGreaterThanOrEqual(400);
    const applied = await three.api.call('post', `${B}/requests/${made.body.id}/apply`, undefined, { 'If-Match': '"2"' });
    expect(applied.status).toBe(200);
    const audit = await db.query(`SELECT count(*)::int AS c FROM audit_log WHERE entity_id = $1`, [made.body.id]);
    expect(audit.rows[0].c).toBeGreaterThan(0);
  });

  it('an open request past its expiry shows as expired', async () => {
    const ad = await admin();
    const made = await ad.api.call('post', `${B}/requests`, { card_key: key(), action: 'suspend' });
    await db.query(`UPDATE marketplace_requests SET expires_at = now() - interval '1 day' WHERE id = $1`, [made.body.id]);
    const list = await ad.api.call('get', `${B}/requests`);
    expect(find(list.body, made.body.id)?.status).toBe('expired');
  });
});

describe('marketplace expire step (9465)', () => {
  it('refuses a session with no signed-in person', async () => {
    await expect(db.query('SELECT marketplace_requests_expire()')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('marketplace releases', () => {
  it('a release that failed its scan cannot be enabled, and a rollback needs a second administrator', async () => {
    const one = await admin();
    const two = await admin();
    const card = key();
    const bad = await one.api.call('post', `${B}/releases`, { card_key: card, version: '1.0.0', fingerprint: 'sha256:deadbeef01', scan_status: 'scan_fail', scan_result: 'known issue', reason: 'record the scan' });
    expect(bad.status).toBe(201);
    expect((await one.api.call('put', `${B}/releases/${bad.body.id}/enabled`, { enabled: true, reason: 'try to enable' })).status).toBeGreaterThanOrEqual(400);
    const good = await one.api.call('post', `${B}/releases`, { card_key: card, version: '1.1.0', fingerprint: 'sha256:deadbeef02', scan_status: 'scan_pass', scan_result: 'clean', scanned_at: '2026-12-05T10:00:00Z', settings_snapshot: {}, reason: 'record the scan' });
    expect(good.status).toBe(201);
    const rb = await one.api.call('post', `${B}/requests`, { card_key: card, action: 'rollback', release_id: good.body.id });
    expect(rb.status).toBe(201);
    expect((await one.api.call('put', `${B}/requests/${rb.body.id}/decision`, { approve: true, reason: 'my own rollback' }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400);
    expect((await two.api.call('put', `${B}/requests/${rb.body.id}/decision`, { approve: true, reason: 'rollback is safe' }, { 'If-Match': '"1"' })).status).toBe(200);
  });
});

describe('marketplace approval settings', () => {
  it('needs a reason and the current version', async () => {
    const ad = await admin();
    const cur = await ad.api.call('get', `${B}/approvals`);
    expect(cur.status).toBe(200);
    const v = String(cur.body.version);
    const body = { request_ttl_days: 14, alerts: true, retention_days: 400 };
    expect((await ad.api.call('put', `${B}/approvals`, body, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await ad.api.call('put', `${B}/approvals`, { ...body, reason: 'tighten expiry' }, { 'If-Match': `"${Number(v) + 5}"` })).status).toBe(412);
    const ok = await ad.api.call('put', `${B}/approvals`, { ...body, reason: 'tighten expiry' }, { 'If-Match': `"${v}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.request_ttl_days).toBe(14);
  });
});
