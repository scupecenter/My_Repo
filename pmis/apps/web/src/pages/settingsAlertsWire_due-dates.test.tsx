import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Settings > Alerts > due-dates: the section is reachable by its route and opens its tab. */
describe('Alerts section due-dates', () => {
  it('opens the tab at /admin/settings/alerts/due-dates', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/due-dates' });
    expect(await screen.findByTestId('page-due-dates')).toBeInTheDocument();
  });
});
