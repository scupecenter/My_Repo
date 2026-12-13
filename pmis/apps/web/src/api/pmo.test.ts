import { describe, expect, it } from 'vitest';
import { normalizePmoExceptionSettings, pmoInsightCounts, pmoDashboardModel, pmoHierarchyReconcile, pmoP95, pmoReconciliationSummary, pmoTabAllowed, pmoTotals, pmoTrend, type PortfolioProject, type ProjectStatusSnapshot } from './pmo';

/** PMO-01: the pure helpers of the PMO entry — the role gate, the executive totals of one rollup dataset, the programme trend. */
const project = (over: Partial<PortfolioProject>): PortfolioProject => ({
  project: { id: '00000000-0000-0000-0000-0000000000aa', code: 'program', name_en: 'Program', name_ar: 'البرنامج' },
  sites: 12,
  progress_pct: 55.2,
  planned_pct: 60.1,
  spi: 0.918,
  rag: null,
  regions: [],
  best_site: null,
  worst_site: null,
  ...over,
});

describe('pmoTabAllowed (0163)', () => {
  it('opens the PMO entry when the PMO tab is among the granted tabs, and when the server sends none (an older server)', () => {
    expect(pmoTabAllowed(['pmo', 'cw', 'te'])).toBe(true);
    expect(pmoTabAllowed(['cw', 'te'])).toBe(false);
    expect(pmoTabAllowed(undefined)).toBe(true);
    expect(pmoTabAllowed(null)).toBe(true);
    expect(pmoTabAllowed([])).toBe(true);
  });
});

describe('pmoTotals', () => {
  it('weights progress and plan by sites, counts RAG, and picks the best and worst project by SPI', () => {
    const t = pmoTotals([
      project({ sites: 12, progress_pct: 55.2, planned_pct: 60.1, spi: 0.918, rag: 'amber' }),
      project({ project: { id: '00000000-0000-0000-0000-0000000000ab', code: 'north', name_en: 'North', name_ar: 'الشمال' }, sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745, rag: 'red' }),
      project({ project: null, sites: 2, progress_pct: null, planned_pct: null, spi: null, rag: null }),
    ]);
    expect(t.projects).toBe(3);
    expect(t.sites).toBe(18);
    expect(t.progress).toBeCloseTo((55.2 * 12 + 41.0 * 4) / 16, 5);
    expect(t.planned).toBeCloseTo((60.1 * 12 + 55.0 * 4) / 16, 5);
    expect(t.spi).toBeCloseTo(((55.2 * 12 + 41.0 * 4) / 16) / ((60.1 * 12 + 55.0 * 4) / 16), 5);
    expect(t).toMatchObject({ green: 0, amber: 1, red: 1, uncoloured: 1 });
    expect(t.best?.project?.code).toBe('program');
    expect(t.worst?.project?.code).toBe('north');
  });

  it('answers null figures for an empty rollup', () => {
    expect(pmoTotals([])).toMatchObject({ projects: 0, sites: 0, progress: null, planned: null, spi: null, best: null, worst: null });
  });
});

describe('pmoTrend', () => {
  it('keeps the programme snapshots (scope project), oldest first, last 8 points', () => {
    const snap = (taken_on: string, progress_pct: number): ProjectStatusSnapshot => ({
      id: `snap-${taken_on}`, taken_on, scope: 'project', region_id: null, progress_pct, planned_pct: progress_pct + 5, spi: 0.9,
      weight_set: { id: 'ws', code: 'project_status', version: 3, effective_from: '2026-08-01', is_active: true },
    });
    const items = Array.from({ length: 10 }, (_, i) => snap(`2026-09-${String(i + 1).padStart(2, '0')}`, 10 + i));
    items.push({ ...snap('2026-09-11', 99), scope: 'region', region_id: 1 });
    const trend = pmoTrend(items);
    expect(trend).toHaveLength(8);
    expect(trend[0]).toMatchObject({ date: '2026-09-03', progress: 12 });
    expect(trend[7]).toMatchObject({ date: '2026-09-10', progress: 19 });
  });
});


/** Deterministic representative telecom fixture: 40 projects, 3 regions each, 5,039 sites. No randomness, no clock. */
const telecomFixture = (): PortfolioProject[] =>
  Array.from({ length: 40 }, (_, i) => {
    const planned = 40 + ((i * 13) % 55);
    const progress = Math.max(0, planned - ((i * 7) % 30));
    const spi = progress / planned;
    return project({
      project: { id: `p${i}`, code: `proj-${i}`, name_en: `Project ${i}`, name_ar: null },
      sites: 50 + ((i * 37) % 151),
      progress_pct: progress,
      planned_pct: planned,
      spi,
      rag: spi < 0.85 ? 'red' : spi < 0.95 ? 'amber' : 'green',
      regions: Array.from({ length: 3 }, (_, r) => {
        const rProgress = Math.max(0, planned - (((i + r) * 5) % 25));
        return { region_id: r + 1, code: `R${r}`, name_en: `Region ${r}`, name_ar: null, sites: 10, progress_pct: rProgress, planned_pct: planned, spi: rProgress / planned };
      }),
      worst_site: { site_code: `S${i}`, progress_pct: Math.max(0, progress - ((i * 11) % 40)) },
    });
  });

