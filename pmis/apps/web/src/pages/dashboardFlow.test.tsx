import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DashboardFlow } from '@/api/dashboardFlow';
import { FlowMetrics } from './dashboardFlow';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) }));
const data: DashboardFlow = { enabled: true, config: { enabled: true, weeks: 2, task_series: true, version: 0 }, ref_date: '2026-12-01', throughput: [{ week: '2026-11-30', partial: true, sites: 2, tasks: 10 }], cycle: [{ code: 'MS6', n: 1, excluded: 2, median_wd: 6, mean_wd: 6 }], lead: { n: 0, excluded: 3, median_wd: null, mean_wd: null } };
describe('Flow metrics', () => {
  it('starts with sites and toggles to tasks without adding both units', () => {
    render(<FlowMetrics data={data} stages={[{ code: 'MS6', name_en: 'On-Air' }]} />);
    expect(screen.getByTestId('flow-week-2026-11-30').textContent).toContain('2');
    fireEvent.click(screen.getByTestId('flow-series-tasks'));
    expect(screen.getByTestId('flow-week-2026-11-30').textContent).toContain('10');
    expect(screen.getByTestId('flow-series-tasks').getAttribute('aria-pressed')).toBe('true');
  });
  it('shows no-data duration rather than zero and labels partial weeks', () => {
    render(<FlowMetrics data={data} stages={[]} />);
    expect(screen.getByTestId('flow-lead').textContent).toContain('dash.flow.no_data');
    expect(screen.getByTestId('flow-week-2026-11-30').textContent).toContain('dash.flow.partial');
  });
  it('honours disabled metrics and the optional task toggle', () => {
    const { rerender } = render(<FlowMetrics data={{ ...data, config: { ...data.config, task_series: false } }} stages={[]} />);
    expect(screen.queryByTestId('flow-series-tasks')).toBeNull();
    rerender(<FlowMetrics data={{ ...data, enabled: false }} stages={[]} />);
    expect(screen.getByTestId('dashboard-flow-disabled')).toBeTruthy();
  });
});
