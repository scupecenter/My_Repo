import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_TEMPLATES, connectorTemplate, evaluateSmokeGate, expiryState,
  healthStatus, templateMissing,
} from '../src/integrations/framework/connector-templates';

/** Points 11-16 (migration 99979): unified activation, templates, smoke gate. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '99979_connector_activation_framework', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '99979_connector_activation_framework.sql'), 'utf8');

describe('connector templates (99979)', () => {
  it('covers Teams, Zoom, Google Meet and Connect with deployment choices', () => {
    for (const key of ['teams', 'zoom', 'google_meet', 'connect']) {
      expect(connectorTemplate(key), key).not.toBeNull();
    }
    expect(connectorTemplate('connect')!.deployment_modes).toContain('embedded');
    expect(connectorTemplate('connect')!.deployment_modes).toContain('self_hosted');
    expect(connectorTemplate('teams')!.scopes.map((s) => s.name)).toEqual([
      'Calendars.ReadWrite', 'OnlineMeetings.ReadWrite.All', 'ChannelMessage.Send',
    ]);
    expect(connectorTemplate('zoom')!.webhook_events).toContain('app_deauthorized');
    expect(connectorTemplate('google_meet')!.secret_fields).toEqual(['client_secret', 'refresh_token']);
  });

  it('templates carry defaults only, never a secret value', () => {
    for (const t of CONNECTOR_TEMPLATES) {
      const text = JSON.stringify(t.config_defaults).toLowerCase();
      expect(text).not.toContain('secret');
      expect(text).not.toContain('token');
    }
  });

  it('missing fields are named, primary secret included', () => {
    const teams = connectorTemplate('teams')!;
    expect(templateMissing(teams, { tenant_id: 't' }, [])).toContain('client_id');
    expect(templateMissing(teams, { tenant_id: 't' }, [])).toContain('client_secret');
    expect(templateMissing(teams, {
      tenant_id: 't', client_id: 'c', organizer_upn: 'o@x', team_id: 'tm',
      channel_id: 'ch', channel: 'General',
    }, ['client_secret'])).toEqual([]);
  });
});

describe('smoke test gate (99979)', () => {
  const teams = connectorTemplate('teams')!;
  const pass = teams.smoke_checks.map((name) => ({ name, ok: true, detail: 'ok' }));

  it('passes only when every required check ran and passed', () => {
    expect(evaluateSmokeGate(teams, pass).ok).toBe(true);
    const missing = evaluateSmokeGate(teams, pass.slice(1));
    expect(missing.ok).toBe(false);
    expect(missing.missing_checks).toContain('settings_complete');
    const failed = evaluateSmokeGate(teams,
      pass.map((c) => (c.name === 'scope:ChannelMessage.Send' ? { ...c, ok: false, detail: '403' } : c)));
    expect(failed.ok).toBe(false);
    expect(failed.failed_checks).toContain('scope:ChannelMessage.Send');
    expect(evaluateSmokeGate(teams, []).ok).toBe(false);
  });
});

describe('expiry and health (99979)', () => {
  it('classifies expiry for advance alerts', () => {
    const now = new Date('2026-12-22T00:00:00Z');
    expect(expiryState(null, now)).toBe('unknown');
    expect(expiryState('2026-12-21T00:00:00Z', now)).toBe('expired');
    expect(expiryState('2027-01-10T00:00:00Z', now)).toBe('expiring_soon');
    expect(expiryState('2027-06-01T00:00:00Z', now)).toBe('ok');
  });

  it('rolls health up from smoke, test, error and expiry', () => {
    const base = { enabled: true, lastTestStatus: null, smokeStatus: null,
      lastErrorAt: null, lastSuccessAt: null, expiry: 'ok' as const };
    expect(healthStatus({ ...base, enabled: false })).toBe('disabled');
    expect(healthStatus({ ...base, smokeStatus: 'failed' })).toBe('failed');
    expect(healthStatus({ ...base, smokeStatus: 'passed' })).toBe('healthy');
    expect(healthStatus({ ...base, expiry: 'expiring_soon' })).toBe('degraded');
    expect(healthStatus(base)).toBe('unknown');
  });
});

describe('migration 99979 contract', () => {
  it('mirror is byte-identical and doors are guarded', () => {
    expect(mirror).toBe(migration);
    for (const door of ['intfw_smoke_record', 'intfw_health_json', 'intfw_subscription_upsert',
      'intfw_expiry_check', 'zoom_deauthorized', 'google_meet_import_upsert',
      'google_meet_oauth_save', 'connect_policies_apply', 'connect_retention_sweep']) {
      expect(migration, door).toContain(door);
    }
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain("'slack', 'zoom', 'google_meet'");
    expect(migration).toContain('connector_maintenance');
    expect(migration).toContain('connect.policies');
    expect(migration).toContain("'admin_save_setting', '/settings/connect/advanced'");
    expect(migration).not.toContain('CREATE OR REPLACE FUNCTION public.admin_set_connect_policies');
  });
});
