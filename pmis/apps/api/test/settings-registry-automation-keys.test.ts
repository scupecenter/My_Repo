/**
 * Migration 9658: the automation settings keys (automation.orchestration from 4297,
 * automation.governance from 10930) registered in the central registry, so the completeness
 * check stays empty after the main-in union with the settings registry (9639-9657). Proves the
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
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9658_settings_registry_automation_keys', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9658_settings_registry_automation_keys.sql'), 'utf8');

const LIVE: Record<string, Record<string, unknown>> = {
  'automation.orchestration': {
    group: 'automation', kind: 'object',
    default: {
      enabled: false, assign: false, transition: false, create: false, fill: false, comment: false,
      escalate: false, email: false, webhook: false, event_intake: false, outbox: false,
      outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, version: 0,
    },
    owner_door: 'admin_set_automation_orchestration_settings',
    screen: '/admin/settings/alerts/automation-flows', scopes: ['global'],
  },
  'automation.governance': {
    group: 'automation', kind: 'object',
    default: {
      enabled: false, notify_admins: true, max_actions_per_run: 100, version: 0,
      approval: { enabled: false, escalate_after_days: 3, auto_approve_after_days: 0, allow_final: false, registers: [], max_level: 9, exclude_returned: true, notify_ball_holder: true, max_per_run: 50 },
      duplicate: { enabled: false, min_confidence: 100, party_types: [], max_per_run: 20 },
      data_quality: { enabled: false, registers: [], states: ['entry', 'in_review'], trim: true, collapse_spaces: true, empty_to_null: true, lower_email: true, max_per_run: 100 },
      quarantine: { enabled: false, min_age_hours: 24, profiles: [], allow_skipped: false, max_per_run: 100 },
      permission: { enabled: false, renew_within_days: 7, extend_days: 30, max_renewals: 3, include_assignments: true, include_delegations: true, exclude_system_admins: true, max_per_run: 100 },
    },
    owner_door: 'admin_set_governance_automation_settings',
    screen: '/admin/settings/alerts/automation-flows', scopes: ['global'],
  },
};

type RegItem = Record<string, unknown> & {
  key: string;
  consumers: unknown[];
  editor: { label_en?: string; label_ar?: string; section?: string; control?: string };
};

describe('settings registry automation keys (9658)', () => {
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

  it('the automation keys are declared once, complete and OFF, with labels and consumers', async () => {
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
      expect(item!.editor.section).toBe('alerts/automation-flows');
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
