/**
 * Migration 9653: the remaining seeded settings keys registered in the central registry. Proves the
 * mirror is identical, the twelve live keys are declared once with their verified default, validation,
 * global scope, editor labels (ar + en), owner door, screen and consumers, the two dead names
 * (calc.ptw_hse_check_keys, removed in 0018/Q78; dashboard.snapshot_every_days, unused since 0046/Q127)
 * are excluded and carry no row in any layer, none of the fourteen flagged names is left in
 * in_settings_missing / in_scoped_missing, and writes through the one door honour the declarations.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9653_settings_registry_keys', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9653_settings_registry_keys.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'calc.baseline_include_d1': { group: 'calc', kind: 'bool', default: true, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
  'calc.gate_lock_exempt_tasks': {
    group: 'calc', kind: 'array', owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'],
    default: ['C1', 'C2', 'C3', 'C4', 'D1', 'B14', 'B15', 'D18', 'E2', 'E3'],
  },
  'calc.milestone_ge_gate': { group: 'calc', kind: 'array', default: [], owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
  'calendar.holiday_import_existing': {
    group: 'calendar', kind: 'text', default: 'reject', owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { enum: ['reject', 'skip'] },
  },
  'dashboard.pipeline_variant': {
    group: 'dashboard', kind: 'text', default: 'A', owner_door: 'dash_set_pipeline_variant', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { enum: ['A', 'B'] },
  },
  'integrations.gate_passed_enabled': { group: 'integrations', kind: 'bool', default: false, owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
  'logs.audit.full_reader_roles': { group: 'logs', kind: 'array', default: ['PM'], owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
  'logs.audit.team_lead_roles': {
    group: 'logs', kind: 'array', default: ['RFD_ACQ_TL', 'CW_TL', 'TE_TL'],
    owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'],
  },
  'logs.retention': {
    group: 'logs', kind: 'object', owner_door: 'log_set_retention', screen: '/admin/settings/log-retention', scopes: ['global'],
    default: { system_log_days: 365, security_log_days: 730, version: 1 },
    validation: { required_keys: ['system_log_days', 'security_log_days', 'version'] },
  },
  'qc.snag_severities_version': {
    group: 'qc', kind: 'int', default: 1, owner_door: 'admin_save_snag_severities', screen: '/snag-severities',
    scopes: ['global'], validation: { min: 1 },
  },
  'two_factor.enrol_code_hours': {
    group: 'two_factor', kind: 'int', default: 72, owner_door: 'admin_save_setting', screen: '/admin/settings/registry',
    scopes: ['global'], validation: { min: 1, max: 720 },
  },
  'warehouse.central_name': { group: 'warehouse', kind: 'text', default: 'Central Warehouse', owner_door: 'admin_save_setting', screen: '/admin/settings/registry', scopes: ['global'] },
};
const DEAD = ['calc.ptw_hse_check_keys', 'dashboard.snapshot_every_days'];
const FLAGGED = [...Object.keys(LIVE), ...DEAD];

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry keys (9653)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings WHERE key = 'calendar.holiday_import_existing'`);
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the twelve live keys are declared once with verified defaults, labels and consumers', async () => {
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
    expect(byKey.get('two_factor.enrol_code_hours')).toMatchObject({ audit_policy: { reason_required: true, step_up: true, confirm: true } });
    expect(byKey.get('logs.retention')).toMatchObject({ audit_policy: { reason_required: true, step_up: true, confirm: true } });
    for (const key of DEAD) expect(byKey.has(key)).toBe(false);
  });

  it('the dead keys carry no row in any layer and none of the fourteen is flagged missing', async () => {
    const rows = await db.query(
      `SELECT (SELECT count(*) FROM settings WHERE key = ANY($1)) AS settings_rows,
              (SELECT count(*) FROM settings_scoped WHERE key = ANY($1)) AS scoped_rows,
              (SELECT count(*) FROM settings_registry WHERE key = ANY($1)) AS registry_rows`,
      [DEAD],
    );
    expect(rows.rows[0]).toMatchObject({ settings_rows: '0', scoped_rows: '0', registry_rows: '0' });
    const c = await admin.api.call('get', '/settings/registry/completeness');
    expect(c.status).toBe(200);
    for (const key of FLAGGED) {
      expect(c.body.in_settings_missing).not.toContain(key);
      expect(c.body.in_scoped_missing).not.toContain(key);
    }
  });

  it('writes through the one door honour the declared validation and scope', async () => {
    const badEnum = await admin.api.call('put', '/settings/engine/value',
      { key: 'calendar.holiday_import_existing', scope: 'global', value: 'merge', reason: 'registry keys test' });
    expect(badEnum.status).toBe(422);
    const wrongScope = await admin.api.call('put', '/settings/engine/value',
      { key: 'dashboard.pipeline_variant', scope: 'system', value: 'B', reason: 'registry keys test' });
    expect(wrongScope.status).toBe(422);
    const belowMin = await admin.api.call('put', '/settings/engine/value',
      { key: 'qc.snag_severities_version', scope: 'global', value: 0, reason: 'registry keys test' });
    expect(belowMin.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/engine/value',
      { key: 'calendar.holiday_import_existing', scope: 'global', value: 'skip', reason: 'registry keys test' });
    expect(ok.status).toBe(200);
    const del = await admin.api.call('delete', '/settings/engine/value',
      { key: 'calendar.holiday_import_existing', scope: 'global', reason: 'registry keys test' });
    expect(del.status).toBe(200);
  });
});
