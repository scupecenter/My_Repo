import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * BI feed (migration 1701, spec docs/spec/bi-feed.md), step 6: the feed on a real PostgreSQL. Switched off by default; a personal token with the
 * scope reports:bi_read (held alone, minted by a named owner only while the feed is on) reads paged JSON as the owner; the gate re-checks every call,
 * the page size is hard-capped at row_cap, region RLS is the owner's, every read writes one bi_feed_read audit row, and the 0890 limit of
 * 120 calls a minute per token answers 429. The suite leaves the feed and the token switch off.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let owner: Actor;
let other: Actor;
const REASON = 'BI feed test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  owner = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});

afterAll(async () => {
  await setFeed(false, 1000, []);
  const tag = String((await admin.api.call('get', '/settings/api-tokens')).headers.etag);
  await admin.api.call('put', '/settings/api-tokens', { enabled: false, max_days: 90, max_per_user: 5, reason: REASON }, { 'If-Match': tag });
  await db.end();
  await app.close();
});

/** The real door, as the System Admin (the settings page of step 5 is built by another package; the door is what it calls). */
async function setFeed(enabled: boolean, cap: number, owners: string[], version?: number) {
  await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.stepup', 'true', true)`, [admin.id]);
  const r = await db.query(`SELECT admin_set_bi_feed($1, $2, $3::uuid[], $4, $5) AS state`, [enabled, cap, owners, REASON, version ?? null]);
  return r.rows[0].state;
}

async function enableTokens() {
  const tag = String((await admin.api.call('get', '/settings/api-tokens')).headers.etag);
  const r = await admin.api.call('put', '/settings/api-tokens', { enabled: true, max_days: 90, max_per_user: 5, reason: REASON }, { 'If-Match': tag });
  expect([200, 409]).toContain(r.status); // 409: already in force
}

const mint = (who: Actor, scopes: string[]) => who.api.call('post', '/me/api-tokens', { name: 'BI tool', scopes, days: 7, reason: REASON });
const withToken = (secret: string) => (path: string) => new Api(app).call('get', path, undefined, { Authorization: `Bearer ${secret}` });
const biAudits = () => q<{ entity_id: string; after: { rows: number; page: number } }>(db, `SELECT entity_id, after FROM audit_log WHERE action = 'bi_feed_read' ORDER BY id`);

describe('off by default', () => {
  it('starts switched off and the gate refuses every angle until a System Admin switches it on', async () => {
    const r = await db.query(`SELECT value FROM settings WHERE key = 'integrations.bi_feed'`);
    expect(r.rows[0].value).toMatchObject({ enabled: false, row_cap: 1000, owner_ids: [] });
    await enableTokens();
    // the owner cannot mint a BI token while the feed is off (the token door passes the same gate)
    expect((await mint(owner, ['reports:bi_read'])).status).toBe(409);
    // the gate itself refuses
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [owner.id]);
    await expect(db.query(`SELECT bi_feed_gate()`)).rejects.toThrow(/switched off/);
    // and only the guarded door changes the setting: a straight write is refused by the guarded-key trigger
    await expect(db.query(`UPDATE settings SET value = '{"enabled":true,"row_cap":1000,"owner_ids":[]}'::jsonb WHERE key = 'integrations.bi_feed'`)).rejects.toThrow();
  });
});

