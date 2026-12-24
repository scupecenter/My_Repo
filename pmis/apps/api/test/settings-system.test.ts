import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * Migration 10182, contract 0.15.10182: the settings-of-settings system setting (GET/PUT /settings/system) and the
 * sensitive-change notification (must-have م-13, P2-4): an audit trigger on audit_log notifies the System Admins
 * (in-app, and by mail when the channel is email) when a sensitive setting changes. The setting is off by default.
 * The endpoint needs admin.settings (view to read, edit to write); the trigger is tested through the sanctioned
 * audit writer (log_audit_write), as the S2-5 defaults test does.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etagOf = async (): Promise<string> => {
  const r = await admin.api.call('get', '/settings/system');
  expect(r.status).toBe(200);
  return r.headers.etag as string;
};

/** A synthetic audit row for one key, written through the sanctioned writer (log_audit_write seals the chain). */
async function writeAuditRow(key: string, before: unknown, after: unknown) {
  await db.query("SELECT set_config('app.user_id', $1, false)", [admin.user.id]);
  try {
    await db.query(
      "SELECT log_audit_write('settings_system_test', 'setting', $1, $2::jsonb, $3::jsonb, 'sensitive-change trigger test')",
      [key, JSON.stringify(before), JSON.stringify(after)],
    );
  } finally {
    await db.query("SELECT set_config('app.user_id', '', false)");
  }
}

// One notice per System Admin (the shared test database holds hundreds), so count only this admin's rows.
const notificationsForTest = async () =>
  (await db.query("SELECT id FROM notifications WHERE kind = 'sensitive_setting_changed' AND body LIKE '%settings_system_test%' AND user_id = $1", [admin.user.id])).rows.length;

const mailsForTest = async () =>
  (await db.query("SELECT id FROM mail_outbox WHERE kind = 'notification.sensitive_setting_changed' AND body_text LIKE '%settings_system_test%' AND to_user_id = $1", [admin.user.id])).rows.length;

