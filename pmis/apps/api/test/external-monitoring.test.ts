import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';
import {
  EXTERNAL_MONITOR_DEFAULTS,
  EXTERNAL_MONITOR_MAX_ATTEMPTS,
  externalMonitorDecision,
  externalMonitorDeliveryState,
  externalMonitorRetryable,
  externalMonitorPayload,
  externalMonitorRetryDelayMs,
  isExternalMonitorUrl,
  normaliseExternalMonitorSettings,
} from '../src/health/external-monitor';
import { ExternalMonitorService } from '../src/integrations/external-monitor.service';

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
    // a dead-lettered alert never folded last_alert_at: the next cycle re-alerts
    expect(externalMonitorDecision(cfg, { ...down, consecutive_failures: 4, last_alert_at: null, next_escalation_at: null }, false, t0).action).toBe('alert');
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
      await db.query('SAVEPOINT ext_audit');
      await expect(db.query(`SELECT external_monitor_test_audit()`)).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT ext_audit');
      // the signed job records once; the same minute dedupes
      await beginAs(db, null, { via: 'job', jobName: 'external_monitor' });
      const first = (await db.query(
        `SELECT external_monitor_record('heartbeat', false, 503, 'http_status', 12, 3, 'none', 3, 'dead_letter', false) AS j`)).rows[0].j;
      expect(first.recorded).toBe(true);
      expect(first.state.consecutive_failures).toBe(3);
      const second = (await db.query(
        `SELECT external_monitor_record('heartbeat', false, 503, 'http_status', 12, 3, 'none', 3, 'dead_letter', false) AS j`)).rows[0].j;
      expect(second.recorded).toBe(false);
      // retry_pending never folds state; the final attempt folds once
      const pending = (await db.query(
        `SELECT external_monitor_record('heartbeat', false, 503, 'http_status', 12, 99, 'none', 1, 'retry_pending', false, 'probe:retry:1') AS j`)).rows[0].j;
      expect(pending.state.consecutive_failures).toBe(3);
      // delivered transport during a health failure is delivered, not dead-letter, and still folds the failure
      const deliveredDown = (await db.query(
        `SELECT external_monitor_record('heartbeat', true, 200, NULL, 9, 4, 'none', 2, 'delivered', false, 'probe:retry:2') AS j`)).rows[0].j;
      expect(deliveredDown.state.consecutive_failures).toBe(4);
      expect(deliveredDown.state.down_since).not.toBeNull();
      // per-target test dedupe keys: heartbeat and alert tests in one minute both record
      const testA = (await db.query(
        `SELECT external_monitor_record('test', true, 200, NULL, 5, 0, 'none', 1, 'delivered', NULL, 'test:heartbeat:probe-a:1') AS j`)).rows[0].j;
      const testB = (await db.query(
        `SELECT external_monitor_record('test', false, 400, 'http_status', 5, 0, 'none', 1, 'dead_letter', NULL, 'test:alert:probe-b:1') AS j`)).rows[0].j;
      expect(testA.recorded).toBe(true);
      expect(testB.recorded).toBe(true);
      // alert-only mode folds health without faking a heartbeat delivery
      const notConfigured = (await db.query(
        `SELECT external_monitor_record('heartbeat', true, NULL, 'no_heartbeat', 0, 0, 'none', 1, 'not_configured', true, 'probe:not-configured') AS j`)).rows[0].j;
      expect(notConfigured.state.consecutive_failures).toBe(0);
      const alert = (await db.query(
        `SELECT external_monitor_record('alert', true, 200, NULL, 9, 3, 'alert') AS j`)).rows[0].j;
      expect(alert.state.escalation_count).toBe(0);
      expect(alert.state.next_escalation_at).not.toBeNull();
      // a dead-lettered escalate/recovery folds nothing: it is retried, not silent
      const deadEsc = (await db.query(
        `SELECT external_monitor_record('escalate', false, 503, 'http_status', 9, 4, 'escalate', 3, 'dead_letter', NULL, 'probe:dead-esc') AS j`)).rows[0].j;
      expect(deadEsc.state.escalation_count).toBe(0);
      const deadRec = (await db.query(
        `SELECT external_monitor_record('recovery', false, 503, 'http_status', 9, 0, 'recovery', 3, 'dead_letter', NULL, 'probe:dead-rec') AS j`)).rows[0].j;
      expect(deadRec.state.down_since).not.toBeNull();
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


