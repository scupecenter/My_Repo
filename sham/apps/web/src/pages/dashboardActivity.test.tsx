import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: activity heat calendar (0.15.803)', () => {
  it('shows the calendar with the three counts as text', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-activity-chart', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByTestId('dash-activity-deliveries')).toHaveTextContent('Deliveries');
    expect(screen.getByTestId('dash-activity-approvals')).toBeInTheDocument();
    expect(screen.getByTestId('dash-activity-issues')).toBeInTheDocument();
  }, 30_000);

  it('is registered in Settings > Dashboard', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-activity_calendar')).toBeInTheDocument();
  }, 30_000);
});