describe('Settings > system setting (GET/PUT /settings/system, 10182)', () => {
  it('a plain user is refused; an admin reads the seed (off, in-app, all five categories, version 0)', async () => {
    expect((await plain.api.call('get', '/settings/system')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/system');
    expect(res.status).toBe(200);
    expect(res.body.notify).toMatchObject({
      enabled: false,
      channel: 'in_app',
      sensitive: ['security', 'identity', 'mail-policy', 'retention', 'pmo'],
    });
    expect(typeof res.body.version).toBe('number');
  });

  it('refuses a bad channel, a bad sensitive value and unknown keys, and needs If-Match', async () => {
    const etag = await etagOf();
    const badChannel = await admin.api.call('put', '/settings/system',
      { reason: 'test', notify: { channel: 'sms' } }, { 'If-Match': etag });
    expect(badChannel.status).toBe(422);
    const badSensitive = await admin.api.call('put', '/settings/system',
      { reason: 'test', notify: { sensitive: ['everything'] } }, { 'If-Match': etag });
    expect(badSensitive.status).toBe(422);
    const badKey = await admin.api.call('put', '/settings/system',
      { reason: 'test', notify: { enabled: true }, other: true }, { 'If-Match': etag });
    expect(badKey.status).toBe(422);
    const noMatch = await admin.api.call('put', '/settings/system', { reason: 'test', notify: { enabled: true } });
    expect(noMatch.status).toBe(428);
  });

  it('saves the setting, bumps the version, refuses a stale version, and audits the change', async () => {
    const etag = await etagOf();
    const r = await admin.api.call('put', '/settings/system',
      { reason: 'turn the sensitive-change notice on', notify: { enabled: true } }, { 'If-Match': etag });
    expect(r.status).toBe(200);
    expect(r.body.notify.enabled).toBe(true);
    expect(r.body.version).toBeGreaterThan(0);
    const stale = await admin.api.call('put', '/settings/system',
      { reason: 'stale', notify: { enabled: false } }, { 'If-Match': etag });
    expect(stale.status).toBe(412);
    const rows = (await db.query(
      "SELECT before, after FROM audit_log WHERE action = 'settings_system_update' AND entity_type = 'setting' AND entity_id = 'settings.system' ORDER BY id DESC LIMIT 1",
    )).rows;
    expect(rows.length).toBe(1);
    expect(rows[0].before.enabled).toBe(false);
    expect(rows[0].after.enabled).toBe(true);
  });

  it('the catalogue governs the kind (security category, System Admins only)', async () => {
    const rows = (await db.query("SELECT notif_catalogue() AS j")).rows;
    const items = rows[0].j as { code: string; category: string; kind: string; system_admins_only: boolean }[];
    const mine = items.find((t) => t.code === 'sensitive_setting_changed');
    expect(mine).toBeDefined();
    expect(mine!.category).toBe('security');
    expect(mine!.kind).toBe('sensitive_setting_changed');
    expect(mine!.system_admins_only).toBe(true);
    expect((mine as { mandatory?: boolean }).mandatory).toBe(true);
  });

  it('a sensitive change notifies; a non-sensitive change does not; off notifies nothing', async () => {
    // Notifications are on from the previous test (enabled true, channel in_app).
    const before = await notificationsForTest();
    await writeAuditRow('security.locks', { a: 1 }, { a: 2 });
    expect(await notificationsForTest()).toBe(before + 1);
    const row = (await db.query(
      "SELECT user_id, title, body, link FROM notifications WHERE kind = 'sensitive_setting_changed' AND body LIKE '%settings_system_test%' ORDER BY created_at DESC LIMIT 1",
    )).rows[0];
    expect(row.title).toBe('Sensitive setting changed: security.locks');
    expect(row.body).toContain('security.locks');
    expect(row.link).toBe('/admin/settings/data/changes');
    expect(await mailsForTest()).toBe(0);

    const beforePlain = await notificationsForTest();
    await writeAuditRow('dashboard.settings', { a: 1 }, { a: 2 });
    expect(await notificationsForTest()).toBe(beforePlain);

    const etag = await etagOf();
    const off = await admin.api.call('put', '/settings/system',
      { reason: 'turn the notice off again', notify: { enabled: false } }, { 'If-Match': etag });
    expect(off.status).toBe(200);
    const beforeOff = await notificationsForTest();
    await writeAuditRow('security.locks', { a: 2 }, { a: 3 });
    expect(await notificationsForTest()).toBe(beforeOff);
  });

  it('the retention and PMO categories notify when the setting is on', async () => {
    const etag = await etagOf();
    const on = await admin.api.call('put', '/settings/system',
      { reason: 'notice on for the category check', notify: { enabled: true } }, { 'If-Match': etag });
    expect(on.status).toBe(200);
    const before = await notificationsForTest();
    await writeAuditRow('logs.retention', { system_log_days: 90 }, { system_log_days: 180 });
    await writeAuditRow('pmo.evm_thresholds', { spi: 0.9 }, { spi: 0.95 });
    expect(await notificationsForTest()).toBe(before + 2);
  });

  it('channel email also queues a mail to the System Admins, exactly once', async () => {
    const etag = await etagOf();
    const mail = await admin.api.call('put', '/settings/system',
      { reason: 'mail channel', notify: { enabled: true, channel: 'email' } }, { 'If-Match': etag });
    expect(mail.status).toBe(200);
    const beforeMail = await mailsForTest();
    const beforeNotes = await notificationsForTest();
    await writeAuditRow('mail.policy', { a: 1 }, { a: 2 });
    expect(await notificationsForTest()).toBe(beforeNotes + 1);
    expect(await mailsForTest()).toBe(beforeMail + 1);
    const m = (await db.query(
      "SELECT to_address, subject, dedup_key FROM mail_outbox WHERE kind = 'notification.sensitive_setting_changed' AND body_text LIKE '%settings_system_test%' ORDER BY created_at DESC LIMIT 1",
    )).rows[0];
    expect(m.subject).toContain('Sensitive setting changed: mail.policy');
    expect(m.dedup_key).toContain('sensitive-setting:');
    // Back to in-app and off, so later tests see a quiet setting.
    const etag2 = await etagOf();
    const back = await admin.api.call('put', '/settings/system',
      { reason: 'back to the default', notify: { enabled: false, channel: 'in_app' } }, { 'If-Match': etag2 });
    expect(back.status).toBe(200);
  });
});

describe('profile: settings dimensions (10182)', () => {
  it('saves the six new dimensions and refuses values outside their lists', async () => {
    const u: TestUser = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, u);
    const etag = async () => {
      const r = await api.call('get', '/me/profile');
      expect(r.status).toBe(200);
      return r.headers.etag as string;
    };
    const r0 = await api.call('get', '/me/profile');
    expect(r0.body.appearance).toMatchObject({
      settings_default_page: 'start',
      settings_show_goals: 'on',
      settings_show_changed_by_others: 'on',
      settings_show_changed_dots: 'on',
      settings_show_defaults: 'on',
      settings_search_shortcut: 'on',
    });
    const bad = await api.call('patch', '/me/profile',
      { ui_prefs: { settings_default_page: 'dashboard' } }, { 'If-Match': await etag() });
    expect(bad.status).toBe(422);
    const r = await api.call('patch', '/me/profile',
      { ui_prefs: { settings_default_page: 'last', settings_show_changed_dots: 'off', settings_search_shortcut: 'off' } },
      { 'If-Match': await etag() });
    expect(r.status).toBe(200);
    expect(r.body.appearance).toMatchObject({ settings_default_page: 'last', settings_show_changed_dots: 'off', settings_search_shortcut: 'off' });
    const back = await api.call('patch', '/me/profile',
      { ui_prefs: { settings_default_page: 'start', settings_show_changed_dots: 'on', settings_search_shortcut: 'on' } },
      { 'If-Match': await etag() });
    expect(back.status).toBe(200);
  });
});
