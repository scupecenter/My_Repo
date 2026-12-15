import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationSettingsLock, releaseNotificationSettingsLock, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

// 9463: the job doors refuse a session without their signed job context; run the call as that job, then clear it.
const jobQuery = async (job: string, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', $1, false)`, [job]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};

/**
 * Migration 1008 (contract 0.15.1010, FINAL-T5 b): notify-only escalation of unread notices. The setting is empty by default; a step passes an unread notice up the manager line
 * or to a role, only to people whose role assignment covers the record; it writes in-app notices and changes nothing else. Every test restores the setting.
 */
let app: NestExpressApplication;
let db: PgClient;
let settingsLock: PgClient;
let admin: Actor;
let owner: Actor;
let boss: Actor;
let outsider: Actor;
let saved: unknown;

const put = async (steps: unknown[]) => {
  const g = await admin.api.call('get', '/admin/notification-escalation');
  return admin.api.call('put', '/admin/notification-escalation', { steps, reason: 'test change' }, { 'If-Match': `"${g.body.version}"` });
};
const old = async (user: string, kind: string, title: string, region: number | null, hours: number) => {
  const r = await db.query(`INSERT INTO notifications (user_id, channel, kind, title, link, region_id, module_key) VALUES ($1, 'in_app', $2, $3, '/x/' || gen_random_uuid()::text, $4, $5) RETURNING id`, [user, kind, title, region, region === null ? null : 'sites']);
  await db.query(`UPDATE notifications SET created_at = now() - $2 * interval '1 hour' WHERE id = $1`, [r.rows[0].id, hours]);
  return r.rows[0].id as string;
};
const got = async (user: string) => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'escalation_notice'`, [user])).rows[0].n as number;
const tick = async () => (await jobQuery('notification_policy', 'SELECT notif_escalation_tick() AS n')).rows[0].n as number;

beforeAll(async () => {
  // Serialise with the suites that switch the shared notification settings (see helpers): while
  // notification-channels.test.ts has alert grouping on, its BEFORE INSERT gate can suppress the
  // inserts below (RETURNING id yields no row), and it also rewrites the escalation steps.
  settingsLock = await notificationSettingsLock();
  app = await startApp();
  db = await superDb();
  // State the gate state this suite needs explicitly, so a crashed suite that left grouping or the
  // quiet summary on cannot suppress its inserts either.
  await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.alert_dedupe', '{"version": 0, "enabled": false, "window_minutes": 60, "grouping_keys": ["kind", "title", "link"], "urgent_bypass": true}'::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"enabled": false}'::jsonb`);
  await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"quiet_summary": false, "channel_digest": false}'::jsonb`);
  admin = await plainAdmin(app, db);
  owner = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  boss = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'notifications.escalation'`)).rows[0]?.value;
  await db.query('UPDATE users SET manager_id = $2 WHERE id = $1', [owner.user.id, boss.user.id]);
}, 600_000);   // waiting for the notification-settings lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.query('UPDATE users SET manager_id = NULL WHERE id = $1', [owner.user.id]);
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'notifications.escalation'`, [JSON.stringify(saved)]);
  await db.end();
  await app.close();
  await releaseNotificationSettingsLock(settingsLock);
});

