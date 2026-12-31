import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';
import {
  SECTOR_BLUEPRINTS, ZERO_CODE_STARTERS, blueprintById, buildBlueprintFlows,
} from '../src/common/day0-blueprints.catalogue';

/**
 * Contract 0.15.99980 (migration 99980): Day-0 onboarding wizard over the existing
 * setup steps plus positions/connectors/initial-data/activation, and sector
 * automation blueprints (telecom first) previewed then applied as ordinary
 * automation flows, enabled, disabled and deleted with audit. Admin only.
 */
const PREFIX = `bp${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const blueprintSettings = (enabled: boolean) => ({
  reason: 'day0 blueprints test', enabled, require_preview: true,
  allow_register_rules: true, max_instances: 50,
  default_enabled_on_apply: false, allow_delete: true,
});

describe('sector blueprint catalogue (99980)', () => {
  it('puts telecom first, then general sectors, every pack with rule/loop/escalation/report kinds', () => {
    expect(SECTOR_BLUEPRINTS[0]!.id).toBe('zero-code-pmo-starters');
    expect(SECTOR_BLUEPRINTS[1]!.sector).toBe('telecom');
    expect(new Set(SECTOR_BLUEPRINTS.map((b) => b.sector)).size).toBeGreaterThan(4);
    for (const b of SECTOR_BLUEPRINTS) {
      expect(b.name_ar.length).toBeGreaterThan(0);
      expect(b.rules.some((r) => r.kind === 'loop')).toBe(true);
      expect(b.rules.some((r) => r.kind === 'report')).toBe(true);
    }
    const telecom = blueprintById('telecom-site-delivery')!;
    expect(telecom.rules.map((r) => r.kind)).toEqual(['escalation', 'rule', 'loop', 'report']);
    const flows = buildBlueprintFlows(telecom, {
      instance_code: 'acme-telecom', register_key: 'issues', idle_days: 5,
      report_every_hours: 168, audience_module: null, enabled_on_apply: false,
    });
    expect(flows.map((f) => f.code)).toEqual([
      'acme-telecom-idle-escalation', 'acme-telecom-returned-notice',
      'acme-telecom-weekly-status', 'acme-telecom-report-digest',
    ]);
    expect(flows[0]!.trigger).toMatchObject({ kind: 'record_idle', register_key: 'issues', days: 5 });
    expect(flows.every((f) => f.actions.every((a) => !('title_ar' in a) || typeof a.title_ar === 'string' && a.title_ar.length > 0))).toBe(true);
  });
});

describe('day-0 wizard and sector blueprints (0.15.99980)', () => {
  it('refuses non-admins and shows the resumable wizard with live verification', async () => {
    expect((await plain.api.call('get', '/settings/client-setup/day0')).status).toBe(403);
    expect((await plain.api.call('get', '/settings/automation-blueprints')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/client-setup/day0');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const steps = res.body.steps as { step: string; required: boolean; verify: { state: string } }[];
    expect(steps.map((s) => s.step)).toEqual([
      'domain', 'branding', 'identity', 'mfa', 'positions',
      'connectors', 'initial_data', 'license', 'backup', 'activation',
    ]);
    expect(steps.find((s) => s.step === 'positions')!.required).toBe(true);
    // 999601 (SET-01): the licence is decided before go-live (imported, evaluation accepted or requirement off).
    expect(steps.find((s) => s.step === 'license')!.required).toBe(true);
    expect(steps.find((s) => s.step === 'positions')!.verify.state).toBe('verified');
  });

  it('records a step with a reason, refuses skipping a required step, and audits', async () => {
    const skip = await admin.api.call('post', '/settings/client-setup/day0/steps',
      { step: 'positions', status: 'skipped', reason: 'day0 blueprints test' });
    expect(skip.status).toBe(422);
    const done = await admin.api.call('post', '/settings/client-setup/day0/steps',
      { step: 'positions', status: 'done', reason: 'day0 blueprints test' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const audit = await db.query(
      "SELECT count(*)::int AS c FROM audit_log WHERE action = 'day0_step_record' AND entity_id = 'positions'");
    expect(audit.rows[0].c).toBeGreaterThan(0);
    // leave the shared wizard as found
    await admin.api.call('post', '/settings/client-setup/day0/steps',
      { step: 'positions', status: 'pending', reason: 'day0 blueprints test cleanup' });
  });

  it('previews without writing, applies as automation flows, enables, disables and deletes', async () => {
    const list = await admin.api.call('get', '/settings/automation-blueprints');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.blueprints[0].id).toBe('zero-code-pmo-starters');
    const params = {
      instance_code: PREFIX, register_key: 'issues', idle_days: 5,
      report_every_hours: 168, audience_module: null, enabled_on_apply: false,
    };
    // off by default: apply is refused before the settings switch
    if (list.body.settings.enabled) {
      await admin.api.call('put', '/settings/automation-blueprints/settings',
        blueprintSettings(false), { 'if-match': `"${list.body.settings.version}"` });
    }
    const refused = await admin.api.call('post', '/settings/automation-blueprints/instances',
      { blueprint_id: 'telecom-site-delivery', params, previewed: true, reason: 'day0 blueprints test' });
    expect([403, 422]).toContain(refused.status);

    const before = await admin.api.call('get', '/settings/automation-blueprints/settings');
    const put = await admin.api.call('put', '/settings/automation-blueprints/settings',
      blueprintSettings(true), { 'if-match': `"${before.body.version}"` });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    try {
      const preview = await admin.api.call('post', '/settings/automation-blueprints/previews',
        { blueprint_id: 'telecom-site-delivery', params });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.valid).toBe(true);
      expect(preview.body.rule_count).toBe(4);
      const staged = await db.query(
        'SELECT count(*)::int AS c FROM automation_flows WHERE code LIKE $1', [`${PREFIX}-%`]);
      expect(staged.rows[0].c).toBe(0);

      const applied = await admin.api.call('post', '/settings/automation-blueprints/instances',
        { blueprint_id: 'telecom-site-delivery', params, previewed: true, reason: 'day0 blueprints test' });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      expect(applied.body.status).toBe('disabled');
      expect(applied.body.flows).toHaveLength(4);
      const id = applied.body.id as string;
      let version = applied.body.version as number;

      const enabled = await admin.api.call('post',
        `/settings/automation-blueprints/instances/${id}/activation`,
        { version, reason: 'day0 blueprints test' });
      expect(enabled.status, JSON.stringify(enabled.body)).toBe(200);
      expect(enabled.body.status).toBe('active');
      expect(enabled.body.flows.every((f: { enabled: boolean }) => f.enabled)).toBe(true);
      version = enabled.body.version as number;

      const disabled = await admin.api.call('post',
        `/settings/automation-blueprints/instances/${id}/deactivation`,
        { version, reason: 'day0 blueprints test' });
      expect(disabled.status).toBe(200);
      version = disabled.body.version as number;

      const deleted = await admin.api.call('post',
        `/settings/automation-blueprints/instances/${id}/deletion`,
        { version, reason: 'day0 blueprints test' });
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
      expect(deleted.body.deleted).toBe(true);
      const gone = await db.query(
        'SELECT count(*)::int AS c FROM automation_flows WHERE code LIKE $1', [`${PREFIX}-%`]);
      expect(gone.rows[0].c).toBe(0);
      const audit = await db.query(
        `SELECT count(*)::int AS c FROM audit_log WHERE action IN
         ('sector_blueprint_apply', 'sector_blueprint_enable',
          'sector_blueprint_disable', 'sector_blueprint_delete')`);
      expect(audit.rows[0].c).toBeGreaterThanOrEqual(4);
    } finally {
      const now = await admin.api.call('get', '/settings/automation-blueprints/settings');
      await admin.api.call('put', '/settings/automation-blueprints/settings',
        blueprintSettings(false), { 'if-match': `"${now.body.version}"` });
    }
  });
});
describe('zero-code starters and portfolios default (99978)', () => {
  it('ships the eight one-click starters over the existing engine, portfolios direct', () => {
    expect(ZERO_CODE_STARTERS.rules.map((r) => r.suffix)).toEqual([
      'intake', 'gate-completeness', 'change-impact', 'delay-critical-risk',
      'resource-conflict', 'steering-prep', 'closure-conditions', 'benefits-followup',
    ]);
    const flows = buildBlueprintFlows(ZERO_CODE_STARTERS, {
      instance_code: 'acme-starters', register_key: 'issues', idle_days: 5,
      report_every_hours: 168, audience_module: null, enabled_on_apply: false,
    });
    expect(flows).toHaveLength(8);
    expect(flows[0]!.trigger).toMatchObject({ kind: 'state_changed', to: ['submitted'] });
    expect(flows[7]!.actions[0]).toMatchObject({ type: 'create', register_key: 'issues' });
    expect(ZERO_CODE_STARTERS.description_en).toContain('no programme layer');
  });

  it('portfolios are enabled by default until an admin explicitly turns them off', async () => {
    const saved = await db.query("SELECT value, updated_by FROM settings WHERE key = 'dashboard.portfolio'");
    await db.query("DELETE FROM settings WHERE key = 'dashboard.portfolio'");
    try {
      const res = await admin.api.call('get', '/settings/dashboard/portfolio');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.enabled).toBe(true);
    } finally {
      if (saved.rows[0]) {
        await db.query(
          "INSERT INTO settings (key, value, description, updated_at, updated_by) VALUES ('dashboard.portfolio', $1::jsonb, 'restored by test', now(), $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by",
          [JSON.stringify(saved.rows[0].value), saved.rows[0].updated_by]);
      }
    }
  });
});
