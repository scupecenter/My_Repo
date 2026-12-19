/**
 * Migration 9639 / audit P17 (settings-completeness): the central settings registry / catalogue. The suite runs in the
 * default test database and touches only its own keys (`registry.test.*`), which no other suite reads, and deletes them
 * when it finishes.
 *
 * What it proves:
 *   - the migration and its mirror are identical, and the table is behind forced row-level security;
 *   - the catalogue lists the seeded keys, including the three once screen-less keys (require_mfa, notify_admins.cooldown_minutes,
 *     imports.master_order_status_derived) on their admin cards (9642) with their defaults, and the value in force when an admin set one;
 *   - the completeness check flags a key found in the settings table or in settings_scoped but missing from the catalogue,
 *     and stops flagging it once it is registered;
 *   - the register and update doors work (audited, 201 on register), and a bad key, a missing reason, a duplicate key, a
 *     missing If-Match (428) or a stale If-Match (412) is refused;
 *   - a caller without admin.settings gets 403 on every route;
 *   - every key in the catalogue still appears somewhere in the code (the phantom check).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, etag, plainAdmin, type Actor } from './wf-helpers';

const KEY = 'registry.test.key';
const SCOPED_KEY = 'registry.test.scoped';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9639_settings_registry', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9639_settings_registry.sql'), 'utf8');
const mig9642 = readFileSync(join(root, 'db', 'sql', '9642_settings_registry_screens.sql'), 'utf8');

function codeFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) { if (e !== 'node_modules' && e !== '.git') codeFiles(p, out); }
    else if (/\.(sql|ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}

describe('settings registry (audit P17)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let plain: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
    plain = await actor(app, db, { grants: [['sites', 'view']] });
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings_registry WHERE key IN ($1, $2)`, [KEY, SCOPED_KEY]);
    await db.query(`DELETE FROM settings_scoped WHERE key IN ($1, $2)`, [KEY, SCOPED_KEY]);
    await db.query(`DELETE FROM settings WHERE key IN ($1, $2)`, [KEY, SCOPED_KEY]);
    await db.end();
    await app.close();
  });

  it('the migration and its mirror are identical, and the table is behind forced row-level security', async () => {
    expect(mig).toBe(mirror);
    expect(mig).not.toMatch(/CREATE POLICY .* FOR (INSERT|UPDATE|DELETE)/i);
    for (const fn of ['settings_registry_json', 'settings_registry_completeness_json']) {
      const body = mig9642.slice(mig9642.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`), mig9642.indexOf('$$;', mig9642.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`)));
      expect(body).toContain("app_actor_is_admin('admin.settings', 'view')");
    }
    expect(mig).not.toMatch(/GRANT (INSERT|UPDATE|DELETE) ON (TABLE )?settings_registry/i);
    const c = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.settings_registry'::regclass`)).rows[0];
    expect(c).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const app_role = (await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount;
    if (app_role) expect((await db.query(`SELECT has_table_privilege('pmis_app', 'public.settings_registry', 'SELECT') AS r`)).rows[0].r).toBe(false);
  });

  it('lists the seeded keys, including the three once screen-less keys on their cards, with their defaults and the value in force', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    expect(r.headers.etag).toBeDefined();
    expect(r.body.total).toBeGreaterThanOrEqual(111);
    const byKey = new Map<string, Record<string, unknown>>(r.body.items.map((i: Record<string, unknown>) => [i.key, i]));
    const mfa = byKey.get('require_mfa');
    expect(mfa).toMatchObject({ group: 'security', kind: 'bool', default: false, screen: '/settings/passkeys', owner_door: 'auth_mfa_required', scopes: ['global'], audit_policy: { step_up: true, confirm: true } });
    expect(byKey.get('notify_admins.cooldown_minutes')).toMatchObject({ group: 'notifications', kind: 'int', default: 60, screen: '/settings/notification-policy', validation: { min: 1, max: 1440 } });
    expect(byKey.get('imports.master_order_status_derived')).toMatchObject({ screen: '/settings/imports', validation: { required_keys: ['open', 'completed', 'completion_field'] } });
    expect(byKey.get('calendar.tentative_reminder_days')).toMatchObject({ default: 14, screen: '/settings/calendar/reminder-days' });
    // A value an admin set wins over the default, and is_set says so.
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY, 'null']);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('invitations.expiry_hours', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, ['48']);
    const r2 = await admin.api.call('get', '/settings/registry');
    const byKey2 = new Map<string, Record<string, unknown>>(r2.body.items.map((i: Record<string, unknown>) => [i.key, i]));
    expect(byKey2.get('invitations.expiry_hours')).toMatchObject({ default: 72, current_value: 48, is_set: true, value: '48' });
    await db.query(`DELETE FROM settings WHERE key = 'invitations.expiry_hours'`);
  });

  it('the completeness check flags unregistered keys and stops flagging them once registered', async () => {
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO NOTHING`, [KEY, '"x"']);
    await db.query(`INSERT INTO settings_scoped (key, scope, value, updated_at) VALUES ($1, 'system', $2::jsonb, now()) ON CONFLICT DO NOTHING`, [SCOPED_KEY, '"y"']);
    let c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    expect(c.body.complete).toBe(false);
    expect(c.body.in_settings_missing).toContain(KEY);
    expect(c.body.in_scoped_missing).toContain(SCOPED_KEY);
    for (const k of ['require_mfa', 'notify_admins.cooldown_minutes', 'imports.master_order_status_derived']) expect(c.body.no_screen).not.toContain(k);
    const reg = await admin.api.call('post', '/settings/registry', { key: KEY, group: 'registry_test', kind: 'text', default: 'x', owner_door: 'admin_save_setting', screen: '/settings/registry', reason: 'P17 test: register the flagged key' });
    expect(reg.status).toBe(201);
    expect(reg.body.items.some((i: Record<string, unknown>) => i.key === KEY)).toBe(true);
    const reg2 = await admin.api.call('post', '/settings/registry', { key: SCOPED_KEY, group: 'registry_test', kind: 'text', default: 'y', owner_door: 'admin_save_setting', screen: '/settings/registry', reason: 'P17 test: register the flagged key' });
    expect(reg2.status).toBe(201);
    c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.body.in_settings_missing).not.toContain(KEY);
    expect(c.body.in_scoped_missing).not.toContain(SCOPED_KEY);
    expect(c.body.rows_missing_owner).not.toContain(KEY);
    expect(c.body.rows_missing_owner).not.toContain(SCOPED_KEY);
    expect(c.body.rows_missing_disable_effect).not.toContain(KEY);
    expect(c.body.rows_missing_policy_version).not.toContain(KEY);
  });

  it('the register and update doors refuse bad input, duplicates and stale preconditions', async () => {
    const reason = 'P17 test: the doors refuse bad input';
    expect((await admin.api.call('post', '/settings/registry', { key: 'BAD KEY', group: 'registry_test', kind: 'text', default: 'x', owner_door: 'admin_save_setting', screen: '/settings/registry', reason })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/registry', { key: 'registry.test.no_reason', group: 'registry_test', kind: 'text', default: 'x', owner_door: 'admin_save_setting', screen: '/settings/registry' })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/registry', { key: 'require_mfa', group: 'security', kind: 'bool', default: false, owner_door: 'admin_save_setting', screen: '/settings/registry', reason })).status).toBe(422);
    // The update needs If-Match (428 when missing, 412 when stale) and writes the audit row.
    const noMatch = await admin.api.call('put', `/settings/registry/${KEY}`, { owner_door: 'admin_save_system_values', screen: '/settings/system-values/timing', description: null, reason });
    expect(noMatch.status).toBe(428);
    const stale = await admin.api.call('put', `/settings/registry/${KEY}`, { owner_door: 'admin_save_system_values', screen: '/settings/system-values/timing', description: null, reason }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);
    const current = etag(await admin.api.call('get', '/settings/registry'));
    const ok = await admin.api.call('put', `/settings/registry/${KEY}`, { owner_door: 'admin_save_system_values', screen: '/settings/system-values/timing', description: null, reason }, { 'if-match': current });
    expect(ok.status).toBe(200);
    const item = ok.body.items.find((i: Record<string, unknown>) => i.key === KEY);
    expect(item).toMatchObject({ owner_door: 'admin_save_system_values', screen: '/settings/system-values/timing' });
    const audit = (await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'settings_registry_update'`, [KEY])).rowCount;
    expect(audit).toBeGreaterThanOrEqual(1);
  });

  it('a caller without admin.settings gets 403 on every route', async () => {
    expect((await plain.api.call('get', '/settings/registry')).status).toBe(403);
    expect((await plain.api.call('get', '/settings/registry/completeness')).status).toBe(403);
    expect((await plain.api.call('post', '/settings/registry', { key: 'registry.test.plain', group: 'registry_test', kind: 'text', default: 'x', reason: 'P17 test' })).status).toBe(403);
    expect((await plain.api.call('put', '/settings/registry/require_mfa', { owner_door: null, screen: 'no screen', description: null, reason: 'P17 test' }, { 'if-match': '"1"' })).status).toBe(403);
  });

  it('every catalogue key still appears somewhere in the code (the phantom check)', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    const keys = r.body.items.map((i: Record<string, unknown>) => i.key as string).filter((k: string) => !k.startsWith('registry.test.'));
    const corpus = [
      ...codeFiles(join(root, 'db', 'sql')),
      ...codeFiles(join(root, 'apps', 'api', 'prisma', 'migrations')),
      ...codeFiles(join(root, 'apps', 'api', 'src')),
      ...codeFiles(join(root, 'apps', 'web', 'src')),
    ].map((p) => readFileSync(p, 'utf8')).join('\n');
    const missing = keys.filter((k: string) => !corpus.includes(k));
    expect(missing).toEqual([]);
  });
});