describe('notify-only escalation', () => {
  it('is off by default, System Admin only, audited, and refuses a bad step', async () => {
    expect((await db.query(`SELECT value FROM settings WHERE key = 'notifications.escalation'`)).rows[0].value.steps).toBeDefined();
    expect((await owner.api.call('get', '/admin/notification-escalation')).status).toBe(403);
    const g = await admin.api.call('get', '/admin/notification-escalation');
    expect(g.status).toBe(200);
    expect((await admin.api.call('put', '/admin/notification-escalation', { steps: [] }, { 'If-Match': `"${g.body.version}"` })).status).toBe(422);          // no reason
    expect((await put([{ kind: 'task_assigned', after_hours: 0 }])).status).toBe(422);
    expect((await put([{ kind: 'escalation_notice', after_hours: 5 }])).status).toBe(422);
    expect((await put([{ kind: 'task_assigned', after_hours: 5, to_role: 'no-such-role' }])).status).toBe(422);
    const ok = await put([{ kind: 'task_assigned', after_hours: 24, to_manager: true, max_steps: 2 }]);
    expect(ok.status).toBe(200);
    expect(ok.body.steps).toEqual([{ kind: 'task_assigned', after_hours: 24, to_manager: true, max_steps: 2, channels: ['in_app'], method: 'in_app_only', respect_quiet_hours: false, quiet_hours_action: 'defer' }]);  // 9652 defaults
    expect((await admin.api.call('put', '/admin/notification-escalation', { steps: [], reason: 'stale' }, { 'If-Match': `"${g.body.version}"` })).status).toBe(412);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'notification_escalation_update'`)).rows[0].n).toBeGreaterThan(0);
  });

  it('passes an old unread notice to the manager once, not before the hours, not when read, and not to someone who cannot see the record', async () => {
    await put([{ kind: 'task_assigned', after_hours: 24, to_manager: true, max_steps: 1 }]);
    const fresh = await old(owner.user.id, 'task_assigned', 'fresh one', 5, 2);
    expect(await tick()).toBe(0);                                                                                  // too young
    await db.query('DELETE FROM notifications WHERE id = $1', [fresh]);
    const stale = await old(owner.user.id, 'task_assigned', 'stale one', 5, 30);
    const read = await old(owner.user.id, 'task_assigned', 'read one', 5, 30);
    await db.query('UPDATE notifications SET read_at = now() WHERE id = $1', [read]);
    expect(await tick()).toBe(1);
    expect(await got(boss.user.id)).toBe(1);
    expect(await tick()).toBe(0);                                                                                  // once
    expect((await db.query(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'escalation_notice'`, [boss.user.id])).rows[0].title).toBe('Escalated: stale one');
    // the manager's own region does not cover this record: nobody is told
    await db.query('DELETE FROM notifications WHERE kind = $1 AND user_id = $2', ['escalation_notice', boss.user.id]);
    await db.query('DELETE FROM notifications WHERE id = $1', [stale]);
    await old(owner.user.id, 'task_assigned', 'other region', 6, 30);
    expect(await tick()).toBe(0);
    expect(await got(boss.user.id)).toBe(0);
    // a notice of a kind that is not in the list is left alone
    await old(owner.user.id, 'mention', 'not listed', 5, 100);
    expect(await tick()).toBe(0);
  });

  it('goes up the line one person per step, and to a role when asked; an inactive manager is skipped', async () => {
    await db.query('UPDATE users SET manager_id = $2 WHERE id = $1', [boss.user.id, outsider.user.id]);
    await db.query(`DELETE FROM notifications WHERE kind IN ('escalation_notice', 'task_assigned') AND user_id IN ($1, $2, $3)`, [owner.user.id, boss.user.id, outsider.user.id]);
    await put([{ kind: 'task_assigned', after_hours: 10, to_manager: true, max_steps: 2 }]);
    await old(owner.user.id, 'task_assigned', 'ladder', 6, 25);
    // step 1 goes to the manager (region 5, does not cover region 6); step 2 to the manager's manager (region 6, covers it)
    expect(await tick()).toBe(1);
    expect([await got(boss.user.id), await got(outsider.user.id)]).toEqual([0, 1]);
    await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [outsider.user.id]);
    await db.query(`DELETE FROM notifications WHERE kind = 'escalation_notice' AND user_id = $1`, [outsider.user.id]);
    expect(await tick()).toBe(0);                                                                                  // an inactive person is never told
    await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [outsider.user.id]);
    await db.query('UPDATE users SET manager_id = NULL WHERE id = $1', [boss.user.id]);
    const role = (await db.query(`SELECT ro.code FROM user_role_assignments a JOIN roles ro ON ro.id = a.role_id WHERE a.user_id = $1 LIMIT 1`, [boss.user.id])).rows[0]?.code as string | undefined;
    if (role) {
      await put([{ kind: 'task_assigned', after_hours: 10, to_role: role }]);
      await db.query(`DELETE FROM notifications WHERE kind = 'escalation_notice' AND user_id = $1`, [boss.user.id]);
      await old(owner.user.id, 'task_assigned', 'to role', 5, 25);
      await tick();
      expect(await got(boss.user.id)).toBeGreaterThan(0);
    }
  });
});
