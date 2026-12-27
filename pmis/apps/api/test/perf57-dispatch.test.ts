import { describe, expect, it } from 'vitest';
import { PERF57_OPS, percentile, runPerf57, sanitizeShape } from '../src/perf/perf57/perf57.dispatch';

/** Acceptance: PERF-05 measurement at scale + regression, PERF-07 N+1 limits. */
function fakeStore() {
  const records: Array<Record<string, unknown>> = []; let n = 0;
  return { records, require: () => undefined,
    listRecords: async (item: string, kind?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind)),
    saveRecord: async (input: Record<string, unknown>) => {
      const r = { id: `rec-${++n}`, item_code: input.item, kind: input.kind,
        status: input.status ?? 'open', title: input.title ?? '', payload: input.payload ?? {},
        links: input.links ?? [], owner_id: 'user-1', version: 1,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      records.push(r); return r; } };
}
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false },
  grants: ['admin.settings.view', 'admin.settings.edit'] } as never;
const settings = { minProjects: 1000, minSites: 1000, minSamples: 5,
  regressionRatioPercent: 150, regressionMinDeltaMs: 100,
  bundleRegressionRatioPercent: 110, bundleMinDeltaKb: 50, alertChannels: ['in_app', 'email'],
  nplus1Threshold: 5, maxQueriesPerRequest: 100, maxDbMsPerRequest: 2000, budgetMode: 'warn' };
const run = (op: string, body: Record<string, unknown>, s = settings) =>
  runPerf57(fakeStore() as never, ctx, op, body, s) as Promise<Record<string, unknown>>;

describe('perf57 measure slice', () => {
  it('covers exactly PERF-05 and PERF-07, one operation each', () => {
    expect(PERF57_OPS.map((o) => o.item)).toEqual(['PERF-05', 'PERF-07']);
  });
  it('percentile and shape sanitisation never keep values', () => {
    expect(percentile([10, 20, 30, 40, 100], 95)).toBe(100);
    const shape = sanitizeShape("SELECT * FROM sites WHERE id = 'abc-secret' AND project_id = 42");
    expect(shape).not.toContain('abc-secret'); expect(shape).not.toContain('42');
  });
  it('PERF-05 run below thousands scale is blocked, not proven', async () => {
    const r = await run('measure-run', { surface: 'screen', label: 'dashboard',
      projects: 10, sites: 20, samplesMs: '100,110,120,130,140' });
    expect(r.decision).toBe('run_blocked_not_proven_at_scale');
  });
  it('PERF-05 regression beyond ratio and delta alerts on configured channels', async () => {
    const r = await run('measure-run', { surface: 'api', label: 'GET /projects',
      projects: 5000, sites: 20000, samplesMs: '900,950,1000,1050,1100', baselineP95Ms: 400 });
    expect(r.decision).toBe('regression_alert');
    expect(r.alertChannels).toEqual(['in_app', 'email']);
    const ok = await run('measure-run', { surface: 'db', label: 'sites list',
      projects: 5000, sites: 20000, samplesMs: '100,110,120,130,140', baselineP95Ms: 130, setBaseline: true });
    expect(ok.decision).toBe('within_baseline'); expect(ok.baselineStored).toBe(true);
  });
  it('PERF-05 bundle growth beyond baseline alerts', async () => {
    const r = await run('measure-run', { surface: 'bundle', label: 'web main',
      projects: 5000, sites: 20000, bundleKb: 900, baselineBundleKb: 700 });
    expect(r.decision).toBe('regression_alert');
  });
  it('PERF-07 repeated shape is N+1; warn first, enforce only from settings', async () => {
    const body = { route: 'GET /projects/:id/sites',
      shapes: "SELECT * FROM sites WHERE project_id = 'secret-1'|40|800\nSELECT * FROM users WHERE id = 7|1|5",
      totalQueries: 41, totalDbMs: 805 };
    const warn = await run('nplus1-analysis', body);
    expect(warn.decision).toBe('violation_warned');
    expect(JSON.stringify(warn)).not.toContain('secret-1');
    expect(warn.sensitiveValuesLogged).toBe(false);
    const enforced = await run('nplus1-analysis', body, { ...settings, budgetMode: 'enforce' });
    expect(enforced.decision).toBe('budget_enforced_request_rejected');
    const ok = await run('nplus1-analysis', { route: 'GET /health', shapes: 'SELECT 1|1|2' });
    expect(ok.decision).toBe('within_limits');
  });
  it('PERF-07 query count and db-time limits are violations', async () => {
    const r = await run('nplus1-analysis', { route: 'GET /x', shapes: 'SELECT a|1|3000',
      totalQueries: 500, totalDbMs: 3000 });
    expect((r.violations as Array<{ kind: string }>).map((v) => v.kind))
      .toEqual(expect.arrayContaining(['budget_count', 'budget_db']));
  });
});
