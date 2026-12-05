import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { SlaCard } from './dashboardSla';

const row = (key: string, within_pct: number, colour: 'green' | 'amber' | 'red') => ({
  key, name_en: `Name ${key}`, name_ar: null, count: 10, avg: 3.2, median: 3, p85: 5, p90: 6, max: 8, within: 5, within_pct, over: 5, open_over: 2, colour,
});
vi.mock('@/api/dashboardSla', () => ({
  useDashboardSla: () => ({
    data: { rules: { green_from_pct: 90, amber_from_pct: 70 }, steps: [row('A1', 95, 'green'), row('A2', 75, 'amber')], contractors: [row('Acme', 40, 'red')], regions: [] },
  }),
}));

describe('Dashboard: SLA statistics (DB-10)', () => {
  it('shows count, average, within max percent and over max per step and contractor with the colours', async () => {
    renderApp(<SlaCard />, { route: '/dashboard' });
    const g = await screen.findByTestId('dash-slastats-row-steps-A1');
    expect(g).toHaveTextContent('3.2');
    expect(g).toHaveTextContent('95%');
    expect(g.querySelector('[data-colour="green"]')).not.toBeNull();
    expect(screen.getByTestId('dash-slastats-row-steps-A2').querySelector('[data-colour="amber"]')).not.toBeNull();
    expect(screen.getByTestId('dash-slastats-row-contractors-Acme').querySelector('[data-colour="red"]')).not.toBeNull();
    expect(screen.queryByTestId('dash-slastats-regions')).toBeNull();
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('slastats');
  });
});
