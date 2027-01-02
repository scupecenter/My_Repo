/**
 * Migration 9943: the report calendar settings key (reports.calendar_subscriptions
 * from 11712) registered in the central registry, so the completeness check stays
 * empty, and the report alert pending clock (0900) placed in the data reset
 * delete order. Proves the mirror is identical, the key is declared once with its
 * complete seed default (subscriptions OFF), owner door, screen and consumers,
 * completeness is empty overall, and data_reset_core's order names the pending
 * clock before the baseline rows.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9943_report_calendar_registry_guard', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9943_report_calendar_registry_guard.sql'), 'utf8');

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry report calendar keys (9943)', () => {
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

  it('the calendar key is declared once, complete, with labels and consumers', async () => {
    const r = await admin.api.call('get', '/settings/registry');
    expect(r.status).toBe(200);
    const item = (r.body.items as RegItem[]).find((i) => i.key === 'reports.calendar_subscriptions');
    expect(item).toBeTruthy();
    expect(item).toMatchObject({
      group: 'reports', kind: 'object',
      default: {
        calendar_enabled: true, subscriptions_enabled: false, max_subscriptions_per_user: 20,
        conflict_threshold: 3, weekend_days: [5, 6], digest_enabled: true, default_send_time: 8,
        allowed_formats: ['csv', 'pdf', 'xlsx'], allowed_channels: ['in_app', 'mail', 'both'],
        holidays: [], holiday_policy: 'flag', missed_alert_hours: 24, schedule_version_mode: 'follow',
      },
      owner_door: 'admin_set_reports_calendar',
      screen: '/admin/settings/data/export', scopes: ['global'],
    });
    expect(item!.editor.label_en).toBeTruthy();
    expect(item!.editor.label_ar).toBeTruthy();
    expect(item!.editor.control).toBeTruthy();
    expect(item!.editor.section).toBe('data/export');
    expect(item!.consumers.length).toBeGreaterThan(0);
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

  it('the pending clock has its place in the data reset delete order', async () => {
    const r = await db.query(`SELECT pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure) AS def`);
    const def = r.rows[0].def as string;
    expect(def).toContain("'report_alert_pending', 'baseline_entries', 'baseline_versions',");
    const plan = await db.query(`SELECT tbl, action FROM data_reset_plan() WHERE tbl IN ('report_alert_hits', 'report_alert_pending', 'report_delivery_subscriptions') ORDER BY tbl`);
    expect(plan.rows).toEqual([
      { tbl: 'report_alert_hits', action: 'log' },
      { tbl: 'report_alert_pending', action: 'delete' },
      { tbl: 'report_delivery_subscriptions', action: 'keep' },
    ]);
  });
});
