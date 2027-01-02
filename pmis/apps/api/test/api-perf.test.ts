import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import {
  API_PERF_DEFAULTS, PerfBudgetError, RequestPerf, aggregateViolations, instrumentTx,
  mergeApiPerfSettings, percentile, rawQueryFingerprint, routeTemplate, runWithPerf,
  type ApiPerfSettings,
} from '../src/common/api-perf';

const cfg = (over: Partial<ApiPerfSettings> = {}): ApiPerfSettings => ({ ...API_PERF_DEFAULTS, ...over });

describe('api perf measurement core (11987)', () => {
  it('detects a synthetic N+1: the same query shape repeated inside one request', () => {
    const perf = new RequestPerf('GET', '/sites/:id', cfg({ nplus1_threshold: 4 }), true);
    for (let i = 0; i < 5; i++) expect(perf.recordQuery('siteTask.findMany', 2)).toBeNull();
    expect(perf.violations).toHaveLength(1);
    expect(perf.violations[0]).toMatchObject({ kind: 'nplus1', fingerprint: 'siteTask.findMany', occurrences: 4 });
    const sample = perf.finish(200);
    expect(sample.query_count).toBe(5);
    expect(sample.db_ms).toBe(10);
    expect(sample.nplus1_fingerprint).toBe('siteTask.findMany');
    expect(sample.nplus1_count).toBe(5);
  });

  it('a healthy route stays clean: distinct shapes under every budget', () => {
    const perf = new RequestPerf('GET', '/dashboard', cfg(), true);
    perf.recordQuery('site.count', 5);
    perf.recordQuery('task.groupBy', 7);
    perf.recordQuery('raw:0123456789abcdef', 3);
    const sample = perf.finish(200);
    expect(perf.violations).toEqual([]);
    expect(sample).toMatchObject({ query_count: 3, db_ms: 15, nplus1_count: 0, budget_breached: false, status_class: 2 });
    expect(sample.app_ms).toBeGreaterThanOrEqual(0);
  });

  it('budget breach warns by default and throws in enforce mode (count and database time)', () => {
    const warn = new RequestPerf('GET', '/reports', cfg({ budget_max_queries: 2, budget_max_db_ms: 10 }), true);
    expect(warn.recordQuery('a.findMany', 6)).toBeNull();
    expect(warn.recordQuery('b.findMany', 6)).toBeNull();
    expect(warn.violations.map((v) => v.kind)).toEqual(['budget_db']);
    expect(warn.recordQuery('c.findMany', 1)).toBeNull();
    expect(warn.violations.map((v) => v.kind)).toEqual(['budget_db', 'budget_count']);
    expect(warn.finish(200).budget_breached).toBe(true);

    const enforce = new RequestPerf('GET', '/reports', cfg({ budget_mode: 'enforce', budget_max_queries: 2 }), true);
    enforce.recordQuery('a.findMany', 1);
    enforce.recordQuery('b.findMany', 1);
    const breach = enforce.recordQuery('c.findMany', 1);
    expect(breach).toBeInstanceOf(PerfBudgetError);
    expect(breach?.violation).toMatchObject({ kind: 'budget_count', threshold: 2 });
  });

  it('aggregates violations from many requests into one alert per kind, route and fingerprint', () => {
    const mk = (route: string) => {
      const perf = new RequestPerf('GET', route, cfg({ nplus1_threshold: 2 }), false);
      perf.recordQuery('siteTask.findMany', 1);
      perf.recordQuery('siteTask.findMany', 1);
      return perf.violations;
    };
    const aggregated = aggregateViolations([...mk('/sites/:id'), ...mk('/sites/:id'), ...mk('/sites/:id'), ...mk('/tasks/:id')]);
    expect(aggregated).toHaveLength(2);
    expect(aggregated.find((a) => a.route === '/sites/:id')).toMatchObject({ kind: 'nplus1', requests: 3 });
    expect(aggregated.find((a) => a.route === '/tasks/:id')).toMatchObject({ requests: 1 });
  });

  it('keeps only safe labels: route templates without ids or query, fingerprints without values', () => {
    expect(routeTemplate('/api/v1/sites/:id', '/api/v1/sites/12345?token=secret')).toBe('/sites/:id');
    expect(routeTemplate(undefined, '/api/v1/sites/12345/tasks?token=secret#x')).toBe('/sites/:id/tasks');
    expect(routeTemplate(undefined, '/api/v1/users/550e8400-e29b-41d4-a716-446655440000')).toBe('/users/:id');
    const a = rawQueryFingerprint([['SELECT * FROM sites WHERE id = ', ''], 'secret-value-a']);
    const b = rawQueryFingerprint([['SELECT * FROM sites WHERE id = ', ''], 'secret-value-b']);
    expect(a).toBe(b);
    expect(a).toMatch(/^raw:[0-9a-f]{16}$/);
    expect(a).not.toContain('secret');
  });

  it('percentiles and settings merging clamp to the door ranges', () => {
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 50)).toBe(50);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 95)).toBe(100);
    expect(percentile([], 99)).toBeNull();
    const merged = mergeApiPerfSettings({ sample_rate_percent: 500, budget_mode: 'enforce', alert_channels: ['email', 'bogus'], enabled: false });
    expect(merged.sample_rate_percent).toBe(100);
    expect(merged.budget_mode).toBe('enforce');
    expect(merged.alert_channels).toEqual(['email']);
    expect(merged.enabled).toBe(false);
    expect(mergeApiPerfSettings(null)).toEqual(API_PERF_DEFAULTS);
  });

  it('instruments a transaction client lazily: counting starts on await, shapes are model.method', async () => {
    let ran = 0;
    const fakeTx = {
      site: { findMany: async () => { ran++; return [{ id: 1 }]; } },
      $queryRaw: (async () => { ran++; return [{ n: 1 }]; }) as (...args: unknown[]) => Promise<Array<{ n: number }>>,
    };
    const perf = new RequestPerf('GET', '/sites', cfg({ nplus1_threshold: 2 }), true);
    await runWithPerf(perf, async () => {
      const tx = instrumentTx(fakeTx);
      const pending = tx.site.findMany();
      expect(ran).toBe(0);
      await pending;
      await tx.site.findMany();
      await tx.$queryRaw`SELECT 1`;
    });
    expect(ran).toBe(3);
    expect(perf.queries).toBe(3);
    expect(perf.violations.map((v) => v.fingerprint)).toEqual(['site.findMany']);
  });
});

