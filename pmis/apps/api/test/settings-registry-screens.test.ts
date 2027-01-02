/**
 * Migration 9642: the settings registry screens and seed declarations. Proves the mirror is identical,
 * the three once screen-less keys are declared on their admin cards with global scope, validation and
 * audit policy (defaults unchanged), the registry read carries the full declaration with layers and the
 * global If-Match version, sensitive values are masked, writes through the one door are validated, and
 * the completeness check no longer flags a missing owner, screen or system-values key.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9642_settings_registry_screens', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9642_settings_registry_screens.sql'), 'utf8');
const SENSITIVE_KEY = 'registry.test.sensitive';
type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  layers: unknown[];
  value_version: number;
  editor: { label_en?: string; label_ar?: string };
};

describe('settings registry screens (9642)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
    await db.query(
      `INSERT INTO settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, scopes, sensitive)
       VALUES ($1, 'registry_test', 'text', '"seed-secret"'::jsonb, 'admin_save_setting', '/settings/registry', 'Sensitive test key', 'test', ARRAY['global'], true)
       ON CONFLICT (key) DO NOTHING`,
      [SENSITIVE_KEY],
    );
    await db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, '"live-secret"'::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [SENSITIVE_KEY],
    );
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings WHERE key IN ($1, 'notify_admins.cooldown_minutes', 'imports.master_order_status_derived')`, [SENSITIVE_KEY]);
    await db.query(`DELETE FROM settings_registry WHERE key = $1`, [SENSITIVE_KEY]);
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the three once screen-less keys are declared on their cards, defaults unchanged', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    const byKey = new Map<string, RegItem>(r.body.items.map((i: RegItem) => [i.key, i]));
    expect(byKey.get('require_mfa')).toMatchObject({
      screen: '/admin/settings/passkeys', default: false, scopes: ['global'],
      editor: { section: 'security/passkeys' }, audit_policy: { reason_required: true, step_up: true, confirm: true },
    });
    expect(byKey.get('notify_admins.cooldown_minutes')).toMatchObject({
      group: 'notifications', screen: '/admin/settings/notification-policy', default: 60, scopes: ['global'],
      validation: { min: 1, max: 1440 }, editor: { section: 'alerts/policy' },
    });
    expect(byKey.get('imports.master_order_status_derived')).toMatchObject({
      screen: '/admin/settings/imports', scopes: ['global'],
      default: { open: 'Active', completed: 'Completed', completion_field: null },
      validation: { required_keys: ['open', 'completed', 'completion_field'] },
      editor: { section: 'data/imports' },
    });
    for (const k of ['require_mfa', 'notify_admins.cooldown_minutes', 'imports.master_order_status_derived']) {
      const item = byKey.get(k)!;
      expect(item.consumers.length).toBeGreaterThan(0);
      expect(Array.isArray(item.layers)).toBe(true);
      expect(typeof item.value_version).toBe('number');
      expect(item.editor.label_en).toBeTruthy();
      expect(item.editor.label_ar).toBeTruthy();
    }
    expect(r.body.no_screen).toBe(0);
    expect(r.body.unverified).toBe(0);
  });

  it('sensitive values are masked in the registry read', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    const item = r.body.items.find((i: RegItem) => i.key === SENSITIVE_KEY);
    expect(item).toMatchObject({ sensitive: true, default: null, current_value: null, value: null, is_set: true });
    expect(JSON.stringify(item)).not.toContain('secret');
  });

  it('writes through the one door are validated against the declaration', async () => {
    const bad = await admin.api.call('put', '/settings/engine/value', { key: 'notify_admins.cooldown_minutes', scope: 'global', value: 1441, reason: 'registry screens test' });
    expect(bad.status).toBe(422);
    const wrongScope = await admin.api.call('put', '/settings/engine/value', { key: 'notify_admins.cooldown_minutes', scope: 'system', value: 90, reason: 'registry screens test' });
    expect(wrongScope.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/engine/value', { key: 'notify_admins.cooldown_minutes', scope: 'global', value: 90, reason: 'registry screens test' });
    expect(ok.status).toBe(200);
    const r = await admin.api.call('get', '/settings/registry');
    const item = r.body.items.find((i: RegItem) => i.key === 'notify_admins.cooldown_minutes');
    expect(item).toMatchObject({ current_value: 90, is_set: true });
    expect(item.value_version).toBeGreaterThan(0);
    const stale = await admin.api.call('put', '/settings/engine/value',
      { key: 'notify_admins.cooldown_minutes', scope: 'global', value: 60, reason: 'registry screens test' }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);
    const del = await admin.api.call('delete', '/settings/engine/value', { key: 'notify_admins.cooldown_minutes', scope: 'global', reason: 'registry screens test' });
    expect(del.status).toBe(200);

    const missingField = await admin.api.call('put', '/settings/engine/value',
      { key: 'imports.master_order_status_derived', scope: 'global', value: { open: 'Active' }, reason: 'registry screens test' });
    expect(missingField.status).toBe(422);
  });

  it('completeness no longer flags owner, screen or system-values declarations', async () => {
    const c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    expect(c.body.no_screen).toEqual([]);
    expect(c.body.rows_missing_owner).toEqual([]);
    expect(c.body.rows_missing_screen).toEqual([]);
    expect(c.body.in_system_values_missing).toEqual([]);
    const r = await admin.api.call('get', '/settings/registry');
    const keys = r.body.items.map((i: RegItem) => i.key);
    for (const k of ['invitations.expiry_hours', 'dashboard.snapshot_catchup_days', 'knowledge.page_size',
      'knowledge.only_approved'])
      expect(keys).toContain(k);
    // The retired Drive system-values keys (999952) are gone from the registry.
    for (const k of ['backup.drive_upload_enabled', 'backup.drive_keep_copies'])
      expect(keys).not.toContain(k);
  });
});
