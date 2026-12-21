/**
 * Migration 9657: the settings keys seeded on main since the registry audit (approvals.limits,
 * logs.legal_hold, connector_sms, connector_calendar, rag.thresholds, attendance.config, reports.library.suggest_tags,
 * reports.library.show_counts, ai.config, privacy.masked_fields, registers.link_derive, dashboard.portfolio, multi_project.config) registered
 * in the central registry, so the completeness check stays empty after the main-in union. Proves the
 * mirror is identical, the thirteen are declared once with their seed defaults, owner door, screen and
 * consumers, and completeness is empty overall.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9657_settings_registry_main_keys', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9657_settings_registry_main_keys.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'approvals.limits': { group: 'approvals', kind: 'object', default: { version: 0, rows: [] }, owner_door: 'admin_save_approval_limits', screen: '/settings/workflow/approval-limits', scopes: ['global'] },
  'logs.legal_hold': { group: 'logs', kind: 'object', owner_door: 'log_set_legal_hold', screen: '/settings/log-retention', scopes: ['global'] },
  connector_sms: { group: 'connectors', kind: 'object', default: { enabled: false }, owner_door: 'admin_save_setting', screen: '/settings/registry', scopes: ['global'] },
  connector_calendar: { group: 'connectors', kind: 'object', default: { enabled: false }, owner_door: 'admin_save_setting', screen: '/settings/registry', scopes: ['global'] },
  'rag.thresholds': { group: 'rag', kind: 'object', default: {}, owner_door: 'admin_save_rag_thresholds', screen: '/settings/screens/rag', scopes: ['global'] },
  'attendance.config': { group: 'attendance', kind: 'object', owner_door: 'attendance_config_set', screen: '/settings/screens/attendance', scopes: ['global'] },
  'reports.library.suggest_tags': { group: 'reports', kind: 'bool', default: true, owner_door: 'admin_save_setting', screen: '/settings/data/report-library', scopes: ['global'] },
  'reports.library.show_counts': { group: 'reports', kind: 'bool', default: true, owner_door: 'admin_save_setting', screen: '/settings/data/report-library', scopes: ['global'] },
  'ai.config': { group: 'ai', kind: 'object', owner_door: 'admin_set_ai_config', screen: '/settings/ai/config', scopes: ['global'] },
  'privacy.masked_fields': { group: 'privacy', kind: 'object', owner_door: 'admin_set_masked_fields', screen: '/settings/data/masking', scopes: ['global'] },
  'registers.link_derive': { group: 'registers', kind: 'array', owner_door: 'admin_save_link_derive', screen: '/settings/registers/links', scopes: ['global'] },
  'dashboard.portfolio': { group: 'dashboard', kind: 'object', default: {}, owner_door: 'admin_save_portfolio', screen: '/settings/dashboard', scopes: ['global'] },
  'multi_project.config': { group: 'projects', kind: 'object', default: {}, owner_door: 'admin_save_multi_project', screen: '/settings/projects', scopes: ['global'] },
};

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry main keys (9657)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
  }, 300000);

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the main-seeded keys are declared once with labels and consumers', async () => {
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
});
