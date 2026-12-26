import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { joinRuns } from '../src/reports/report-join';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Contract 0.15.10810: join between two sources, matched in memory over rows each side read under the caller's own access. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); });

const run = (title: string, cols: string[], rows: Record<string, unknown>[], truncated = false) => ({
  key: 'k', title_en: title, title_ar: title, as_of: '2026-11-28T10:00:00.000Z', freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, owning_unit: null, custody_holder: null, group_by: 'state' },
  columns: cols.map((c) => ({ code: c, label_en: c, label_ar: c, kind: c === 'n' ? 'number' : 'text' })), rows, truncated, groups: [], totals: { count: rows.length, sums: {} }, chart: { type: 'bar', series: [] },
}) as never;

describe('report join', () => {
  const left = run('L', ['site_code', 'state'], [{ site_code: 'A1', state: 'open' }, { site_code: 'b2', state: 'open' }, { site_code: 'C3', state: 'done' }]);
  const right = run('R', ['site_code', 'n'], [{ site_code: 'a1', n: 5 }, { site_code: ' B2 ', n: 2 }, { site_code: 'B2', n: 3 }]);
  it('matches ignoring case and spaces, keeps unmatched left rows for left, multiplies on several matches, and prefixes right columns', () => {
    const out = joinRuns(left, right, { source: 'src_x', left: 'site_code', right: 'site_code', type: 'left' }, 100)!;
    expect(out.columns.map((c) => c.code)).toEqual(['site_code', 'state', 'r_site_code', 'r_n']);
    expect(out.rows.map((r) => [r.site_code, r.r_n])).toEqual([['A1', 5], ['b2', 2], ['b2', 3], ['C3', null]]);
    expect(out.totals.count).toBe(4);
    expect(out.totals.sums.r_n).toBe(10);
  });
  it('inner keeps matches only; the row limit truncates; a missing key column gives null', () => {
    const inner = joinRuns(left, right, { source: 'src_x', left: 'site_code', right: 'site_code', type: 'inner' }, 100)!;
    expect(inner.rows).toHaveLength(3);
    const cut = joinRuns(left, right, { source: 'src_x', left: 'site_code', right: 'site_code', type: 'left' }, 2)!;
    expect(cut.rows).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    expect(joinRuns(left, right, { source: 'src_x', left: 'nope', right: 'site_code', type: 'left' }, 100)).toBeNull();
  });
  it('the run route refuses a join with itself, with the ranking and with a bad shape', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const j = (o: Record<string, unknown>) => api.call('post', '/reports/ready/procurement_status/run', { join: { left: 'site_code', right: 'site_code', ...o } });
    expect((await j({ source: 'procurement_status' })).status).toBe(422);
    expect((await j({ source: 'contractor_ranking' })).status).toBe(422);
    expect((await j({ source: 'Bad Key' })).status).toBe(422);
    expect((await j({ source: 'src_no_such_register' })).status).toBe(422);
  });
});
