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

const seed = async (entityId: string, actorId: string) => {
  await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
    VALUES ('settings_update', 'setting', $1, $2, '{"enabled": false}'::jsonb, '{"enabled": true}'::jsonb, 'Board decision')`,
    [entityId, actorId]);
};

describe('recent changes (C2-6)', () => {
  beforeEach(async () => {
    await q(db, `DELETE FROM audit_log WHERE entity_type = 'setting' AND entity_id IN ('ops.limits', 'pmo.settings_digest')`);
    await seed('ops.limits', admin.user.id);
    await seed('pmo.settings_digest', other.user.id);
  });

  it('defaults to the last 7 days without my changes; exclude_mine=false shows mine too', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(7);
    expect(res.body.exclude_mine).toBe(true);
    expect(res.body.items.map((r: { setting: string }) => r.setting)).toEqual(['pmo.settings_digest']);
    const all = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false');
    expect(all.body.items.map((r: { setting: string }) => r.setting).sort()).toEqual(['ops.limits', 'pmo.settings_digest']);
  });

  it('filters by section and hides the whole list from a plain user', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&section=pmo');
    expect(res.body.items.map((r: { setting: string }) => r.setting)).toEqual(['pmo.settings_digest']);
    expect((await plain.api.call('get', '/settings/changes')).status).toBe(403);
  });
});

describe('weekly PMO settings digest (C2-6)', () => {
  beforeEach(async () => {
    await q(db, `DELETE FROM audit_log WHERE entity_type = 'setting' AND entity_id IN ('ops.limits', 'pmo.settings_digest')`);
    await q(db, `DELETE FROM notifications WHERE kind = 'pmo_settings_digest'`);
    await seed('pmo.settings_digest', other.user.id);
    await seed('ops.limits', admin.user.id);
  });

  it('groups the week PMO changes by setting, and skips the non-PMO rows', async () => {
    const res = await admin.api.call('get', '/pmo/settings-digest');
    expect(res.status).toBe(200);
    expect(res.body.empty).toBe(false);
    expect(res.body.change_count).toBe(1);
    expect(res.body.groups.map((g: { setting: string }) => g.setting)).toEqual(['pmo.settings_digest']);
    expect(res.body.groups[0].changes[0]).toMatchObject({ reason: 'Board decision' });
    expect(res.body.groups[0].changes[0].link).toContain('#setting:pmo.settings_digest');
  });

  it('sends to the board members (minus opt-outs) and audits the send; an empty week is skipped', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { headers: { 'If-Match': etag } });
    expect(saved.status).toBe(200);
    expect(saved.body.recipients).toEqual([other.user.id]);
    const sent = await admin.api.call('post', '/pmo/settings-digest/send', { reason: 'Weekly board summary' });
    expect(sent.status).toBe(200);
    // 2 changes: the seeded PMO row and the settings save above (itself a PMO settings change).
    expect(sent.body).toMatchObject({ sent: true, change_count: 2, channel: 'in_app' });
    expect(sent.body.recipients).toEqual([other.user.id]);
    const notes = await q<{ user_id: string; kind: string }>(db, `SELECT user_id, kind FROM notifications WHERE kind = 'pmo_settings_digest'`);
    expect(notes.map((n) => n.user_id)).toEqual([other.user.id]);
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'pmo_settings_digest.send' ORDER BY id DESC LIMIT 1`);
    expect(audit).toHaveLength(1);
    await q(db, `DELETE FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'pmo.settings_digest'`);
    const skipped = await admin.api.call('post', '/pmo/settings-digest/send', { reason: 'Weekly board summary' });
    expect(skipped.body).toMatchObject({ sent: false, skipped: 'empty_week' });
  });

  it('a board member unsubscribes, and is then left out of the send', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { headers: { 'If-Match': String(cur.headers.etag) } });
    expect(saved.status).toBe(200);
    const out = await other.api.call('post', '/pmo/settings-digest/unsubscribe', {});
    expect(out.status).toBe(200);
    expect(out.body.unsubscribed).toContain(other.user.id);
    const sent = await admin.api.call('post', '/pmo/settings-digest/send', { reason: 'Weekly board summary' });
    expect(sent.body.recipients).toEqual([]);
  });

  it('a plain user cannot read the digest or change its settings', async () => {
    expect((await plain.api.call('get', '/pmo/settings-digest')).status).toBe(403);
    expect((await plain.api.call('put', '/pmo/settings-digest/settings', { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [], reason: 'x' })).status).toBe(403);
  });
});
