import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { tabRows, orderedVisible } from './dashboardLayout';
import { OpsBaselineVarianceCard } from './dashboardBaselineVariance';

const hook = vi.hoisted(() => vi.fn());
vi.mock('@/api/dashboard', () => ({ useDashboardBaselineVariance: hook }));
const base = { id: 'b1', version: 1, label: 'Plan 1', approved_at: '2026-01-01T00:00:00Z', captured_at: '2026-01-01T00:00:00Z', source: 'approval' };
const data = {
  baseline: base, versions: [base, { ...base, id: 'b2', version: 2 }],
  groups: [{ group_key: '1', name: 'Tripoli', name_ar: 'طرابلس', units: 2, achieved: 1, on_time: 0, overdue_open: 1,
    milestones: [{ milestone_code: 'MS1', units: 2, achieved: 1, on_time: 0, overdue_open: 1, avg_variance_wd: 2, max_overdue_wd: 5 }] }],
  drilldown: { total: 1, items: [{ site_id: 'site1', site_code: 'TR001', baseline_date: '2026-01-01', overdue_wd: 5 }] },
};
beforeEach(() => { hook.mockReset(); hook.mockReturnValue({ data, isLoading: false, isError: false }); });
describe('R2-2 complete card', () => {
  it('shows one version, lets the user pick another, and drills into overdue sites', () => {
    renderApp(<OpsBaselineVarianceCard q={{ ref_date: '2026-02-01' }} />);
    expect(screen.getByTestId('dash-baseline-variance-table')).toHaveTextContent('Tripoli');
    fireEvent.change(screen.getByTestId('dash-baseline-version'), { target: { value: '2' } });
    expect(hook).toHaveBeenLastCalledWith({ ref_date: '2026-02-01' }, 'region', expect.objectContaining({ baseline_version: '2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show overdue sites for Tripoli, MS1' }));
    expect(hook).toHaveBeenLastCalledWith(expect.anything(), 'region', expect.objectContaining({ group_key: '1', milestone_code: 'MS1', page: 1 }));
    expect(screen.getByRole('link', { name: 'TR001' })).toHaveAttribute('href', '/sites/site1');
    fireEvent.click(screen.getByTestId('dash-baseline-variance-contractor'));
    expect(hook).toHaveBeenLastCalledWith(expect.anything(), 'contractor', expect.not.objectContaining({ group_key: '1' }));
    expect(screen.queryByTestId('dash-baseline-drilldown')).not.toBeInTheDocument();
  });
  it('distinguishes loading, error, empty and legacy snapshot states', () => {
    hook.mockReturnValue({ isLoading: true });
    const view = renderApp(<OpsBaselineVarianceCard q={{}} />);
    expect(screen.getByTestId('dash-baseline-variance-loading')).toBeInTheDocument();
    hook.mockReturnValue({ isError: true, error: Error('read failed'), refetch: vi.fn() });
    view.rerender(<OpsBaselineVarianceCard q={{}} />);
    expect(screen.getByTestId('dash-baseline-variance-error')).toBeInTheDocument();
    hook.mockReturnValue({ data: { ...data, baseline: { ...base, source: 'legacy_capture' }, groups: [] } });
    view.rerender(<OpsBaselineVarianceCard q={{}} />);
    expect(screen.getByTestId('dash-baseline-legacy')).toHaveTextContent('not reconstructed');
    expect(screen.getByTestId('dash-baseline-variance-empty')).toBeInTheDocument();
  });
  it('is off by default in Settings and old personal layouts, and explicitly enabling it works', () => {
    const cards = ['headline', 'ops_baseline_variance'];
    expect(tabRows(undefined, cards)).toContainEqual({ code: 'ops_baseline_variance', shown: false });
    expect(orderedVisible({ order: ['headline'], hidden: [] }, cards)).toEqual(['headline']);
    expect(orderedVisible({ order: ['ops_baseline_variance'], hidden: [] }, cards)).toContain('ops_baseline_variance');
  });
  it('has matching English and Arabic keys', () => {
    expect(Object.keys(ar.dash.baseline_variance).sort()).toEqual(Object.keys(en.dash.baseline_variance).sort());
  });
});
