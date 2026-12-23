import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  externalMonitorPayload,
  heartbeatDue,
  parseExternalMonitorConfig,
} from '../src/health/external-monitor.rules';

/** Architecture item 21: settings-activated outbound heartbeat, off by default, payload without secrets. Pure checks, no database, no network. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12433_external_monitor_heartbeat', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '12433_external_monitor_heartbeat.sql'), 'utf8');

describe('external monitor heartbeat (item 21)', () => {
  it('is off by default and only an https URL without credentials activates it', () => {
    expect(parseExternalMonitorConfig(null).enabled).toBe(false);
    expect(parseExternalMonitorConfig({ enabled: true, url: 'https://monitor.example/hb', interval_minutes: 15 }).enabled).toBe(true);
    expect(parseExternalMonitorConfig({ enabled: true, url: 'http://monitor.example/hb' }).enabled).toBe(false);
    expect(parseExternalMonitorConfig({ enabled: true, url: 'https://user:pw@monitor.example/hb' }).enabled).toBe(false);
    expect(parseExternalMonitorConfig({ enabled: false, url: 'https://monitor.example/hb' }).enabled).toBe(false);
  });

  it('bounds interval and timeout', () => {
    const c = parseExternalMonitorConfig({ enabled: true, url: 'https://m.example/', interval_minutes: 0, timeout_ms: 999_999 });
    expect(c.intervalMinutes).toBe(1);
    expect(c.timeoutMs).toBe(30_000);
  });

  it('payload carries status/version/uptime only, never secrets or record data', () => {
    const p = externalMonitorPayload({ status: 'ok', version: '0.15.1', uptimeSeconds: 9 } as never);
    expect(Object.keys(p).sort()).toEqual(['status', 'uptimeSeconds', 'version']);
    expect(externalMonitorPayload({ status: 'weird', version: null, uptimeSeconds: -1 }).status).toBe('degraded');
  });

  it('honours the configured interval', () => {
    const cfg = parseExternalMonitorConfig({ enabled: true, url: 'https://m.example/', interval_minutes: 15 });
    expect(heartbeatDue(cfg, null, 1_000_000)).toBe(true);
    expect(heartbeatDue(cfg, 1_000_000, 1_060_000)).toBe(false);
    expect(heartbeatDue(cfg, 1_000_000, 1_900_000)).toBe(true);
  });

  it('migration 12433 and its db/sql mirror are byte-identical, seeded off', () => {
    expect(mirror).toBe(migration);
    expect(migration).toContain('\'{"enabled": false, "url": "", "interval_minutes": 15, "timeout_ms": 5000}\'::jsonb');
    expect(migration).toContain("'external_monitor'");
    expect(migration).toContain('admin_set_external_monitor_settings');
  });

});

describe('external monitor circuit breaker and dead-letter', () => {
  const svc = readFileSync(join(__dirname, '..', 'src', 'health', 'health-checks.ts'), 'utf8');

  it('the heartbeat is gated and recorded through the one breaker engine (99994), no parallel engine', () => {
    expect(svc).toContain('integration_circuit_allow');
    expect(svc).toContain('integration_circuit_record');
    expect(svc).toContain("'external-monitor'");
    expect(svc).toContain("jobContext('external_monitor')");
  });

  it('an open circuit defers and a failed heartbeat parks a visible dead letter replayed as fresh state', () => {
    expect(svc).toContain('dead_letter external_monitor_heartbeat deferred: circuit open');
    expect(svc).toContain('dead_letter external_monitor_heartbeat parked');
    expect(svc).toContain('next due heartbeat replays fresh state');
    expect(svc).toContain('lastAttemptAtMs');
    expect(svc).toContain('external_monitor_heartbeat_failed');
    expect(svc).toContain('log_system_write');
  });
});

describe('external monitor test ping and degraded status', () => {
  const svc = readFileSync(join(__dirname, '..', 'src', 'health', 'health-checks.ts'), 'utf8');
  const ctl = readFileSync(join(__dirname, '..', 'src', 'settings', 'client-errors-settings.controller.ts'), 'utf8');
  it('an admin can send one test ping from Settings before activation, recorded like a heartbeat', () => {
    expect(svc).toContain('async testPing()');
    expect(svc).toContain('not_configured');
    expect(ctl).toContain("@Post('settings/external-monitor/ping')");
    expect(ctl).toContain('can_edit');
  });
  it('the payload status is degraded when the installed version is unknown, never a blind ok', () => {
    expect(svc).toContain("status: row?.version ? 'ok' : 'degraded'");
    expect(svc).not.toContain("status: 'ok',");
  });
});
