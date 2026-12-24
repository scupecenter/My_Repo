import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * C2-6 (migration 10361): change digests — GET /settings/changes (server-side filtered recent
 * changes) and the weekly PMO settings digest for the portfolio board (GET/POST
 * /pmo/settings-digest, its settings and unsubscribe). The suite runs in its own database
 * (TEST_DATABASE_URL_CDIG): it counts the settings audit rows of its week exactly, and audit_log
 * is append-only (DELETE is blocked), so the seeded rows are written once in beforeAll and no
 * other suite's settings saves may share the database. The tests below run in file order: the
 * read-only counts come before the settings saves, which themselves add pmo.* audit rows.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor; // a System Admin
let other: Actor; // another user (a delegate of admin.settings view, for the digest board)
let plain: Actor; // a user with the Sites module only

const seed = async (entityId: string, actorId: string) => {
  await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
    VALUES ('settings_update', 'setting', $1, $2, '{"enabled": false}'::jsonb, '{"enabled": true}'::jsonb, 'Board decision')`,
    [entityId, actorId]);
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CDIG as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_CDIG });
  await db.connect();
  admin = await plainAdmin(app, db);
  other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await seed('ops.limits', admin.user.id);
  await seed('pmo.settings_digest', other.user.id);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('recent changes (C2-6)', () => {
  it('defaults to the last 7 days without my changes; exclude_mine=false shows mine too', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(7);
    expect(res.body.exclude_mine).toBe(true);
    // The seeded rows carry the unique reason; template seed rows, if any, are not this suite's.
    const seeded = (items: { setting: string; reason: string }[]) =>
      items.filter((r) => r.reason === 'Board decision').map((r) => r.setting);
    expect(seeded(res.body.items)).toEqual(['pmo.settings_digest']);
    const all = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false');
    expect(seeded(all.body.items).sort()).toEqual(['ops.limits', 'pmo.settings_digest']);
  });

  it('filters by section and hides the whole list from a plain user', async () => {
    const res = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&section=pmo');
    expect(res.body.items.filter((r: { reason: string }) => r.reason === 'Board decision')
      .map((r: { setting: string }) => r.setting)).toEqual(['pmo.settings_digest']);
    expect(res.body.items.every((r: { setting: string }) => r.setting.startsWith('pmo'))).toBe(true);
    expect((await plain.api.call('get', '/settings/changes')).status).toBe(403);
  });
});

describe('weekly PMO settings digest (C2-6)', () => {
  it('groups the week PMO changes by setting, and skips the non-PMO rows', async () => {
    const res = await admin.api.call('get', '/pmo/settings-digest');
    expect(res.status).toBe(200);
    expect(res.body.empty).toBe(false);
    expect(res.body.change_count).toBe(
      res.body.groups.reduce((n: number, g: { count: number }) => n + g.count, 0));
    expect(res.body.groups.every((g: { setting: string }) => g.setting.startsWith('pmo.'))).toBe(true);
    const seeded = res.body.groups.flatMap((g: { changes: { reason: string; link: string }[] }) => g.changes)
      .filter((c: { reason: string }) => c.reason === 'Board decision');
    expect(seeded).toHaveLength(1);
    expect(seeded[0].link).toContain('#setting:pmo.settings_digest');
  });

  it('sends to the board members (minus opt-outs) and audits the send; an empty week is skipped', async () => {
    const before = await admin.api.call('get', '/pmo/settings-digest');
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': etag });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.recipients).toEqual([other.user.id]);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    // The settings save above is itself a PMO settings change, so the send counts one more
    // change than the digest read before it.
    expect(sent.body).toMatchObject({ sent: true, change_count: before.body.change_count + 1, channel: 'in_app' });
    expect(sent.body.recipients).toEqual([other.user.id]);
    const notes = await q<{ user_id: string; kind: string }>(db, `SELECT user_id, kind FROM notifications WHERE kind = 'pmo_settings_digest'`);
    expect(notes.map((n) => n.user_id)).toEqual([other.user.id]);
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'pmo_settings_digest.send' ORDER BY id DESC LIMIT 1`);
    expect(audit).toHaveLength(1);
    // An empty week is skipped, never sent: a week before any seeded row (audit_log is
    // append-only, so the current week's rows cannot be deleted to make it empty).
    const skipped = await admin.api.call('post', '/pmo/settings-digest/deliveries', { week: '2019-01-07', reason: 'Weekly board summary' });
    expect(skipped.body).toMatchObject({ sent: false, skipped: 'empty_week' });
  });

  it('a board member unsubscribes, and is then left out of the send', async () => {
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': String(cur.headers.etag) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const out = await other.api.call('post', '/pmo/settings-digest/unsubscriptions', {});
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.unsubscribed).toContain(other.user.id);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary' });
    expect(sent.body.recipients).toEqual([]);
  });

  it('a plain user cannot read the digest or change its settings', async () => {
    expect((await plain.api.call('get', '/pmo/settings-digest')).status).toBe(403);
    expect((await plain.api.call('put', '/pmo/settings-digest/settings', { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [], reason: 'x' })).status).toBe(403);
  });
});
