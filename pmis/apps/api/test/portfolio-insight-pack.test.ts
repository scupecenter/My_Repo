import { describe, expect, it } from 'vitest';
import { benchmarkRank, capabilityGap, contractor360Score, coverageOverlaps, engagementQuadrant, haversineKm } from '../src/portfolio-insight/portfolio-insight.rules';
describe('portfolio insight pack (10947)', () => {
  it('places stakeholders in influence/interest quadrants', () => {
    expect(engagementQuadrant(5, 4)).toBe('manage_closely');
    expect(engagementQuadrant(5, 1)).toBe('keep_satisfied');
    expect(engagementQuadrant(1, 5)).toBe('keep_informed');
    expect(engagementQuadrant(null, null)).toBe('monitor');
  });
  it('ranks internal benchmarks with median and best gaps', () => {
    const rows = benchmarkRank([{ scopeRef: 'R1', value: 30 }, { scopeRef: 'R2', value: 20 }], false);
    expect(rows[0]).toMatchObject({ scopeRef: 'R2', rank: 1, gapToMedian: -5, gapToBest: 0 });
    expect(rows[1]).toMatchObject({ scopeRef: 'R1', rank: 2, gapToBest: 10 });
  });
  it('computes capability gaps and the contractor 360 score', () => {
    expect(capabilityGap(2, 4)).toBe(2); expect(capabilityGap(4, null)).toBe(0);
    expect(contractor360Score({ qualityTotal: 3, qualityFailed: 1, snagsTotal: 0, snagsOverdue: 0, issuesOpen: 0, contractsActive: 1 })).toBe(86.7);
    expect(contractor360Score({ qualityTotal: 1, qualityFailed: 0, snagsTotal: 0, snagsOverdue: 0, issuesOpen: 0, contractsActive: 1 })).toBeNull();
  });
  it('judges coverage overlap by distance and radius', () => {
    expect(haversineKm({ lat: 32.9, lon: 13.2 }, { lat: 32.9, lon: 13.2 })).toBe(0);
    expect(coverageOverlaps({ lat: 32.9, lon: 13.2, radiusKm: 5 }, { lat: 32.95, lon: 13.2, radiusKm: 5 })).toBe(true);
    expect(coverageOverlaps({ lat: 32.9, lon: 13.2, radiusKm: 1 }, { lat: 33.9, lon: 13.2, radiusKm: 1 })).toBe(false);
  });
});

import { portfolioInsightSaveSchema, portfolioInsightSaveSchemaFor, portfolioInsightSettingsPutSchema } from '../src/portfolio-insight/portfolio-insight.schema';
import { PortfolioInsightService } from '../src/portfolio-insight/portfolio-insight.service';

