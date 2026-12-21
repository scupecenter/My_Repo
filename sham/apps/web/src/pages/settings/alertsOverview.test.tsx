import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Overview (REN-1): one card per alert area that exists, with the live count of the Expiry sources on; each card opens the section that holds the settings. */
afterEach(() => cleanup());

describe('alerts overview', () => {
  it('shows the cards of the sections that exist and the Expiry count; Due dates and SLA wait for their sections', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/overview' });
    expect(await screen.findByTestId('alerts-card-expiry')).toBeInTheDocument();
    expect(await screen.findByTestId('alerts-card-expiry-count')).toHaveTextContent(/\d+ of \d+/);
    expect(screen.getByTestId('alerts-open-expiry')).toHaveAttribute('href', '/admin/settings/alerts/expiry');
    expect(screen.getByTestId('alerts-card-rules')).toBeInTheDocument();
    expect(screen.queryByTestId('alerts-card-due')).toBeNull();
    expect(screen.queryByTestId('alerts-card-sla')).toBeNull();
  });
});
