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
