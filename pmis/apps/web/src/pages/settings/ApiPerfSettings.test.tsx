import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > API performance (11987): warn-first budget, per-route percentiles, aggregated alerts. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/api-perf' });

describe('Settings > Data > API performance', () => {
  it('shows the warn-first budget, a measured route and an open N+1 alert to a System Admin', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-api-perf-settings')).toBeInTheDocument();
    expect(await screen.findByTestId('api-perf-route-0')).toHaveTextContent('/sites');
    expect(screen.getByTestId('ap-budget_mode')).toHaveValue('warn');
    expect(screen.getByTestId('ap-budget_max_queries')).toHaveValue(50);
    expect(screen.getByTestId('api-perf-alerts')).toHaveTextContent('nplus1');
    const u = userEvent.setup();
    await u.click(screen.getByTestId('ap-save'));
    expect(await screen.findByTestId('ap-save-dialog')).toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-api-perf')).toBeInTheDocument();
  });
});