let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const sampleRow = (route: string, total: number, over: Record<string, unknown> = {}) => ({
  method: 'GET', route, status_class: 2, total_ms: total, db_ms: total / 2, app_ms: total / 2,
  query_count: 3, max_query_ms: 5, nplus1_fingerprint: null, nplus1_count: 0,
  budget_breached: false, sampled: true, ...over,
});

describe('api perf doors (11987)', () => {
  it('settings default complete, save validates and keeps omitted fields', async () => {
    const admin = await makeAdmin(db);
    await db.query('BEGIN');
    try {
      const cfgRow = (await db.query(`SELECT perf_cfg() AS j`)).rows[0].j;
      expect(cfgRow).toMatchObject({
        enabled: true, sample_rate_percent: 10, retention_days: 30, budget_mode: 'warn',
        budget_max_queries: 50, nplus1_threshold: 8, alert_channels: ['in_app'],
        regression_enabled: true,
      });
      await beginAs(db, admin.id);
      const saved = (await db.query(
        `SELECT admin_set_perf_settings($1::jsonb, 'perf probe save') AS j`,
        [JSON.stringify({ sample_rate_percent: 25, budget_mode: 'enforce', alert_channels: ['in_app', 'email'] })],
      )).rows[0].j;
      expect(saved.sample_rate_percent).toBe(25);
      expect(saved.budget_mode).toBe('enforce');
      expect(saved.alert_channels).toEqual(['in_app', 'email']);
      expect(saved.retention_days).toBe(30);
      await db.query('SAVEPOINT bad_save');
      await expect(db.query(
        `SELECT admin_set_perf_settings('{"sample_rate_percent": 101}'::jsonb, 'perf probe bad')`,
      )).rejects.toMatchObject({ code: '23514' });
      await db.query('ROLLBACK TO SAVEPOINT bad_save');
      await db.query('SAVEPOINT bad_key');
      await expect(db.query(
        `SELECT admin_set_perf_settings('{"nope": 1}'::jsonb, 'perf probe bad')`,
      )).rejects.toMatchObject({ code: '23514' });
      await db.query('ROLLBACK TO SAVEPOINT bad_key');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the flush door is job-only, skips unsafe labels and aggregates alerts with one notification', async () => {
    await db.query('BEGIN');
    try {
      const payload = JSON.stringify({
        samples: [
          sampleRow('/perf-probe', 120),
          sampleRow('/sites/12345?token=secret', 120),
          sampleRow('/perf-probe', 80, { sampled: false, nplus1_fingerprint: 'siteTask.findMany', nplus1_count: 9 }),
        ],
        violations: [{
          kind: 'nplus1', method: 'GET', route: '/perf-probe', fingerprint: 'siteTask.findMany',
          requests: 2, occurrences: 9, query_count: 12, db_ms: 40, total_ms: 120, threshold: 8,
        }],
      });
      await beginAs(db, null, { via: 'job', jobName: 'log_purge' });
      await db.query('SAVEPOINT wrong_job');
      await expect(db.query(`SELECT perf_record_batch($1::jsonb) AS n`, [payload]))
        .rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK TO SAVEPOINT wrong_job');
      await beginAs(db, null, { via: 'job', jobName: 'api_perf_flush' });
      const first = await db.query(`SELECT perf_record_batch($1::jsonb) AS n`, [payload]);
      expect(first.rows[0].n).toBe(2);
      const second = await db.query(`SELECT perf_record_batch($1::jsonb) AS n`, [payload]);
      expect(second.rows[0].n).toBe(2);
      const alerts = await db.query(
        `SELECT occurrences, notified, status FROM api_perf_alerts WHERE route = '/perf-probe' AND kind = 'nplus1'`,
      );
      expect(alerts.rows).toHaveLength(1);
      expect(alerts.rows[0].occurrences).toBe(4);
      expect(alerts.rows[0].notified).toBe(true);
      const unsafe = await db.query(`SELECT count(*)::int AS n FROM api_perf_samples WHERE route LIKE '%12345%' OR route LIKE '%secret%'`);
      expect(unsafe.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('summary answers per-route p50/p95/p99 and split database time; regression and purge run job-only', async () => {
    const admin = await makeAdmin(db);
    await db.query('BEGIN');
    try {
      for (let total = 10; total <= 100; total += 10) {
        const s = sampleRow('/perf-summary', total);
        await db.query(
          `INSERT INTO api_perf_samples (method, route, status_class, total_ms, db_ms, app_ms, query_count, max_query_ms, sampled)
           VALUES ('GET', '/perf-summary', 2, $1, $2, $3, 3, 5, true)`,
          [s.total_ms, s.db_ms, s.app_ms],
        );
      }
      await beginAs(db, admin.id);
      const summary = (await db.query(`SELECT perf_summary_json(24) AS j`)).rows[0].j;
      const route = (summary.routes as Record<string, unknown>[]).find((r) => r.route === '/perf-summary');
      expect(route).toBeDefined();
      expect(Number(route?.samples)).toBe(10);
      expect(Number(route?.p50_ms)).toBeCloseTo(55, 1);
      expect(Number(route?.p95_ms)).toBeCloseTo(95.5, 1);
      expect(Number(route?.p99_ms)).toBeCloseTo(99.1, 1);
      expect(Number(route?.db_p95_ms)).toBeCloseTo(47.75, 1);
      expect(Number(route?.avg_queries)).toBe(3);

      // regression: baseline p95 100 two hours ago, recent p95 300 now
      await db.query(
        `UPDATE settings SET value = value || '{"regression_min_samples": 5, "alert_min_occurrences": 1}'::jsonb
          WHERE key = 'observability.api_perf'`,
      );
      await db.query(
        `INSERT INTO api_perf_samples (method, route, status_class, total_ms, db_ms, app_ms, query_count, max_query_ms, sampled, at)
         SELECT 'GET', '/perf-regression', 2, 100, 50, 50, 3, 5, true, now() - interval '2 hours' FROM generate_series(1, 10)`,
      );
      await db.query(
        `INSERT INTO api_perf_samples (method, route, status_class, total_ms, db_ms, app_ms, query_count, max_query_ms, sampled, at)
         SELECT 'GET', '/perf-regression', 2, 300, 150, 150, 3, 5, true, now() FROM generate_series(1, 10)`,
      );
      await beginAs(db, null, { via: 'job', jobName: 'api_perf_regression' });
      const raised = await db.query(`SELECT perf_regression_check() AS n`);
      expect(Number(raised.rows[0].n)).toBeGreaterThanOrEqual(1);
      const alert = await db.query(
        `SELECT detail FROM api_perf_alerts WHERE route = '/perf-regression' AND kind = 'regression'`,
      );
      expect(alert.rows).toHaveLength(1);
      expect(Number(alert.rows[0].detail.recent_p95_ms)).toBe(300);
      expect(Number(alert.rows[0].detail.baseline_p95_ms)).toBe(100);

      // purge removes samples past retention only
      await db.query(
        `INSERT INTO api_perf_samples (method, route, status_class, total_ms, db_ms, app_ms, query_count, max_query_ms, sampled, at)
         VALUES ('GET', '/perf-old', 2, 10, 5, 5, 1, 5, true, now() - interval '90 days')`,
      );
      await beginAs(db, null, { via: 'job', jobName: 'api_perf_purge' });
      const purged = await db.query(`SELECT perf_purge() AS n`);
      expect(Number(purged.rows[0].n)).toBeGreaterThanOrEqual(1);
      const old = await db.query(`SELECT count(*)::int AS n FROM api_perf_samples WHERE route = '/perf-old'`);
      expect(old.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