describe('portfolio insight HTTP surface (10947)', () => {
  it('keeps the seeded settings off by default and refuses unknown keys', () => {
    const doc = { reason: 'keep off', enabled: false, benchmark_min_sample: 3, capability_target_maturity: 3, coverage_default_radius_km: 5, engagement_overdue_days: 7, contractor360_min_sample: 3, notify_admins: true };
    expect(portfolioInsightSettingsPutSchema.parse(doc).enabled).toBe(false);
    expect(() => portfolioInsightSettingsPutSchema.parse({ ...doc, extra: 1 })).toThrow();
    expect(() => portfolioInsightSettingsPutSchema.parse({ ...doc, capability_target_maturity: 6 })).toThrow();
  });
  it('validates a save record at the door', () => {
    expect(portfolioInsightSaveSchema.parse({ reason: 'add stakeholder', code: 'STK-1', title_en: 'Ministry', title_ar: 'الوزارة', influence: 5, interest: 4 }).code).toBe('STK-1');
    expect(() => portfolioInsightSaveSchema.parse({ reason: 'x', code: 'bad code!', title_en: 'T' })).toThrow();
    expect(() => portfolioInsightSaveSchema.parse({ reason: 'add', code: 'STK-1', title_en: 'T', influence: 9 })).toThrow();
  });
  it('refuses a kind record missing its required fields at the door (422, never a database 500)', () => {
    const base = { reason: 'add record', code: 'REC-1', title_en: 'Record' };
    expect(() => portfolioInsightSaveSchemaFor('benchmark_metric').parse(base)).toThrow();
    expect(() => portfolioInsightSaveSchemaFor('benchmark_metric').parse({ ...base, metric_code: 'spi', scope_ref: 'R1', period: '2026-12' })).toThrow();
    expect(portfolioInsightSaveSchemaFor('benchmark_metric').parse({ ...base, metric_code: 'spi', scope_ref: 'R1', period: '2026-12', value: 0.9 }).code).toBe('REC-1');
    expect(() => portfolioInsightSaveSchemaFor('telecom_capability').parse(base)).toThrow();
    expect(() => portfolioInsightSaveSchemaFor('site_coverage_profile').parse(base)).toThrow();
    expect(() => portfolioInsightSaveSchemaFor('lesson_project_link').parse({ ...base, lesson_ref: 'L1' })).toThrow();
    expect(() => portfolioInsightSaveSchemaFor('stakeholder_engagement').parse({ ...base, status: 'assessed' })).toThrow();
    expect(() => portfolioInsightSaveSchemaFor('stakeholder_engagement').parse({ ...base, planned_date: '2026-02-31' })).toThrow();
    expect(portfolioInsightSaveSchemaFor('stakeholder_engagement').parse(base).code).toBe('REC-1');
  });

  const auth = { user: { id: '00000000-0000-4000-8000-000000000001' } } as never;
  const svc = (opts: { view?: boolean; admin?: boolean; rows?: unknown[]; regions?: number[] | null }) => {
    const calls: string[] = [];
    const access = {
      requireModuleView: async () => { calls.push('view'); if (opts.view === false) throw Object.assign(new Error('module_forbidden'), { status: 403 }); },
      requireRegions: async () => { calls.push('regions'); if (opts.view === false) throw Object.assign(new Error('module_forbidden'), { status: 403 }); return opts.regions ?? null; },
      requireDashboardTab: async () => { calls.push('tab'); },
      requireAdmin: async () => { calls.push('admin'); if (opts.admin === false) throw Object.assign(new Error('action_forbidden'), { status: 403 }); },
    };
    const db = { tx: { $queryRaw: async () => opts.rows ?? [{ j: { ok: true } }] } };
    return { s: new PortfolioInsightService(db as never, access as never), calls };
  };

  it('reads need dashboard.view and surface the database not_found gate while off', async () => {
    const off = svc({ rows: [] });
    // the database gate raises not_found while off; the service must not swallow it
    const gated = new PortfolioInsightService(
      { tx: { $queryRaw: async () => { throw Object.assign(new Error('wf:not_found:{}'), { status: 404 }); } } } as never,
      { requireModuleView: async () => undefined, requireRegions: async () => null, requireDashboardTab: async () => undefined, requireAdmin: async () => undefined } as never,
    );
    await expect(gated.overview(auth)).rejects.toThrow('not_found');
    await expect(svc({ view: false }).s.contractor360(auth)).rejects.toThrow('module_forbidden');
    expect(off.calls).toEqual([]);
  });
  it('refuses a region-scoped dashboard.view: insight aggregations span every region', async () => {
    // ProblemException carries the refusal in its code/detail, not in Error.message.
    const refusal = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({
      status: 403,
      code: 'action_forbidden',
      opts: { detail: expect.stringContaining('all regions') },
    });
    await refusal(svc({ regions: [1] }).s.contractor360(auth));
    await refusal(svc({ regions: [1, 5] }).s.coverageLayer(auth));
    await expect(svc({ regions: null }).s.coverageLayer(auth)).resolves.toMatchObject({ ok: true });
  });
  it('on-path reads and writes go through the permission doors', async () => {
    const { s, calls } = svc({ rows: [{ j: { settings: { enabled: true }, version: 2, updated_at: null } }] });
    await expect(s.getSettings(auth)).resolves.toMatchObject({ version: 2 });
    await expect(s.benchmark(auth, 'spi', '2026-12')).resolves.toBeDefined();
    await expect(s.benchmark(auth, undefined, '2026-12')).rejects.toThrow();
    await expect(s.lessons(auth, undefined, undefined)).rejects.toThrow();
    const w = svc({ rows: [{ j: { id: 'x', version: 1 } }] });
    await expect(w.s.save(auth, 'benchmark_metric', { reason: 'add benchmark', code: 'BM-1', title_en: 'SPI' })).rejects.toThrow();
    await expect(w.s.save(auth, 'stakeholder_engagement', { reason: 'add stakeholder', code: 'STK-1', title_en: 'Ministry' })).resolves.toMatchObject({ version: 1 });
    await expect(w.s.save(auth, 'nope', { reason: 'add stakeholder', code: 'STK-1', title_en: 'Ministry' })).rejects.toThrow();
    await expect(svc({ admin: false }).s.putSettings(auth, '"1"', { reason: 'enable insight', enabled: true })).rejects.toThrow('action_forbidden');
    expect(calls).toContain('view');
    expect(w.calls).toContain('admin');
  });
});
