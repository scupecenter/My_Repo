import { screen } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';

/** SL-7: the affected-preview of the forecast window and the shared curve points (hooks mocked, no server). */
const h = vi.hoisted(() => ({
  snaps: { isPending: false, isError: false, data: { items: [] as unknown[] } } as Record<string, unknown>,
  source: 'snapshots' as string | undefined,
  computed: undefined as undefined | { points: { date: string; progress_pct: number; planned_pct: number }[] },
}));
vi.mock('@/api/dashboard', () => ({ useProjectStatusSnapshots: () => h.snaps }));
vi.mock('@/api/dashboardSettings', () => ({
  useForecastMethod: () => ({ data: { method: 'mean' } }),
  useCurveSource: () => ({ data: { source: h.source } }),
  useProgressCurve: () => ({ data: h.computed }),
}));
import { ForecastImpact } from './ForecastImpact';
import { useCurvePoints } from '@/lib/useCurvePoints';

const snap = (taken_on: string, progress_pct: number | null, scope = 'project') => ({ taken_on, progress_pct, planned_pct: null, scope });
// Fast early weeks, then slow: a short window forecasts a later date than a long one.
const series = [snap('2026-01-05', 10), snap('2026-01-12', 30), snap('2026-01-19', 50), snap('2026-01-26', 52), snap('2026-02-02', 54)];

beforeEach(() => { h.source = 'snapshots'; h.computed = undefined; h.snaps = { isPending: false, isError: false, data: { items: series } }; });

describe('useCurvePoints', () => {
  it('uses the saved snapshots, leaves region rows out and keeps a missing figure as null', () => {
    const items = [...series, snap('2026-02-09', 99, 'region'), snap('2026-02-16', null)];
    const { result } = renderHook(() => useCurvePoints({ items } as never));
    expect(result.current.map((p) => p.date)).toEqual(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26', '2026-02-02', '2026-02-16']);
    expect(result.current[5].actual).toBeNull();
  });
  it('uses the task curve when the source is tasks and it has points, else falls back to the snapshots', () => {
    h.source = 'tasks';
    h.computed = { points: [{ date: '2026-03-01', progress_pct: 40, planned_pct: 45 }] };
    expect(renderHook(() => useCurvePoints({ items: series } as never)).result.current).toEqual([{ date: '2026-03-01', actual: 40, planned: 45 }]);
    h.computed = { points: [] };
    expect(renderHook(() => useCurvePoints({ items: series } as never)).result.current).toHaveLength(5);
    h.source = 'snapshots';
    h.computed = { points: [{ date: '2026-03-01', progress_pct: 40, planned_pct: 45 }] };
    expect(renderHook(() => useCurvePoints({ items: series } as never)).result.current).toHaveLength(5);
  });
  it('gives an empty list when there is no data at all', () => {
    expect(renderHook(() => useCurvePoints(undefined)).result.current).toEqual([]);
  });
});

describe('ForecastImpact', () => {
  it('shows the date with the saved and the proposed weeks and the difference in days', async () => {
    renderApp(<ForecastImpact saved={2} proposed={4} />);
    expect(await screen.findByTestId('impact-forecast-now')).toHaveTextContent(/2 weeks/);
    expect(screen.getByTestId('impact-forecast-after')).toHaveTextContent(/4 weeks/);
    expect(screen.getByTestId('impact-forecast-diff')).toHaveTextContent(/[+-]?\d+ days/);
  });
  it('shows no difference when the saved and the proposed weeks are the same', async () => {
    renderApp(<ForecastImpact saved={4} proposed={4} />);
    expect(await screen.findByTestId('impact-forecast-diff')).toHaveTextContent(/\b0 days/);
  });
  it('says there is no forecast and no difference when the curve has no points', async () => {
    h.snaps = { isPending: false, isError: false, data: { items: [] } };
    renderApp(<ForecastImpact saved={2} proposed={6} />);
    expect(await screen.findByTestId('impact-forecast-now')).toHaveTextContent(/no forecast yet/);
    expect(screen.queryByTestId('impact-forecast-diff')).toBeNull();
  });
  it('shows a loading line while the snapshots load and an unavailable line when they fail', async () => {
    h.snaps = { isPending: true, isError: false, data: undefined };
    const a = renderApp(<ForecastImpact saved={2} proposed={6} />);
    expect(await screen.findByTestId('impact-loading')).toBeInTheDocument();
    a.unmount();
    h.snaps = { isPending: false, isError: true, data: undefined };
    renderApp(<ForecastImpact saved={2} proposed={6} />);
    expect(await screen.findByTestId('impact-unavailable')).toBeInTheDocument();
  });
});
