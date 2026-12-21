import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { treemapLabelText } from './dashboardCharts';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: treemap label size (N-035)', () => {
  it('hides the label of a tile that is too small and keeps the others', () => {
    expect(treemapLabelText('Completed', 50, 100)).toBe('Completed');
    expect(treemapLabelText('Completed', 3, 100)).toBe('');
    expect(treemapLabelText('Completed', 4, 100)).toBe('Completed');
    expect(treemapLabelText('x', 0, 0)).toBe('');
  });
});

describe('Dashboard: treemap and funnel are styles of other cards (DB-M)', () => {
  it('shows the funnel inside the Pipeline card and the treemap inside Region health, as text and chart', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const pipe = await screen.findByTestId('dash-pipeline', {}, { timeout: 8000 });
    expect(screen.queryByTestId('dash-funnel')).toBeNull();
    await userEvent.setup().click(within(pipe).getByTestId('dash-pipe-variant-funnel'));
    expect(within(pipe).getByTestId('dash-funnel-chart')).toBeInTheDocument();
    const rh = await screen.findByTestId('dash-region-health');
    await userEvent.setup().click(within(rh).getByTestId('dash-region-health-style-treemap'));
    expect(within(rh).getByTestId('dash-treemap-chart')).toBeInTheDocument();
  }, 30_000);

  it('is no longer a card in Settings > Dashboard', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-pipeline')).toBeInTheDocument();
    expect(screen.queryByTestId('dsettings-row-pmo-sites_treemap')).toBeNull();
    expect(screen.queryByTestId('dsettings-row-pmo-pipeline_funnel')).toBeNull();
  }, 30_000);
});
