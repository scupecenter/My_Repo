/**
 * Migration 9940: the data quality settings keys (data_quality.trends from 10521,
 * data_quality.anomaly from 10522) registered in the central registry, so the completeness
 * check stays empty after the main-in union with the settings registry (9639-9658). Proves the
 * mirror is identical, both keys are declared once with their complete seed defaults (every
 * switch OFF), owner door, screen and consumers, and completeness is empty overall.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9940_data_quality_registry_guard', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9940_data_quality_registry_guard.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'data_quality.trends': {
    group: 'data_quality', kind: 'object',
    default: {
      freshness_enabled: false, freshness_default_days: 30, freshness_days: {}, thresholds: {},
      threshold_warn_pct: 80, summary_frequency: 'weekly', threshold_notify: false,
      snapshot_retention_days: 365, pmo_register_keys: [], maintenance_mute_until: null,
    },
    owner_door: 'admin_set_data_quality_trends',
    screen: '/admin/settings/data-quality', scopes: ['global'],
  },
  'data_quality.anomaly': {
    group: 'data_quality', kind: 'object',
    default: {
      enabled: false, sensitivity: {}, default_sensitivity: 2.5, notify: false,
      maintenance_until: null, min_history_days: 14, baseline_days: 30,
    },
    owner_door: 'admin_set_data_quality_anomaly',
    screen: '/admin/settings/data-quality', scopes: ['global'],
  },
};

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry data quality keys (9940)', () => {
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

  it('the data quality keys are declared once, complete and OFF, with labels and consumers', async () => {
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
      expect(item!.editor.section).toBe('data/quality');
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
