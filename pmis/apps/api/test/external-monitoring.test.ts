import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';
import {
  EXTERNAL_MONITOR_DEFAULTS,
  externalMonitorDecision,
  externalMonitorPayload,
  isExternalMonitorUrl,
  normaliseExternalMonitorSettings,
} from '../src/health/external-monitor';

/** ARCH46-21: shipped external (independent-channel) monitoring. Pure decision rules. */
describe('external monitoring (ARCH46-21)', () => {
  it('defaults are off, with threshold, cooldown, escalation and retention', () => {
    expect(EXTERNAL_MONITOR_DEFAULTS.enabled).toBe(false);
    expect(EXTERNAL_MONITOR_DEFAULTS.failure_threshold).toBeGreaterThanOrEqual(1);
    expect(EXTERNAL_MONITOR_DEFAULTS.retention_days).toBeGreaterThanOrEqual(7);
    expect(EXTERNAL_MONITOR_DEFAULTS.escalation_max_repeats).toBeGreaterThanOrEqual(0);
  });

  it('normalises and clamps settings, refusing unknown keys', () => {
    const s = normaliseExternalMonitorSettings({ enabled: true, heartbeat_interval_minutes: 9999, failure_threshold: 0 });
    expect(s.heartbeat_interval_minutes).toBe(60);
    expect(s.failure_threshold).toBe(1);
    expect(() => normaliseExternalMonitorSettings({ nope: 1 })).toThrow();
    expect(() => normaliseExternalMonitorSettings({ enabled: 'yes' })).toThrow();
  });

  it('only https URLs with a host are accepted (the URL is the credential)', () => {
    expect(isExternalMonitorUrl('https://monitor.example/ping/abc')).toBe(true);
    expect(isExternalMonitorUrl('http://monitor.example/ping')).toBe(false);
    expect(isExternalMonitorUrl('https://')).toBe(false);
    expect(isExternalMonitorUrl('not a url')).toBe(false);
    expect(isExternalMonitorUrl('')).toBe(false);
  });

  it('alerts only at the failure threshold, then cools down, escalates, and recovers once', () => {
    const cfg = { ...EXTERNAL_MONITOR_DEFAULTS, enabled: true, failure_threshold: 3, alert_cooldown_minutes: 60, escalation_after_minutes: 60, escalation_repeat_minutes: 240, escalation_max_repeats: 2 };
    const t0 = new Date('2026-12-21T00:00:00Z');
    const base = { consecutive_failures: 0, down_since: null, last_alert_at: null, escalation_count: 0, next_escalation_at: null };
    expect(externalMonitorDecision(cfg, base, false, t0).action).toBe('none');
    expect(externalMonitorDecision(cfg, { ...base, consecutive_failures: 2 }, false, t0).action).toBe('alert');
    const down = { consecutive_failures: 3, down_since: t0.toISOString(), last_alert_at: t0.toISOString(), escalation_count: 0, next_escalation_at: new Date(t0.getTime() + 60 * 60000).toISOString() };
    expect(externalMonitorDecision(cfg, down, false, new Date(t0.getTime() + 10 * 60000)).action).toBe('none');
    expect(externalMonitorDecision(cfg, down, false, new Date(t0.getTime() + 61 * 60000)).action).toBe('escalate');
    expect(externalMonitorDecision(cfg, { ...down, escalation_count: 2 }, false, new Date(t0.getTime() + 600 * 60000)).action).toBe('none');
    expect(externalMonitorDecision(cfg, down, true, t0).action).toBe('recovery');
    expect(externalMonitorDecision(cfg, base, true, t0).action).toBe('none');
    expect(externalMonitorDecision({ ...cfg, enabled: false }, down, false, t0).action).toBe('none');
  });

  it('payload carries status words only, never a URL, secret or error text', () => {
    const p = externalMonitorPayload('alert', { database: 'ok', mail: 'failing' }, 3);
    const text = JSON.stringify(p);
    expect(p.event).toBe('alert');
    expect(text).not.toMatch(/https?:|secret|password|token/i);
    expect(p.checks).toEqual({ database: 'ok', mail: 'failing' });
  });
});

describe('external monitoring doors (12621)', () => {
  let db: PgClient;
  beforeAll(async () => { db = await superDb(); });
  afterAll(async () => { await db.end(); });

  it('is off by default, sealed URLs never leave through the settings door, record/purge are job-only and deduped', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      const cfg = (await db.query(`SELECT external_monitor_cfg() AS j`)).rows[0].j;
      expect(cfg.enabled).toBe(false);
      expect(cfg.failure_threshold).toBe(3);
      expect(cfg.retention_days).toBe(90);
      expect(cfg.has_heartbeat_url).toBe(false);
      expect(JSON.stringify(cfg)).not.toContain('_enc');
      // a signed-in session may not record deliveries or read the sealed URLs
      await db.query('SAVEPOINT ext_direct');
      await expect(db.query(`SELECT external_monitor_record('heartbeat', true, 200, NULL, 5, 0, 'none')`))
        .rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT ext_direct');
      await db.query('SAVEPOINT ext_cfg');
      await expect(db.query(`SELECT external_monitor_cfg_for_job()`)).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT ext_cfg');
      // the signed job records once; the same minute dedupes
      await beginAs(db, null, { via: 'job', jobName: 'external_monitor' });
      const first = (await db.query(
        `SELECT external_monitor_record('heartbeat', false, 503, 'http_status', 12, 3, 'alert') AS j`)).rows[0].j;
      expect(first.recorded).toBe(true);
      const second = (await db.query(
        `SELECT external_monitor_record('heartbeat', false, 503, 'http_status', 12, 3, 'alert') AS j`)).rows[0].j;
      expect(second.recorded).toBe(false);
      const alert = (await db.query(
        `SELECT external_monitor_record('alert', true, 200, NULL, 9, 3, 'alert') AS j`)).rows[0].j;
      expect(alert.state.escalation_count).toBe(0);
      expect(alert.state.next_escalation_at).not.toBeNull();
      // retention purge removes only rows past retention_days
      await db.query(
        `INSERT INTO external_monitor_pings (kind, ok, dedupe_key, at)
         VALUES ('heartbeat', true, 'ext-old-probe', now() - interval '200 days')`);
      const purged = Number((await db.query(`SELECT external_monitor_purge() AS n`)).rows[0].n);
      expect(purged).toBeGreaterThanOrEqual(1);
      const left = (await db.query(
        `SELECT count(*)::int AS n FROM external_monitor_pings WHERE dedupe_key = 'ext-old-probe'`)).rows[0].n;
      expect(left).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