describe('external monitoring completion (item 13): retry, dead-letter, zero-secret payload, loud audit', () => {
  it('retry policy: transient failures retry to 3 attempts, then dead-letter; 4xx dead-letters at once', () => {
    expect(EXTERNAL_MONITOR_MAX_ATTEMPTS).toBe(3);
    expect(externalMonitorRetryable(null, 'unreachable')).toBe(true);
    expect(externalMonitorRetryable(429, 'http_status')).toBe(true);
    expect(externalMonitorRetryable(503, 'http_status')).toBe(true);
    expect(externalMonitorRetryable(408, 'http_status')).toBe(true);
    expect(externalMonitorRetryable(400, 'http_status')).toBe(false);
    expect(externalMonitorRetryDelayMs(1)).toBe(250);
    expect(externalMonitorRetryDelayMs(1, 5)).toBe(5000);
    expect(externalMonitorRetryDelayMs(2, 86400)).toBe(60000);
    expect(externalMonitorRetryable(null, 'url_refused')).toBe(false);
    expect(externalMonitorDeliveryState(true, 1, 200, null)).toBe('delivered');
    expect(externalMonitorDeliveryState(false, 1, 503, 'http_status')).toBe('retry_pending');
    expect(externalMonitorDeliveryState(false, 2, null, 'unreachable')).toBe('retry_pending');
    expect(externalMonitorDeliveryState(false, 3, 503, 'http_status')).toBe('dead_letter');
    expect(externalMonitorDeliveryState(false, 1, 400, 'http_status')).toBe('dead_letter');
  });

  it('payload provably carries zero secrets: non-allow-listed keys and values are dropped', () => {
    const p = externalMonitorPayload('alert', {
      database: 'ok',
      storage: 'https://monitor.example/ping/secret-token',
      mail: 'Bearer abc123',
      heartbeat_url: 'https://monitor.example/ping/secret-token',
      error: 'password=hunter2',
    } as Record<string, string>, 3);
    expect(p.checks).toEqual({ database: 'ok' });
    const text = JSON.stringify(p);
    expect(text).not.toMatch(/https?:|secret|password|token|bearer|hunter2/i);
    expect(Object.keys(p).sort()).toEqual(['at', 'checks', 'consecutive_failures', 'event', 'status']);
    expect(externalMonitorPayload('heartbeat', {}, Number.NaN).consecutive_failures).toBe(0);
  });

  it('service retries, dead-letters a missing target, and never swallows record/audit failures', () => {
    const svc = readFileSync(join(__dirname, '../src/integrations/external-monitor.service.ts'), 'utf8');
    expect(svc).toContain('postWithRetry');
    expect(svc).toContain('EXTERNAL_MONITOR_MAX_ATTEMPTS');
    expect(svc).toContain("'dead_letter'");
    expect(svc).toContain('no_target');
    expect(svc).not.toContain('catch(() => undefined)');
    expect(svc).not.toMatch(/log\.(warn|error)\([^)]*url/i);
    const migration = readFileSync(join(__dirname, '../prisma/migrations/202701021411_external_monitoring/migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '../../../db/sql/202701021411_external_monitoring.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain("delivery_state IN ('delivered', 'retry_pending', 'dead_letter', 'not_configured')");
    expect(migration).toContain('external_monitor_test_audit');
    expect(svc).toContain("from './pinned-https'");
    expect(svc).not.toContain("from './outbound.service'");
    expect(migration).toContain('attempt integer NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 3)');
    // Audit shares the save transaction: failure rolls the save back.
    expect(migration).toContain('log_audit_write');
    expect(migration).toContain('whole save rolls back');
    expect(migration).not.toMatch(/log_audit_write[\s\S]{0,400}EXCEPTION/);
    const openapi = readFileSync(join(__dirname, '../../../contracts/openapi.yaml'), 'utf8');
    expect(openapi).toContain('ExternalMonitorSettings:');
    expect(openapi).toContain('dead_letter_count');
    expect(openapi).toContain('not_configured');
    expect(openapi).toContain('zero secrets');
    const schema = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'api', 'schema.d.ts'), 'utf8');
    expect(schema).toContain('ExternalMonitorDelivery:');
    expect(schema).toContain('"dead_letter"');
    for (const lang of ['en', 'ar']) {
      const i18n = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'i18n', `${lang}.json`), 'utf8');
      expect(i18n, lang).toContain('ext_delivery_dead_letter');
      expect(i18n, lang).toContain('ext_retry_note');
      expect(i18n, lang).toContain('ext_delivery_not_configured');
    }
  });

  it('test send actually retries transient failures, records every attempt, and dead-letters a 4xx at once', async () => {
    const records: unknown[] = [];
    const db = {
      rows: async (sql: { strings?: string[] }) => {
        const text = (sql.strings ?? []).join(' ');
        if (text.includes('external_monitor_test_audit')) return [{ j: { ok: true } }];
        return [{ j: { timeout_ms: 1000, heartbeat_url_enc: 'sealed', alert_url_enc: null } }];
      },
      jobRows: async (_job: string, sql: unknown) => { records.push(sql); return [{ j: { recorded: true } }]; },
    };
    const svc = new ExternalMonitorService(db as never, {} as never, {} as never);
    const internals = svc as unknown as {
      unseal: (enc: unknown) => string | null;
      post: () => Promise<{ ok: boolean; status: number; error: string | null; latency: number }>;
    };
    internals.unseal = (enc) => (enc ? 'https://monitor.example/ping' : null);
    const outcomes = [
      { ok: false, status: 503, error: 'http_status', latency: 1 },
      { ok: false, status: 429, error: 'http_status', latency: 1 },
      { ok: true, status: 200, error: null, latency: 1 },
    ];
    internals.post = async () => outcomes.shift() as never;
    const retried = await svc.test() as { results: Record<string, { attempts: number; delivery_state: string }> };
    expect(retried.results.heartbeat?.attempts).toBe(3);
    expect(retried.results.heartbeat?.delivery_state).toBe('delivered');
    expect(records).toHaveLength(3);
    // the one-test-per-minute guard refuses an immediate second send
    await expect(svc.test()).rejects.toMatchObject({ code: 'rate_limited' });
    (svc as unknown as { lastTestAt: number }).lastTestAt = 0;
    records.length = 0;
    internals.post = async () => ({ ok: false, status: 400, error: 'http_status', latency: 1 });
    const refused = await svc.test() as { results: Record<string, { attempts: number; delivery_state: string }> };
    expect(refused.results.heartbeat?.attempts).toBe(1);
    expect(refused.results.heartbeat?.delivery_state).toBe('dead_letter');
    expect(records).toHaveLength(1);
  });
});
