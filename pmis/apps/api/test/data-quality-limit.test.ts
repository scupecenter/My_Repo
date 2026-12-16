import { describe, expect, it } from 'vitest';
import { DataQualityService } from '../src/data-quality/data-quality.service';

/**
 * #1339: the report limits rows in SQL. The query carries LIMIT and count(*) OVER, only `max_rows` rows come back to the service, and `count` / `truncated` are read from the
 * window total, not from the number of rows fetched. No database: the DbService is a stub that records the SQL it is given.
 */
const cfg = { enabled: true, checks: ['site_required_empty', 'missing_photos'], required_site_fields: ['latitude', 'address'], max_rows: 2, updated_at: null, updated_by: null, version: 1, can_edit: true };

function build(rowsFor: (sql: string) => unknown[]) {
  const seen: string[] = [];
  const db = {
    tx: {
      $queryRaw: async (q: { sql: string; strings?: readonly string[] }) => {
        const text = q.sql ?? (q.strings ?? []).join('?');
        seen.push(text);
        // Current main also reads the trends/anomaly settings and writes a snapshot after an all-regions run; answer those doors with both features off.
        if (text.includes('data_quality_trends_state')) return [{ r: { freshness_enabled: false } }];
        if (text.includes('data_quality_anomaly_state')) return [{ r: { enabled: false } }];
        if (text.includes('data_quality_snapshot_write') || text.includes('data_quality_threshold_check')) return [];
        if (text.includes('data_quality_state')) return [{ r: cfg }];
        return rowsFor(text);
      },
    },
  };
  const access = { requireRegions: async () => null, requireAdmin: async () => undefined };
  const svc = new DataQualityService(db as never, access as never, {} as never);
  return { svc, seen };
}

describe('data quality report limit (#1339)', () => {
  it('asks the database for the limit and the total, and reads count and truncated from the total', async () => {
    const { svc, seen } = build(() => [
      { site_id: 'a', site_code: 'S1', fields: ['address'], total: 5n },
      { site_id: 'b', site_code: 'S2', fields: ['latitude'], total: 5n },
    ]);
    const r = await svc.report({ check: 'site_required_empty' } as never);
    const sql = seen.find((s) => s.includes('cardinality'))!;
    expect(sql).toMatch(/count\(\*\) OVER \(\)/);
    expect(sql).toMatch(/ORDER BY x\.site_code COLLATE "C", x\.site_id LIMIT/);
    expect(r.checks).toHaveLength(1);
    expect(r.checks[0]).toMatchObject({ check: 'site_required_empty', count: 5, truncated: true });
    expect(r.checks[0]!.rows).toHaveLength(2);
    expect(r.checks[0]!.rows[0]).not.toHaveProperty('total');
  });

  it('is not truncated when the total equals the rows returned, and is empty with no rows', async () => {
    const one = build(() => [{ site_id: 'a', site_code: 'S1', doc_code: 'D', slot_id: 's', total: 1n }]);
    expect((await one.svc.report({ check: 'missing_photos' } as never)).checks[0]).toMatchObject({ count: 1, truncated: false });
    const none = build(() => []);
    expect((await none.svc.report({ check: 'missing_photos' } as never)).checks[0]).toMatchObject({ count: 0, truncated: false, rows: [] });
    expect(none.seen.find((s) => s.includes('photo_rules'))!).toMatch(/ORDER BY x\.site_code COLLATE "C", x\.doc_code, x\.slot_id LIMIT/);
  });
});
