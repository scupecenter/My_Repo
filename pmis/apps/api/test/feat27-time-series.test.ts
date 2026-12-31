import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  chartTier, isPartitionDroppable, monthPartitions, partitionName, rollup,
} from '../src/data-hub/time-series';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312321_feat27_time_series_store.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312321_feat27_time_series_store/migration.sql'),
  'utf8');

describe('FEAT-27 time series store', () => {
  it('monthly partitions with BRIN; ingest ensures the months it touches', () => {
    expect(partitionName('2026-12-31T10:00:00Z')).toBe('ts_points_202612');
    expect(monthPartitions('2026-11-15', '2027-01-02'))
      .toEqual(['ts_points_202611', 'ts_points_202612', 'ts_points_202701']);
    expect(sql).toContain('PARTITION BY RANGE (observed_at)');
    expect(sql).toContain('USING brin (observed_at)');
    expect(sql).toContain('ts_ensure_partition');
  });

  it('hourly and daily roll-ups; bad quality never counts', () => {
    const pts = [
      { seriesCode: 'fuel', subjectRef: 'S1', observedAt: '2026-12-31T10:15:00Z', value: 10 },
      { seriesCode: 'fuel', subjectRef: 'S1', observedAt: '2026-12-31T10:45:00Z', value: 20 },
      { seriesCode: 'fuel', subjectRef: 'S1', observedAt: '2026-12-31T11:05:00Z', value: 99, quality: 'bad' },
    ];
    expect(rollup(pts, 'hourly')).toHaveLength(1);
    expect(rollup(pts, 'daily')[0]).toMatchObject({ count: 2, sum: 30, avg: 15, min: 10, max: 20 });
    expect(sql).toContain('ts_rollup_hourly');
    expect(sql).toContain('ts_rollup_daily');
    expect(sql).toContain('ts_bi_daily_feed');
  });

  it('accept: one-year chart reads daily; old partitions drop on schedule', () => {
    expect(chartTier(365)).toBe('daily');
    expect(chartTier(7)).toBe('hourly');
    expect(isPartitionDroppable('ts_points_202501', '2026-12-31', 400)).toBe(true);
    expect(isPartitionDroppable('ts_points_202612', '2026-12-31', 400)).toBe(false);
    expect(sql).toContain('ts_retention_apply');
    expect(sql).toContain("interval '365 days'");
  });

  it('migration+mirror identical; settings OFF; RLS definer', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'ts_series', 'ts_points', 'telemetry.timeseries', '"enabled":false',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-27 execution proof as sham_app', () => {
  it('ts series save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'telemetry.timeseries'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.ts_series_save($1::jsonb, 'feat27 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-TS-1", "source_kind": "telemetry", "subject_kind": "asset", "unit": "kWh", "retention_days": 400, "state": "active"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-TS-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.ts_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-TS-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.ts_series WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.ts_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-TS-1');
      await expectRefused(() => execDb.query(
        `SELECT public.ts_series_save($1::jsonb, 'feat27 anon')`,
        [JSON.stringify({"code": "EXEC-TS-1", "source_kind": "telemetry", "subject_kind": "asset", "unit": "kWh", "retention_days": 400, "state": "active"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
