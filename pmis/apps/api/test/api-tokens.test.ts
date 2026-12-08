import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiPath, tokenMayCall } from '../src/auth/token-routes';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Personal API tokens (migration 0890, contract 0.15.731): off by default; a signed-in person makes a read-only token on chosen scopes with an end date. The
 * secret is shown once and only its hash is stored. A token runs as its owner, so it never sees more than the owner. The suite turns the switch off at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let owner: Actor;
let other: Actor;
const REASON = 'A report script reads the sites list';
const CFG_OFF = '{"enabled": false, "max_days": 90, "max_per_user": 5}';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  owner = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '${CFG_OFF}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.api_tokens'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readCfg = (who: Actor) => who.api.call('get', '/settings/api-tokens');
const putCfg = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/api-tokens', body, tag === undefined ? {} : { 'If-Match': tag });
const enable = async (max = 90, per = 5) => {
  const r = await putCfg(admin, { enabled: true, max_days: max, max_per_user: per, reason: REASON }, etag(await readCfg(admin)));
  expect([200, 409]).toContain(r.status); // 409: already in force
};
const disable = async () => {
  const r = await putCfg(admin, { enabled: false, max_days: 90, max_per_user: 5, reason: REASON }, etag(await readCfg(admin)));
  expect([200, 409]).toContain(r.status);
};
const make = (who: Actor, over: Record<string, unknown> = {}) => who.api.call('post', '/me/api-tokens', { name: 'Report script', scopes: ['sites:read'], days: 7, reason: REASON, ...over });
const withToken = (secret: string) => (path: string, method: 'get' | 'post' = 'get') => new Api(app).call(method, path, undefined, { Authorization: `Bearer ${secret}` });
const audits = (action: string) => q<{ reason: string; after: any }>(db, `SELECT reason, after FROM audit_log WHERE action = $1 ORDER BY id`, [action]);

describe('the route list', () => {
  it('lets a token read the routes of its scopes and nothing else', () => {
    expect(apiPath('/api/v1/sites/123?x=1')).toBe('/sites/123');
    expect(tokenMayCall(['sites:read'], 'GET', '/sites')).toBe(true);
    expect(tokenMayCall(['sites:read'], 'GET', '/sites/abc')).toBe(true);
    expect(tokenMayCall(['sites:read'], 'GET', '/registers/x')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'POST', '/sites')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'GET', '/sites/export')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'GET', '/sites/1/files/2/download')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'GET', '/users')).toBe(false);
    expect(tokenMayCall(['sites:read'], 'GET', '/me/api-tokens')).toBe(false);
    expect(tokenMayCall(['registers:read'], 'GET', '/registers/x')).toBe(true);
    expect(tokenMayCall([], 'GET', '/sites')).toBe(false);
  });
});

