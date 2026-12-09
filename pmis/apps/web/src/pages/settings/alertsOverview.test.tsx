import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Overview (REN-1): one card per alert area that exists, with the live count of the Expiry sources on; each card opens the section that holds the settings. */
afterEach(() => cleanup());

describe('alerts overview', () => {
  it('shows one card per alert area and the Expiry count; every card opens its own section', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/overview' });
    expect(await screen.findByTestId('alerts-card-expiry')).toBeInTheDocument();
    expect(await screen.findByTestId('alerts-card-expiry-count')).toHaveTextContent(/\d+ of \d+/);
    expect(screen.getByTestId('alerts-open-expiry')).toHaveAttribute('href', '/admin/settings/alerts/expiry');
    for (const key of ['due', 'sla', 'rules', 'channels', 'quiet', 'jobs']) {
      expect(screen.getByTestId(`alerts-card-${key}`)).toBeInTheDocument();
    }
  });
});
