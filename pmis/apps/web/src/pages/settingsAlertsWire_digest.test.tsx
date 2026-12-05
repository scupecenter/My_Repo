import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Settings > Alerts > digest: the section is reachable by its route and opens its tab. */
describe('Alerts section digest', () => {
  it('opens the tab at /admin/settings/alerts/digest', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/digest' });
    expect(await screen.findByTestId('page-alerts-digest')).toBeInTheDocument();
  });
});
