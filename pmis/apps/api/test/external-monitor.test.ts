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
const licenseMigration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12432_license_installation_fingerprint', 'migration.sql'), 'utf8');
const licenseMirror = readFileSync(join(root, 'db', 'sql', '12432_license_installation_fingerprint.sql'), 'utf8');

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

  it('migration 12432 (item 19) and its mirror are byte-identical; mismatch refuses new use only', () => {
    expect(licenseMirror).toBe(licenseMigration);
    expect(licenseMigration).toContain("reason := 'installation_fingerprint_mismatch'");
    expect(licenseMigration).toContain('installation_fingerprint');
    expect(licenseMigration).toContain('No kill-key');
  });
});