describe('the setting', () => {
  it('is off by default; only a System Admin reads or changes it', async () => {
    const s = (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'security.api_tokens'`))[0]?.value;
    expect(s).toEqual(JSON.parse(CFG_OFF));
    expect((await readCfg(owner)).status).toBe(403);
    const r = await readCfg(admin);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, max_days: 90, max_per_user: 5, can_edit: true });
    expect(r.body.scopes).toContain('sites:read');
    expect((await putCfg(owner, { enabled: true, max_days: 90, max_per_user: 5, reason: REASON }, etag(r))).status).toBe(403);
    expect((await make(owner)).status).toBe(409); // switched off
  });

  it('needs a reason, a version and valid limits, and records before and after', async () => {
    const r = await readCfg(admin);
    expect((await putCfg(admin, { enabled: true, max_days: 90, max_per_user: 5, reason: 'x' }, etag(r))).status).toBe(422);
    expect((await putCfg(admin, { enabled: true, max_days: 0, max_per_user: 5, reason: REASON }, etag(r))).status).toBe(422);
    expect((await putCfg(admin, { enabled: true, max_days: 90, max_per_user: 5, reason: REASON })).status).toBe(428);
    await enable();
    expect((await audits('api_tokens_update')).length).toBeGreaterThan(0);
  });
});

describe('making and using a token', () => {
  it('shows the secret once, stores only its hash, and reads as its owner on its scopes', async () => {
    await enable();
    const r = await make(owner);
    expect(r.status).toBe(201);
    const secret = r.body.secret as string;
    expect(secret).toMatch(/^pmt_[A-Za-z0-9_-]{43}$/);
    expect(r.body.token).toMatchObject({ name: 'Report script', scopes: ['sites:read'], state: 'active', prefix: secret.slice(0, 8) });
    const rows = await q<{ token_hash: string; prefix: string }>(db, `SELECT token_hash, prefix FROM api_tokens WHERE id = $1`, [r.body.token.id]);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(secret);
    expect((await audits('api_token_created')).length).toBeGreaterThan(0);

    const list = await owner.api.call('get', '/me/api-tokens');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body.items.some((x: { id: string }) => x.id === r.body.token.id)).toBe(true);
    expect((await other.api.call('get', '/me/api-tokens')).body.items.some((x: { id: string }) => x.id === r.body.token.id)).toBe(false);
    expect((await owner.api.call('get', '/me/api-tokens?all=1')).status).toBe(403);
    expect((await admin.api.call('get', '/me/api-tokens?all=1')).body.items.some((x: { id: string }) => x.id === r.body.token.id)).toBe(true);

    const call = withToken(secret);
    expect((await call('/sites')).status).toBe(200);
    expect((await call('/registers')).status).toBe(403); // not in the scopes
    expect((await call('/users')).status).toBe(403);
    expect((await call('/me/api-tokens')).status).toBe(403); // a token cannot make tokens
    expect((await call('/sites', 'post')).status).toBe(403); // read only
    expect((await withToken('pmt_' + 'A'.repeat(43))('/sites')).status).toBe(401);
    const used = await q<{ last_used_at: Date | null }>(db, `SELECT last_used_at FROM api_tokens WHERE id = $1`, [r.body.token.id]);
    expect(used[0]!.last_used_at).not.toBeNull();
  });

  it('needs a reason, a step-up, valid scopes and an end date within max_days, and counts the tokens of one person', async () => {
    await enable(30, 2);
    expect((await make(owner, { reason: 'x' })).status).toBe(422);
    expect((await make(owner, { scopes: ['users:read'] })).status).toBe(422);
    expect((await make(owner, { scopes: ['sites:write'] })).status).toBe(422);
    expect((await make(owner, { days: 90 })).status).toBeGreaterThanOrEqual(400);
    const noStep = await plainAdmin(app, db, false);
    const ns = await make(noStep);
    expect(ns.status).toBe(401);
    expect(ns.body.code).toBe('step_up_required');
    const mine = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await make(mine)).status).toBe(201);
    expect((await make(mine)).status).toBe(201);
    expect((await make(mine)).status).toBe(409); // max_per_user
    await enable(90, 5);
  });
});

describe('ending a token', () => {
  it('lets the owner or a System Admin revoke at once; nobody else; the token stops working', async () => {
    await enable();
    const r = await make(owner);
    const secret = r.body.secret as string;
    const id = r.body.token.id as string;
    expect((await withToken(secret)('/sites')).status).toBe(200);
    expect((await other.api.call('post', `/me/api-tokens/${id}/revoke`, { reason: REASON })).status).toBe(404);
    expect((await owner.api.call('post', `/me/api-tokens/${id}/revoke`, { reason: 'x' })).status).toBe(422);
    const ok = await owner.api.call('post', `/me/api-tokens/${id}/revoke`, { reason: 'The script is retired' });
    expect(ok.status).toBe(200);
    expect(ok.body.state).toBe('revoked');
    expect((await owner.api.call('post', `/me/api-tokens/${id}/revoke`, { reason: 'The script is retired' })).status).toBe(409);
    expect((await withToken(secret)('/sites')).status).toBe(401);
    expect((await audits('api_token_revoked')).length).toBeGreaterThan(0);

    const r2 = await make(owner);
    expect((await admin.api.call('post', `/me/api-tokens/${r2.body.token.id}/revoke`, { reason: 'The owner left' })).status).toBe(200);
    expect((await withToken(r2.body.secret)('/sites')).status).toBe(401);
  });

  it('stops working at the end date, when the switch is turned off, and when the owner is suspended', async () => {
    await enable();
    const r = await make(owner);
    const secret = r.body.secret as string;
    const id = r.body.token.id as string;
    expect((await withToken(secret)('/sites')).status).toBe(200);
    await db.query(`ALTER TABLE api_tokens DISABLE TRIGGER b_api_tokens_guarded`);
    await db.query(`UPDATE api_tokens SET expires_at = now() - interval '1 minute', created_at = now() - interval '2 days' WHERE id = $1`, [id]);
    await db.query(`ALTER TABLE api_tokens ENABLE TRIGGER b_api_tokens_guarded`);
    expect((await withToken(secret)('/sites')).status).toBe(401);

    const r3 = await make(owner);
    await disable();
    expect((await withToken(r3.body.secret)('/sites')).status).toBe(401);
    await enable();
    expect((await withToken(r3.body.secret)('/sites')).status).toBe(200);
    await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [owner.user.id]);
    expect((await withToken(r3.body.secret)('/sites')).status).toBe(401);
    await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [owner.user.id]);
  });

  it('keeps the table closed to direct writes', async () => {
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`UPDATE api_tokens SET expires_at = now() + interval '400 days'`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
