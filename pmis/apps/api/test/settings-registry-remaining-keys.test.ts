/**
 * Migration 9654: the last unregistered settings keys registered in the central registry. A full
 * corpus re-scan (seeds, calc/log readers, direct SQL/TypeScript settings reads, guarded triggers,
 * system-values catalogue, dynamic prefixes) found eleven live keys still missing; this proves the mirror
 * is identical, the eleven are declared once with their verified default, validation, global scope, editor
 * labels (ar + en), owner door, screen and consumers, the widened key validation accepts the live
 * uppercase-suffix forms.blank_rows.<KIND> keys, writes through the one door honour the declarations,
 * and the completeness check is empty overall.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9654_settings_registry_remaining_keys', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9654_settings_registry_remaining_keys.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'calc.rfi_not_before_gate': { group: 'calc', kind: 'bool', default: true, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
  security_alerts: {
    group: 'security', kind: 'object', owner_door: 'log_set_alert_settings', screen: '/admin/settings/security-alerts', scopes: ['global'],
    validation: { required_keys: ['failed_sign_ins', 'failed_by_ip', 'large_export_rows', 'new_ip', 'version'] },
  },
  'forms.blank_rows.DN': { group: 'forms', kind: 'int', default: 3, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'], validation: { min: 0 } },
  'forms.blank_rows.RN': { group: 'forms', kind: 'int', default: 3, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'], validation: { min: 0 } },
  'forms.blank_rows.PAC': { group: 'forms', kind: 'int', default: 3, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'], validation: { min: 0 } },
  'email_change.verify_hours': {
    group: 'email_change', kind: 'int', default: 24, owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { min: 1, max: 168 },
  },
  stepup_max_age_seconds: {
    group: 'security', kind: 'int', default: 300, owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { min: 30, max: 3600 },
  },
  'system.contract_version': {
    group: 'system', kind: 'text', default: null, owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { pattern: '^0\\.15\\.[0-9]+$', max_length: 40 },
  },
  'logs.integrity.sync_max_rows': {
    group: 'logs', kind: 'int', default: 200000, owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { min: 1 },
  },
  'library.archive': {
    group: 'library', kind: 'object', owner_door: 'admin_set_library_archive', screen: '/admin/settings/library-archive',
    scopes: ['global'], validation: { required_keys: ['config', 'version'] },
  },
  'mobile.features': {
    group: 'mobile', kind: 'object', default: { enabled: false }, owner_door: 'admin_set_mobile_features',
    screen: '/admin/settings/connect/mobile', scopes: ['global'], validation: { required_keys: ['enabled'] },
  },
};

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry remaining keys (9654)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings WHERE key IN ('email_change.verify_hours', 'system.contract_version')`);
    await db.query(`UPDATE settings SET value = '3'::jsonb WHERE key = 'forms.blank_rows.DN'`);
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the eleven live keys are declared once with verified defaults, labels and consumers', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    const byKey = new Map<string, RegItem>(r.body.items.map((i: RegItem) => [i.key, i]));
    for (const [key, want] of Object.entries(LIVE)) {
      const item = byKey.get(key);
      expect(item, key).toBeTruthy();
      expect(item).toMatchObject(want);
      expect(item!.editor.label_en).toBeTruthy();
      expect(item!.editor.label_ar).toBeTruthy();
      expect(item!.editor.control).toBeTruthy();
      expect(item!.editor.section).toBeTruthy();
      expect(item!.consumers.length).toBeGreaterThan(0);
    }
    expect(byKey.get('security_alerts')).toMatchObject({
      audit_policy: { reason_required: true, step_up: true, confirm: true },
      default: {
        failed_sign_ins: { count: 5, minutes: 15 },
        failed_by_ip: { count: 20, minutes: 15 },
        large_export_rows: 5000,
        new_ip: true,
        email_min_severity: 'low',
        trusted_networks: [],
        version: 1,
      },
    });
    expect(byKey.get('library.archive')).toMatchObject({
      default: { config: { hidden: [], order: [], zip_limit: 500 }, version: 0 },
    });
  });

  it('completeness is empty overall', async () => {
    const c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    expect(c.body.in_settings_missing).toEqual([]);
    expect(c.body.in_scoped_missing).toEqual([]);
    expect(c.body.in_system_values_missing).toEqual([]);
    expect(c.body.rows_missing_owner).toEqual([]);
    expect(c.body.rows_missing_screen).toEqual([]);
    expect(c.body.complete).toBe(true);
  });

  it('key validation accepts the live uppercase suffix and writes honour the declarations', async () => {
    const dup = await admin.api.call('post', '/settings/registry',
      { key: 'forms.blank_rows.DN', group: 'forms', kind: 'int', default: 3, reason: 'registry remaining keys test' });
    expect(dup.status).toBe(422);
    expect(JSON.stringify(dup.body)).toContain('already_registered');
    const belowMin = await admin.api.call('put', '/settings/engine/value',
      { key: 'forms.blank_rows.DN', scope: 'global', value: -1, reason: 'registry remaining keys test' });
    expect(belowMin.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/engine/value',
      { key: 'forms.blank_rows.DN', scope: 'global', value: 5, reason: 'registry remaining keys test' });
    expect(ok.status).toBe(200);
    const back = await admin.api.call('put', '/settings/engine/value',
      { key: 'forms.blank_rows.DN', scope: 'global', value: 3, reason: 'registry remaining keys test' });
    expect(back.status).toBe(200);
    const badPattern = await admin.api.call('put', '/settings/engine/value',
      { key: 'system.contract_version', scope: 'global', value: 'latest', reason: 'registry remaining keys test' });
    expect(badPattern.status).toBe(422);
    const goodPattern = await admin.api.call('put', '/settings/engine/value',
      { key: 'system.contract_version', scope: 'global', value: '0.15.9654', reason: 'registry remaining keys test' });
    expect(goodPattern.status).toBe(200);
    const del = await admin.api.call('delete', '/settings/engine/value',
      { key: 'system.contract_version', scope: 'global', reason: 'registry remaining keys test' });
    expect(del.status).toBe(200);
  });
});
