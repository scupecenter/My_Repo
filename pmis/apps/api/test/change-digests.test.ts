import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * C2-6 (migration 10361): change digests — GET /settings/changes (server-side filtered recent
 * changes) and the weekly PMO settings digest for the portfolio board (GET/POST
 * /pmo/settings-digest, its settings and unsubscribe). The suite runs in its own database
 * (TEST_DATABASE_URL_SSA): the rows are the audit rows the settings saves already write.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor; // a System Admin
let other: Actor; // another user (a delegate of admin.settings view, for the digest board)
let plain: Actor; // a user with the Sites module only

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SSA as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SSA });
  await db.connect();
  admin = await plainAdmin(app, db);
  other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const seed = async (entityId: string, actorId: string, at?: string) => {
  await q(db, `INSERT INTO audit_log (at, action, entity_type, entity_id, actor_id, before, after, reason)
    VALUES (COALESCE($3::timestamptz, now()), 'settings_update', 'setting', $1, $2, '{"enabled": false}'::jsonb, '{"enabled": true}'::jsonb, 'Board decision')`,
    [entityId, actorId, at ?? null]);
};

// audit_log is append-only (migration 001: UPDATE/DELETE/TRUNCATE raise), so this suite can
// never clean its seeded rows up, and the shared test database also carries other suites'
// setting rows. Each test therefore seeds keys unique to this run and asserts on those keys
// only; the digest tests seed into an isolated week of their own (the digest takes a `week`),
// which also gives a genuinely empty week without deleting anything.
const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000_000).toString(36)}`;
const runHash = [...runId].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 20_000, 7);
let seq = 0;
const fresh = (): { marker: string; n: number } => {
  seq += 1;
  return { marker: `c26_${runId}_${seq}`, n: seq };
};
// A Monday far in the future, offset by this run and spaced two weeks per test, so no other
// row (this run's or another suite's) falls in a digest test's week; +7 days is its empty week.
const digestWeek = (n: number): string =>
  new Date(Date.UTC(2100, 0, 4) + (runHash + n * 2) * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const plusDays = (day: string, days: number): string =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe('recent changes (C2-6)', () => {
  let mineKey = '';
  let otherKey = '';
  beforeEach(async () => {
    const { marker } = fresh();
    mineKey = `ops.${marker}`;
    otherKey = `pmo.${marker}`;
    await seed(mineKey, admin.user.id);
    await seed(otherKey, other.user.id);
  });

  it('defaults to the last 7 days without my changes; exclude_mine=false shows mine too', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7&limit=200');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(7);
    expect(res.body.exclude_mine).toBe(true);
    const settings = res.body.items.map((r: { setting: string }) => r.setting) as string[];
    expect(settings).toContain(otherKey);
    expect(settings).not.toContain(mineKey);
    const all = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&limit=200');
    expect(all.body.exclude_mine).toBe(false);
    const allSettings = all.body.items.map((r: { setting: string }) => r.setting) as string[];
    expect(allSettings).toContain(mineKey);
    expect(allSettings).toContain(otherKey);
  });

  it('filters by section and hides the whole list from a plain user', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&section=pmo&limit=200');
    const settings = res.body.items.map((r: { setting: string }) => r.setting) as string[];
    expect(settings).toContain(otherKey);
    expect(settings).not.toContain(mineKey);
    expect(settings.every((key) => key.startsWith('pmo.'))).toBe(true);
    const exact = await admin.api.call('get', `/settings/changes?days=7&exclude_mine=false&section=${otherKey}`);
    expect(exact.body.items.map((r: { setting: string }) => r.setting)).toEqual([otherKey]);
    expect((await plain.api.call('get', '/settings/changes')).status).toBe(403);
  });
});

describe('weekly PMO settings digest (C2-6)', () => {
  let pmoKey = '';
  let week = '';
  let emptyWeek = '';
  beforeEach(async () => {
    const { marker, n } = fresh();
    pmoKey = `pmo.${marker}`;
    week = digestWeek(n);
    emptyWeek = plusDays(week, 7);
    await q(db, `DELETE FROM notifications WHERE kind = 'pmo_settings_digest'`);
    await seed(pmoKey, other.user.id, `${week}T12:00:00Z`);
    await seed(`ops.${marker}`, admin.user.id, `${week}T12:00:00Z`);
  });

  it('groups the week PMO changes by setting, and skips the non-PMO rows', async () => {
    const res = await admin.api.call('get', `/pmo/settings-digest?week=${week}`);
    expect(res.status).toBe(200);
    expect(res.body.empty).toBe(false);
    expect(res.body.change_count).toBe(1);
    expect(res.body.groups.map((g: { setting: string }) => g.setting)).toEqual([pmoKey]);
    expect(res.body.groups[0].changes[0]).toMatchObject({ reason: 'Board decision' });
    expect(res.body.groups[0].changes[0].link).toContain(`#setting:${pmoKey}`);
  });

  it('sends to the board members (minus opt-outs) and audits the send; an empty week is skipped', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': etag });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.recipients).toEqual([other.user.id]);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { week, reason: 'Weekly board summary' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    // 1 change: the seeded PMO row in this test's isolated week (the settings save above is
    // audited in the current week, so it is not part of this week's digest).
    expect(sent.body).toMatchObject({ sent: true, change_count: 1, channel: 'in_app' });
    expect(sent.body.recipients).toEqual([other.user.id]);
    const notes = await q<{ user_id: string; kind: string }>(db, `SELECT user_id, kind FROM notifications WHERE kind = 'pmo_settings_digest'`);
    expect(notes.map((n) => n.user_id)).toEqual([other.user.id]);
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'pmo_settings_digest.send' ORDER BY id DESC LIMIT 1`);
    expect(audit).toHaveLength(1);
    const skipped = await admin.api.call('post', '/pmo/settings-digest/deliveries', { week: emptyWeek, reason: 'Weekly board summary' });
    expect(skipped.body).toMatchObject({ sent: false, skipped: 'empty_week' });
  });

  it('a board member unsubscribes, and is then left out of the send', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': String(cur.headers.etag) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const out = await other.api.call('post', '/pmo/settings-digest/unsubscriptions', {});
    expect(out.status).toBe(200);
    expect(out.body.unsubscribed).toContain(other.user.id);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { week, reason: 'Weekly board summary' });
    expect(sent.body.recipients).toEqual([]);
  });

  it('a plain user cannot read the digest or change its settings', async () => {
    expect((await plain.api.call('get', '/pmo/settings-digest')).status).toBe(403);
    expect((await plain.api.call('put', '/pmo/settings-digest/settings', { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [], reason: 'x' })).status).toBe(403);
  });
});
