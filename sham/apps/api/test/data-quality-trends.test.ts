import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 10521 (C5-8): the Data quality trends setting (freshness + thresholds + snapshots), the snapshot and alert tables, and the doors
 * data_quality_snapshot_write / data_quality_trend_series / data_quality_threshold_check / data_quality_alerts_json / data_quality_snapshot_prune.
 * admin_set_data_quality_trends is the only writer (admin.settings edit for all regions, a reason, If-Match, closed lists, one audit row).
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const set = (body: unknown, reason: string, version: number | null) =>
  db.query('SELECT admin_set_data_quality_trends($1::jsonb, $2, $3::int) AS j', [JSON.stringify(body), reason, version]);
const body = (over: Record<string, unknown> = {}) => ({
  freshness_enabled: true, freshness_default_days: 30, freshness_days: { risk: 45 }, thresholds: { missing_photos: 5 },
  threshold_warn_pct: 80, summary_frequency: 'weekly', threshold_notify: false, snapshot_retention_days: 365,
  pmo_register_keys: ['risk'], maintenance_mute_until: null, ...over,
});
const snap = (check: string, count: number, scope = 'general', register = '', date: string | null = null) =>
  db.query('SELECT data_quality_snapshot_write($1, $2, $3, $4, $5::date)', [check, count, scope, register, date]);
const series = (check: string, scope = 'general', register = '') =>
  db.query('SELECT data_quality_trend_series($1, $2, $3, NULL::date, NULL::date) AS j', [check, scope, register]);
const threshold = (check: string, count: number, scope = 'general', register = '') =>
  db.query('SELECT data_quality_threshold_check($1, $2, $3, $4) AS j', [check, count, scope, register]);

describe('data quality trends settings (10521)', () => {
  it('reads the defaults, saves a valid change with one audit row, and refuses a stale version, an unknown threshold check and a bad freshness value', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_trends_state() AS j')).rows[0].j;
    expect(st.freshness_enabled).toBe(false);
    expect(st.freshness_default_days).toBe(30);
    expect(st.threshold_warn_pct).toBe(80);
    expect(st.summary_frequency).toBe('weekly');
    expect(st.can_edit).toBe(true);
    const saved = (await set(body(), 'open the freshness check', st.version)).rows[0].j;
    expect(saved.freshness_enabled).toBe(true);
    expect(saved.freshness_days).toEqual({ risk: 45 });
    expect(saved.thresholds).toEqual({ missing_photos: 5 });
    expect(saved.pmo_register_keys).toEqual(['risk']);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'data_quality_trends_update' AND entity_id = 'data_quality.trends'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT a');
    await expect(set(body({ freshness_default_days: 31 }), 'stale', st.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ thresholds: { not_a_check: 5 } }), 'bad check', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ freshness_days: { risk: 0 } }), 'bad days', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ maintenance_mute_until: 'not-a-date' }), 'bad mute', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set({ ...body(), extra: 1 }, 'unknown key', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});

describe('data quality snapshots and thresholds (10521)', () => {
  it('writes one snapshot row per check per day, returns the ordered series, and evaluates warning then critical once per day', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_trends_state() AS j')).rows[0].j;
    await set(body({ thresholds: { missing_photos: 10 }, threshold_notify: false }), 'thresholds for the test', st.version);
    // Two writes on the same day are one row (the second overwrites).
    await snap('missing_photos', 3);
    await snap('missing_photos', 4);
    const rows = await db.query(`SELECT count(*)::int AS n FROM data_quality_snapshots WHERE check_key = 'missing_photos' AND snapshot_date = CURRENT_DATE`);
    expect(rows.rows[0].n).toBe(1);
    // A seeded older day makes the series ordered.
    await db.query(`SELECT data_quality_snapshot_write('missing_photos', 2, 'general', '', CURRENT_DATE - 1)`);
    const s = (await series('missing_photos')).rows[0].j;
    expect(s).toEqual([{ date: expect.any(String), count: 2 }, { date: expect.any(String), count: 4 }]);
    expect(s[0].date < s[1].date).toBe(true);
    // Below 80% of 10: no alert.
    expect((await threshold('missing_photos', 7)).rows[0].j).toBeNull();
    // At 80%: warning, one row; a second evaluation the same day writes nothing more.
    const warn = (await threshold('missing_photos', 8)).rows[0].j;
    expect(warn).toMatchObject({ severity: 'warning', notified: false, muted: false });
    expect((await threshold('missing_photos', 9)).rows[0].j).toMatchObject({ severity: 'warning', notified: false });
    const warns = await db.query(`SELECT count(*)::int AS n FROM data_quality_alerts WHERE check_key = 'missing_photos' AND severity = 'warning' AND counted_at::date = CURRENT_DATE`);
    expect(warns.rows[0].n).toBe(1);
    // At the breach: critical, one row.
    const crit = (await threshold('missing_photos', 10)).rows[0].j;
    expect(crit).toMatchObject({ severity: 'critical', notified: false, muted: false });
    const alerts = (await db.query(`SELECT data_quality_alerts_json('missing_photos', 10) AS j`)).rows[0].j;
    expect(alerts.counts).toMatchObject({ warning: 1, critical: 1 });
    expect(alerts.items).toHaveLength(2);
    await db.query('ROLLBACK');
  });

  it('mutes alerts inside the maintenance window and prunes old snapshots with a weekly rollup', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_trends_state() AS j')).rows[0].j;
    await set(body({ thresholds: { orphan_ids: 2 }, maintenance_mute_until: '2999-01-01T00:00:00Z' }), 'mute the window', st.version);
    const muted = (await threshold('orphan_ids', 5)).rows[0].j;
    expect(muted).toMatchObject({ severity: 'critical', notified: false, muted: true });
    const row = await db.query(`SELECT muted, notified FROM data_quality_alerts WHERE check_key = 'orphan_ids' AND counted_at::date = CURRENT_DATE`);
    expect(row.rows[0]).toEqual({ muted: true, notified: false });
    // Three days in the same old week (Monday, Tuesday, Wednesday of the week of today-100, so the week never straddles a boundary): the prune
    // keeps the latest, and deletes what is older than the retention.
    await db.query(`SELECT data_quality_snapshot_write('orphan_ids', 1, 'general', '', (date_trunc('week', CURRENT_DATE - 100)::date))`);
    await db.query(`SELECT data_quality_snapshot_write('orphan_ids', 2, 'general', '', (date_trunc('week', CURRENT_DATE - 100)::date) + 1)`);
    await db.query(`SELECT data_quality_snapshot_write('orphan_ids', 3, 'general', '', (date_trunc('week', CURRENT_DATE - 100)::date) + 2)`);
    await db.query(`SELECT data_quality_snapshot_write('orphan_ids', 9, 'general', '', CURRENT_DATE - 400)`);
    const pruned = (await db.query('SELECT data_quality_snapshot_prune() AS j')).rows[0].j;
    expect(pruned.rolled_up).toBe(2);
    expect(pruned.deleted).toBe(1);
    const kept = await db.query(`SELECT count(*)::int AS n FROM data_quality_snapshots WHERE check_key = 'orphan_ids' AND snapshot_date < CURRENT_DATE - 90`);
    expect(kept.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
  });
});
