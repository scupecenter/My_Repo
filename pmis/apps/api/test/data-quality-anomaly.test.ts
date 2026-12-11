import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 10522 (C5-9): the Data quality anomaly setting (rolling baseline, per-check sensitivity, maintenance mute), the anomalies table, and
 * the doors data_quality_anomaly_scan / data_quality_anomalies_json / data_quality_anomaly_acknowledge.
 * admin_set_data_quality_anomaly is the only writer (admin.settings edit for all regions, a reason, If-Match, closed lists, one audit row).
 * Snapshots are seeded through the C5-8 door data_quality_snapshot_write (migration 10521, applied before this one).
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
  db.query('SELECT admin_set_data_quality_anomaly($1::jsonb, $2, $3::int) AS j', [JSON.stringify(body), reason, version]);
const body = (over: Record<string, unknown> = {}) => ({
  enabled: true, sensitivity: {}, default_sensitivity: 2.5, notify: false,
  maintenance_until: null, min_history_days: 14, baseline_days: 30, ...over,
});
const snap = (check: string, count: number, date: string) =>
  db.query(`SELECT data_quality_snapshot_write($1, $2, 'general', '', $3::date)`, [check, count, date]);
const scan = (check: string) => db.query('SELECT data_quality_anomaly_scan($1, \'general\', \'\') AS j', [check]);
/** Fourteen flat days of 10, then one latest day: the baseline every scan below shares. latestOffset is how many days ago the latest day is. */
const seedFlat = async (check: string, latest: number, latestOffset = 1) => {
  for (let d = latestOffset + 14; d >= latestOffset + 1; d--) await snap(check, 10, `CURRENT_DATE - ${d}`);
  await db.query(`SELECT data_quality_snapshot_write($1, $2, 'general', '', CURRENT_DATE - ${latestOffset})`, [check, latest]);
};

describe('data quality anomaly settings (10522)', () => {
  it('reads the defaults, saves a valid change with one audit row, and refuses a stale version, a bad sensitivity and a bad mute', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_anomaly_state() AS j')).rows[0].j;
    expect(st.enabled).toBe(false);
    expect(st.default_sensitivity).toBe(2.5);
    expect(st.min_history_days).toBe(14);
    expect(st.baseline_days).toBe(30);
    expect(st.can_edit).toBe(true);
    const saved = (await set(body(), 'open anomaly detection', st.version)).rows[0].j;
    expect(saved.enabled).toBe(true);
    expect(saved.notify).toBe(false);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'data_quality_anomaly_update' AND entity_id = 'data_quality.anomaly'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT a');
    await expect(set(body({ default_sensitivity: 3 }), 'stale', st.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ sensitivity: { missing_photos: 0.1 } }), 'bad sensitivity', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ maintenance_until: 'not-a-date' }), 'bad mute', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set({ ...body(), extra: 1 }, 'unknown key', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});

describe('data quality anomaly scan (10522)', () => {
  it('flags a spike and a collapse, refreshes instead of doubling, and stays silent inside the expected range', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_anomaly_state() AS j')).rows[0].j;
    await set(body({ notify: false }), 'detection on, no notices', st.version);
    // Spike: 30 against a flat 10 (z = 20, critical); a second scan refreshes the same row.
    await seedFlat('missing_photos', 30);
    const spike = (await scan('missing_photos')).rows[0].j;
    expect(spike).toMatchObject({ kind: 'spike', severity: 'critical', count: 30, status: 'open', notified: false });
    expect(spike.z).toBeCloseTo(20, 5);
    expect(spike.expected_low).toBeCloseTo(7.5, 5);
    expect(spike.expected_high).toBeCloseTo(12.5, 5);
    const again = (await scan('missing_photos')).rows[0].j;
    expect(again.id).toBe(spike.id);
    const rows = await db.query(`SELECT count(*)::int AS n FROM data_quality_anomalies WHERE check_key = 'missing_photos' AND kind = 'spike'`);
    expect(rows.rows[0].n).toBe(1);
    // Collapse: 0 against a flat 10 (z = -10, critical).
    await seedFlat('orphan_ids', 0);
    const collapse = (await scan('orphan_ids')).rows[0].j;
    expect(collapse).toMatchObject({ kind: 'collapse', severity: 'critical', count: 0 });
    expect(collapse.z).toBeCloseTo(-10, 5);
    // Warning: 13 against a flat 10 (z = 3, between 2.5 and 5).
    await seedFlat('site_without_contractor', 13);
    expect((await scan('site_without_contractor')).rows[0].j).toMatchObject({ kind: 'spike', severity: 'warning' });
    // Inside the range: 11 against a flat 10 (z = 1) flags nothing.
    await seedFlat('dates_out_of_order', 11);
    expect((await scan('dates_out_of_order')).rows[0].j).toBeNull();
    await db.query('ROLLBACK');
  });

  it('flags a stalled check, stays silent with too little history, and mutes the notice inside the maintenance window', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_anomaly_state() AS j')).rows[0].j;
    await set(body({ notify: true }), 'detection on, notices on', st.version);
    // Stalled: the latest snapshot is 3 days old.
    await seedFlat('dates_out_of_order', 7, 3);
    const stalled = (await scan('dates_out_of_order')).rows[0].j;
    expect(stalled).toMatchObject({ kind: 'stalled', severity: 'warning', count: 7, notified: true });
    expect(stalled.z).toBeNull();
    // Too little history: two days only.
    await snap('site_required_empty', 5, 'CURRENT_DATE - 1');
    await snap('site_required_empty', 5, 'CURRENT_DATE');
    expect((await scan('site_required_empty')).rows[0].j).toBeNull();
    // Muted: a spike inside the maintenance window is recorded muted, not notified.
    await set(body({ notify: true, maintenance_until: '2999-01-01T00:00:00Z' }), 'mute the window', null);
    await seedFlat('missing_photos', 40);
    const muted = (await scan('missing_photos')).rows[0].j;
    expect(muted).toMatchObject({ kind: 'spike', severity: 'critical', status: 'muted', notified: false });
    await db.query('ROLLBACK');
  });

  it('lists the anomalies and acknowledges one (idempotent, audited)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_anomaly_state() AS j')).rows[0].j;
    await set(body({ notify: false }), 'detection on, no notices', st.version);
    await seedFlat('missing_photos', 30);
    const spike = (await scan('missing_photos')).rows[0].j;
    const list = (await db.query(`SELECT data_quality_anomalies_json('missing_photos', NULL, 10) AS j`)).rows[0].j;
    expect(list.counts).toMatchObject({ open: 1 });
    expect(list.items).toHaveLength(1);
    const ack = (await db.query('SELECT data_quality_anomaly_acknowledge($1) AS j', [spike.id])).rows[0].j;
    expect(ack).toMatchObject({ id: spike.id, status: 'acknowledged' });
    const ack2 = (await db.query('SELECT data_quality_anomaly_acknowledge($1) AS j', [spike.id])).rows[0].j;
    expect(ack2.status).toBe('acknowledged');
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'data_quality_anomaly_acknowledged' AND entity_id = $1`, [spike.id]);
    expect(audit.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
  });
});
