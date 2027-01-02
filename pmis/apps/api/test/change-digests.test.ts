import { randomUUID } from 'node:crypto';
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
 * /pmo/settings-digest, its settings and unsubscribe). The suite shares the settings-screens
 * database (TEST_DATABASE_URL_SSA) with the other settings suites, whose saves write their own
 * audit rows into it, and audit_log is append-only (migration 0002), so seeded rows are never
 * deleted: each test isolates itself with unique setting keys, and the digest tests seed into
 * distinct past weeks that no other suite writes to.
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

/** Unique setting keys for one test, so audit rows other suites wrote to the shared database never match. */
const keys = () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
  return { ops: `ops.change_digest_${suffix}`, pmo: `pmo.change_digest_${suffix}` };
};

/** The Monday (YYYY-MM-DD, UTC) of the week `weeksBack` weeks before the current week. */
const pastWeek = (weeksBack: number): string => {
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(),
    now.getUTCDate() - ((now.getUTCDay() + 6) % 7) - 7 * weeksBack));
  return monday.toISOString().slice(0, 10);
};

const seedWeek = async (entityId: string, actorId: string, week: string) =>
  seed(entityId, actorId, `${week}T12:00:00Z`);

describe('recent changes (C2-6)', () => {
  it('defaults to the last 7 days without my changes; exclude_mine=false shows mine too', async () => {
    const k = keys();
    await seed(k.ops, admin.user.id);
    await seed(k.pmo, other.user.id);
    const res = await admin.api.call('get', '/settings/changes?days=7&limit=200');
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(7);
    expect(res.body.exclude_mine).toBe(true);
    const shown = res.body.items.map((r: { setting: string }) => r.setting);
    expect(shown).toContain(k.pmo);
    expect(shown).not.toContain(k.ops);
    const all = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&limit=200');
    const allShown = all.body.items.map((r: { setting: string }) => r.setting);
    expect(allShown).toContain(k.ops);
    expect(allShown).toContain(k.pmo);
  });

  it('filters by section and hides the whole list from a plain user', async () => {
    const k = keys();
    await seed(k.ops, admin.user.id);
    await seed(k.pmo, other.user.id);
    const res = await admin.api.call('get', '/settings/changes?days=7&exclude_mine=false&section=pmo&limit=200');
    const shown = res.body.items.map((r: { setting: string }) => r.setting);
    expect(shown).toContain(k.pmo);
    expect(shown).not.toContain(k.ops);
    expect((await plain.api.call('get', '/settings/changes')).status).toBe(403);
  });
});

describe('weekly PMO settings digest (C2-6)', () => {
  it('groups the week PMO changes by setting, and skips the non-PMO rows', async () => {
    const k = keys();
    const week = pastWeek(1);
    await seedWeek(k.pmo, other.user.id, week);
    await seedWeek(k.ops, admin.user.id, week);
    const res = await admin.api.call('get', `/pmo/settings-digest?week=${week}`);
    expect(res.status).toBe(200);
    expect(res.body.empty).toBe(false);
    expect(res.body.change_count).toBe(1);
    expect(res.body.groups.map((g: { setting: string }) => g.setting)).toEqual([k.pmo]);
    expect(res.body.groups[0].changes[0]).toMatchObject({ reason: 'Board decision' });
    expect(res.body.groups[0].changes[0].link).toContain(`#setting:${k.pmo}`);
  });

  it('sends to the board members (minus opt-outs) and audits the send; an empty week is skipped', async () => {
    const k = keys();
    const week = pastWeek(2);
    await seedWeek(k.pmo, other.user.id, week);
    await seedWeek(k.pmo, admin.user.id, week);
    await q(db, `DELETE FROM notifications WHERE kind = 'pmo_settings_digest' AND user_id = $1`, [other.user.id]);
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': etag });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.recipients).toEqual([other.user.id]);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary', week });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    // 2 changes: the two PMO rows seeded into that week above.
    expect(sent.body).toMatchObject({ sent: true, change_count: 2, channel: 'in_app' });
    expect(sent.body.recipients).toEqual([other.user.id]);
    const notes = await q<{ user_id: string; kind: string }>(db,
      `SELECT user_id, kind FROM notifications WHERE kind = 'pmo_settings_digest' AND user_id = $1`, [other.user.id]);
    expect(notes.map((n) => n.user_id)).toEqual([other.user.id]);
    const audit = await q<{ action: string }>(db, `SELECT action FROM audit_log WHERE action = 'pmo_settings_digest.send' ORDER BY id DESC LIMIT 1`);
    expect(audit).toHaveLength(1);
    const skipped = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary', week: pastWeek(3) });
    expect(skipped.body).toMatchObject({ sent: false, skipped: 'empty_week' });
  });

  it('a board member unsubscribes, and is then left out of the send', async () => {
    const k = keys();
    const week = pastWeek(4);
    await seedWeek(k.pmo, other.user.id, week);
    const cur = await admin.api.call('get', '/pmo/settings-digest/settings');
    const saved = await admin.api.call('put', '/pmo/settings-digest/settings',
      { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [other.user.id], unsubscribed: [], reason: 'Board asked for it' },
      { 'If-Match': String(cur.headers.etag) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const out = await other.api.call('post', '/pmo/settings-digest/unsubscriptions', {});
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.unsubscribed).toContain(other.user.id);
    const sent = await admin.api.call('post', '/pmo/settings-digest/deliveries', { reason: 'Weekly board summary', week });
    expect(sent.body.recipients).toEqual([]);
  });

  it('a plain user cannot read the digest or change its settings', async () => {
    expect((await plain.api.call('get', '/pmo/settings-digest')).status).toBe(403);
    expect((await plain.api.call('put', '/pmo/settings-digest/settings', { enabled: true, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [], reason: 'x' })).status).toBe(403);
  });
});