describe('owner rules', () => {
  it('validates the door: reason, row cap 100..5000, an owner when switching on, no System Admin or stranger as owner, If-Match', async () => {
    await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.stepup', 'true', true)`, [admin.id]);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 1000, $1::uuid[], '', NULL)`, [[]])).rejects.toThrow(/reason/i);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 99, $1::uuid[], $2, NULL)`, [[owner.id], REASON])).rejects.toThrow(/row_cap/);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 1000, $1::uuid[], $2, NULL)`, [[]],)).rejects.toThrow(/owner/);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 1000, $1::uuid[], $2, NULL)`, [[admin.id], REASON])).rejects.toThrow(/not a System Admin|not_allowed/i);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 1000, $1::uuid[], $2, NULL)`, [['00000000-0000-4000-8000-000000000099'], REASON])).rejects.toThrow(/not_allowed/i);
    const state = await setFeed(true, 100, [owner.id]);
    expect(state.enabled).toBe(true);
    await expect(db.query(`SELECT admin_set_bi_feed(true, 200, $1::uuid[], $2, $3)`, [[owner.id], REASON, 999])).rejects.toThrow(/precondition_failed/);
    const upd = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'bi_feed_update' ORDER BY id`);
    expect(upd.length).toBeGreaterThan(0);
  });
});

describe('the token scope and the gate', () => {
  let secret: string;
  it('mints the BI scope alone and only for a named owner, and reads as the owner', async () => {
    await setFeed(true, 100, [owner.id]);
    await enableTokens();
    expect((await mint(owner, ['reports:bi_read', 'sites:read'])).status).toBe(422); // the BI scope is held alone
    expect((await mint(other, ['reports:bi_read'])).status).toBe(403); // not a named owner
    const ok = await mint(owner, ['reports:bi_read']);
    expect(ok.status).toBe(201);
    secret = ok.body.secret as string;
    const list = await withToken(secret)('/bi/datasets');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ datasets: [], row_cap: 100 });
    // the BI token reaches nothing else, and another scope does not reach the feed
    expect((await withToken(secret)('/sites')).status).toBe(403);
    const plain = await mint(owner, ['sites:read']);
    expect(plain.status).toBe(201);
    expect((await withToken(plain.body.secret as string)('/bi/datasets')).status).toBe(403);
    // GET only
    expect((await new Api(app).call('post', '/bi/datasets', undefined, { Authorization: `Bearer ${secret}` })).status).toBe(403);
    // an unknown dataset is a 404
    expect((await withToken(secret)('/bi/datasets/nope')) .status).toBe(404);
  });

  it('stops at once when the owner is removed or the feed is switched off', async () => {
    await setFeed(true, 100, [owner.id]);
    expect((await withToken(secret)('/bi/datasets')).status).toBe(200);
    await setFeed(true, 100, []);
    expect((await withToken(secret)('/bi/datasets')).status).toBe(403);
    await setFeed(false, 1000, []);
    expect((await withToken(secret)('/bi/datasets')).status).toBe(409);
    await setFeed(true, 100, [owner.id]);
    expect((await withToken(secret)('/bi/datasets')).status).toBe(200);
  });
});

describe('a row cap and an audit row for every read', () => {
  it('reports the cap in force and writes one bi_feed_read row per read, none for a miss', async () => {
    await setFeed(true, 100, [owner.id]);
    const ok = await mint(owner, ['reports:bi_read']);
    const call = withToken(ok.body.secret as string);
    const before = (await biAudits()).length;
    const list = await call('/bi/datasets');
    expect(list.body.row_cap).toBe(100);
    expect((await call('/bi/datasets/nope')).status).toBe(404);
    const rows = await biAudits();
    expect(rows.length).toBe(before + 1); // the list read only; the 404 wrote nothing
    expect(rows[rows.length - 1]).toMatchObject({ entity_id: 'datasets', after: { rows: 0, page: 1 } });
  });
});

describe('region RLS is the owner’s', () => {
  it('as the app role with the owner’s one region, the database returns only that region', async () => {
    const a5 = await db.query(
      `INSERT INTO status_updates (scope, region_id, week_start, health, summary, author_id) VALUES ('region', 5, '2026-11-29', 'on_track', 'bi rls five', $1) RETURNING id`,
      [owner.id]);
    const a7 = await db.query(
      `INSERT INTO status_updates (scope, region_id, week_start, health, summary, author_id) VALUES ('region', 7, '2026-11-29', 'on_track', 'bi rls seven', $1) RETURNING id`,
      [owner.id]);
    await db.query('SET ROLE pmis_app');
    try {
      await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '5', true)`, [owner.id]);
      const seen = await db.query(`SELECT id::text AS id FROM status_updates WHERE id = ANY ($1::uuid[])`, [[a5.rows[0].id, a7.rows[0].id]]);
      expect(seen.rows.map((x) => x.id)).toEqual([a5.rows[0].id]);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});

describe('the 0890 rate limit', () => {
  it('answers 429 past 120 calls a minute on the same token', async () => {
    await setFeed(true, 100, [owner.id]);
    const ok = await mint(owner, ['reports:bi_read']);
    const call = withToken(ok.body.secret as string);
    const statuses: number[] = [];
    for (let i = 0; i < 130; i += 1) statuses.push((await call('/bi/datasets')).status);
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(120);
    expect(statuses).toContain(429);
  }, 120000);
});
