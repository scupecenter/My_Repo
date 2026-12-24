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

// The audit log is append-only, so this suite never deletes from it: every run
// seeds its own unique setting keys and asserts on those rows only, whatever
// other suites sharing the database have already written.
const RUN = Math.random().toString(36).slice(2, 10);
const OPS_KEY = 'ops.limits';
const PMO_KEY = 'pmo.settings_digest';
const REASON = `Board decision ${RUN}`;
const seed = async (entityId: string, actorId: string) => {
  await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
    VALUES ('settings_update', 'setting', $1, $2, '{"enabled": false}'::jsonb, '{"enabled": true}'::jsonb, $3)`,
    [entityId, actorId, REASON]);
};

describe('recent changes (C2-6)', () => {
  beforeEach(async () => {
    await seed(OPS_KEY, admin.user.id);
    await seed(PMO_KEY, other.user.id);
  });

  it('defaults to the last 7 days without my changes; exclude_mine=false shows mine too', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(7);
    expect(res.body.exclude_mine).toBe(true);
    const mine = res.body.items.filter((r: { reason: string }) => r.reason === REASON).map((r: { setting: string }) => r.setting);
    expect(mine).toEqual([PMO_KEY]);
    const all = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&limit=200');
    const both = all.body.items.filter((r: { reason: string }) => r.reason === REASON).map((r: { setting: string }) => r.setting);
    expect([...new Set(both)].sort()).toEqual([OPS_KEY, PMO_KEY].sort());
  });

  it('filters by section and hides the whole list from a plain user', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&section=ops&limit=200');
    expect(res.body.items.filter((r: { reason: string }) => r.reason === REASON).map((r: { setting: string }) => r.setting)).toEqual([OPS_KEY]);
    expect((await plain.api.call('get', '/settings/changes')).status).toBe(403);
  });
});

describe('weekly PMO settings digest (C2-6)', () => {
  beforeEach(async () => {
    await q(db, `DELETE FROM notifications WHERE kind = 'pmo_settings_digest'`);
    await seed(PMO_KEY, other.user.id);
    await seed(OPS_KEY, admin.user.id);
  });

  it('groups the week PMO changes by setting, and skips the non-PMO rows', async () => {
    const res = await admin.api.call('get', '/pmo/settings-digest');
    expect(res.status).toBe(200);
    expect(res.body.empty).toBe(false);
    const group = res.body.groups.find((g: { setting: string }) => g.setting === PMO_KEY);
    expect(group).toBeTruthy();
    expect(res.body.groups.map((g: { setting: string }) => g.setting)).not.toContain(OPS_KEY);
    expect(group.changes.map((c: { reason: string }) => c.reason)).toContain(REASON);
    expect(group.changes[0].link).toContain(`#setting:${PMO_KEY}`);
  });

  it('sends to the board members (minus opt-outs) and audits the send; an empty week is skipped', async () => {
    const before = await admin.api.call('get', '/pmo/settings-digest');
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    expect(cur.status).toBe(200);
    const etag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': etag });
    expect(saved.status).toBe(200);
    expect(saved.body.recipients).toEqual([other.user.id]);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary' });
    expect(sent.status).toBe(200);
    // The settings save above is itself a PMO settings change, joining the
    // seeded row and whatever this week already held.
    expect(sent.body).toMatchObject({ sent: true, change_count: before.body.change_count + 1, channel: 'in_app' });
    expect(sent.body.recipients).toEqual([other.user.id]);
    const notes = await q<{ user_id: string; kind: string }>(db, `SELECT user_id, kind FROM notifications WHERE kind = 'pmo_settings_digest'`);
    expect(notes.map((n) => n.user_id)).toEqual([other.user.id]);
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'pmo_settings_digest.send' ORDER BY id DESC LIMIT 1`);
    expect(audit).toHaveLength(1);
    const skipped = await admin.api.call('post', '/pmo/settings-digest/deliveries', { week: '2020-01-06', reason: 'Weekly board summary' });
    expect(skipped.body).toMatchObject({ sent: false, skipped: 'empty_week' });
  });

  it('a board member unsubscribes, and is then left out of the send', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': String(cur.headers.etag) });
    expect(saved.status).toBe(200);
    const out = await other.api.call('post', '/pmo/settings-digest/unsubscriptions', {});
    expect(out.status).toBe(200);
    expect(out.body.unsubscribed).toContain(other.user.id);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary' });
    expect(sent.body.recipients).toEqual([]);
  });

  it('a plain user cannot read the digest or change its settings', async () => {
    expect((await plain.api.call('get', '/pmo/settings-digest')).status).toBe(403);
    expect((await plain.api.call('put', '/pmo/settings-digest/settings', { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [], reason: 'x' })).status).toBe(403);
  });
});
