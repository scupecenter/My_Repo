import { describe, expect, it } from 'vitest';
import { pmoTabAllowed, pmoTotals, pmoTrend, type PortfolioProject, type ProjectStatusSnapshot } from './pmo';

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