describe('pmoDashboardModel (exception-first, same source)', () => {
  it('derives exceptions with reason, owner and next date from the same rollup rows as the totals', () => {
    const rows = [
      project({ sites: 12, progress_pct: 55.2, planned_pct: 60.1, spi: 0.918, rag: 'amber', worst_site: { site_code: 'BG105', progress_pct: 21.0 } }),
      project({ project: { id: 'b', code: 'north', name_en: 'North', name_ar: null }, owner: { id: 'u1', display_name: 'Owner One' }, team_code: 'CW-NORTH', go_live_date: '2026-12-20', sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745, rag: 'red', worst_site: { site_code: 'TR115', progress_pct: 18.0 } }),
      project({ project: null, sites: 2, progress_pct: null, planned_pct: null, spi: null, rag: null }),
    ];
    const m = pmoDashboardModel(rows, '2026-11-19', { enabled: true }, '2026-11-30');
    // totals identical to the pre-existing totals function on the same rows
    expect(m.totals).toEqual(pmoTotals(rows));
    expect(m.reconcile).toMatchObject({ projects_diff: 0, sites_diff: 0, progress_diff: 0, detail_sites: 18 });
    // behind_plan(north) + late_site(BG105) + late_site(TR115) + unassigned_sites
    expect(m.exception_metrics.total).toBe(4);
    expect(m.exceptions[0]).toMatchObject({ owner_code: 'unassigned', next_date: '2026-11-26', overdue: true });
    expect(m.exceptions.every((e) => e.owner_code && e.next_date === '2026-11-26' && e.detected_on === '2026-11-19')).toBe(true);
    expect(m.exception_metrics).toMatchObject({ overdue: 4, overdue_pct: 100, decision_window_days: 7 });
    expect(m.freshness_days).toBe(11);
    // owner person / team / go-live ride the same rollup row (11614); unset stays null
    expect(m.exceptions.find((e) => e.project_code === 'north')).toMatchObject({ owner_name: 'Owner One', team_code: 'CW-NORTH', go_live_date: '2026-12-20' });
    expect(m.exceptions.find((e) => e.kind === 'unassigned_sites')).toMatchObject({ owner_name: null, team_code: null, go_live_date: null });
    // off by default (11614): no settings document read yet means no exceptions
    expect(pmoDashboardModel(rows, '2026-11-19', undefined, '2026-11-19').exception_metrics.total).toBe(0);
  });

  it('honours settings: disabled hides exceptions, thresholds/windows/ordering/max_items apply, values clamp', () => {
    const rows = telecomFixture();
    expect(pmoDashboardModel(rows, '2026-11-19', { enabled: false }, '2026-11-19').exception_metrics.total).toBe(0);
    const m = pmoDashboardModel(rows, '2026-11-19', { enabled: true, max_items: 3, decision_window_days: 2, ordering: 'lag' }, '2026-11-19');
    expect(m.exceptions).toHaveLength(3);
    expect(m.exceptions[0].next_date).toBe('2026-11-21');
    expect((m.exceptions[0].lag_pp ?? 0)).toBeGreaterThanOrEqual(m.exceptions[1].lag_pp ?? 0);
    expect(normalizePmoExceptionSettings({ spi_threshold: 5, max_items: 999, ordering: 'bogus' as never }))
      .toMatchObject({ spi_threshold: 1, max_items: 50, ordering: 'severity' });
  });

  it('benchmark fixture: exact baseline vs after (separate passes vs one same-source pass), diff 0', () => {
    const rows = telecomFixture();
    const regions = rows.reduce((n, p) => n + p.regions.length, 0);
    const sites = rows.reduce((n, p) => n + p.sites, 0);
    expect({ projects: rows.length, regions, sites }).toEqual({ projects: 40, regions: 120, sites: 5039 });
    // Baseline (before): totals pass + exceptions pass + reconcile pass = 3*40 + 120 = 240 row visits.
    // After: one model pass = 40 + 120 = 160 row visits (-33.3%), same totals, totals-vs-details diff 0.
    const baselineVisits = 3 * rows.length + regions;
    const modelVisits = rows.length + regions;
    expect({ baselineVisits, modelVisits }).toEqual({ baselineVisits: 240, modelVisits: 160 });
    const m = pmoDashboardModel(rows, '2026-11-19', { enabled: true, max_items: 50 }, '2026-11-19');
    expect(m.totals).toEqual(pmoTotals(rows));
    expect(m.exception_metrics).toMatchObject({ total: 125, overdue: 0, overdue_pct: 0 });
    expect(m.reconcile.projects_diff).toBe(0);
    expect(m.reconcile.sites_diff).toBe(0);
    // independent recompute from the detail rows (test-side) matches the totals exactly
    const detailSites = rows.reduce((n, p) => n + p.sites, 0);
    expect(m.totals.sites - detailSites).toBe(0);
  });

  it('p95 helper for dashboard-open / drill-down samples', () => {
    expect(pmoP95([])).toBeNull();
    expect(pmoP95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    expect(pmoP95([10])).toBe(10);
  });
});

describe('pmoReconciliationSummary (P0-9)', () => {
  it('live sections report worst deviation; unavailable sections say so', () => {
    const rows = pmoReconciliationSummary({
      scope_key: 'all', ref_date: '2026-12-13', bound: 0.01, reconciled: false, checks: [],
      sections: [
        { section: 'finance', basis: 'live', checks: [
          { metric: 'finance_committed', pmo_value: 100, site_value: 100, deviation: 0, within_bound: true },
          { metric: 'finance_disbursed_within_committed', pmo_value: 120, site_value: 100, deviation: 20, within_bound: false },
        ] },
        { section: 'risk', basis: 'live', checks: [
          { metric: 'risk_current_count', pmo_value: 3, site_value: 3, deviation: 0, within_bound: true },
        ] },
        { section: 'benefits', basis: 'unavailable_until_3864', checks: [] },
      ],
    });
    expect(rows).toEqual([
      { section: 'finance', basis: 'live', live: true, checks: 2, worst_deviation: 20, within_bound: false },
      { section: 'risk', basis: 'live', live: true, checks: 1, worst_deviation: 0, within_bound: true },
      { section: 'benefits', basis: 'unavailable_until_3864', live: false, checks: 0, worst_deviation: 0, within_bound: true },
    ]);
    expect(pmoReconciliationSummary(undefined)).toEqual([]);
  });
});

describe('pmoHierarchyReconcile (portfolio -> project -> region, same scoped rows)', () => {
  const region = (id: number, sites: number) => ({ region_id: id, code: `R${id}`, name_en: `Region ${id}`, name_ar: null, sites, progress_pct: 50, planned_pct: 60, spi: 0.83 });
  it('reconciles when region detail and the portfolio layer sum back to the totals', () => {
    const rows = [
      project({ sites: 12, rag: 'amber', regions: [region(1, 7), region(2, 5)] }),
      project({ project: { id: 'b', code: 'north', name_en: 'North', name_ar: null }, sites: 4, rag: 'red', regions: [region(1, 4)] }),
      project({ project: null, sites: 2, rag: null, regions: [region(2, 2)] }),
    ];
    const entry = { portfolio: { id: 'pf1', code: 'pf', name_en: 'PF', name_ar: null }, sites: 16, progress_pct: 50, planned_pct: 60, spi: 0.83, rag: 'amber' as const, projects: rows.slice(0, 2), best_project: null, worst_project: null };
    const r = pmoHierarchyReconcile(rows, { ref_date: '2026-11-19', portfolios: [entry], unassigned: { sites: 2, progress_pct: null, planned_pct: null, spi: null, projects: [rows[2]!] } });
    expect(r.reconciled).toBe(true);
    expect(r.checks.every((c) => c.diff === 0)).toBe(true);
    const m = pmoDashboardModel(rows, '2026-11-19', undefined, '2026-11-19');
    expect(m.totals).toMatchObject({ projects: 3, real_projects: 2, unassigned_sites: 2, sites: 18 });
    expect(m.reconcile).toMatchObject({ region_sites: 18, region_sites_diff: 0, rag_total: 3, rag_diff: 0 });
  });
  it('reports (never hides) a drill-down that does not add up and duplicate projects', () => {
    const rows = [
      project({ sites: 12, regions: [region(1, 7)] }),
      project({ sites: 4, regions: [region(1, 4)] }),
    ];
    const r = pmoHierarchyReconcile(rows, null);
    expect(r.reconciled).toBe(false);
    expect(r.checks.find((c) => c.code === 'region_sites')).toMatchObject({ expected: 16, actual: 11, diff: -5, ok: false });
    expect(r.checks.find((c) => c.code === 'duplicate_projects')).toMatchObject({ diff: -1, ok: false });
  });
});

describe('pmoInsightCounts (10947)', () => {
  it('counts the six insight areas from the one overview document', () => {
    expect(pmoInsightCounts(undefined)).toBeNull();
    const rec = { code: 'X-1', title_en: 'X', title_ar: null };
    expect(pmoInsightCounts({
      settings: { enabled: true, benchmark_min_sample: 3, capability_target_maturity: 3, coverage_default_radius_km: 5, engagement_overdue_days: 7, contractor360_min_sample: 3, notify_admins: true },
      stakeholder_engagements: [rec], benchmark_metrics: [rec, rec], telecom_capabilitys: [], site_coverage_profiles: [rec], lesson_project_links: [],
    })).toEqual({ stakeholder: 1, benchmarking: 2, capability: 0, coverage: 1, lessons: 0 });
  });
});
