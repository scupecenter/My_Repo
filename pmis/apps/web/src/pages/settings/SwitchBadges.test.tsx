import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Report2 A9: switch badges render on the Settings index with off defaults and verified routes. */
describe('Settings switch badges', () => {
  it('shows on/off badges linking to their Settings pages', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    const off = await screen.findByTestId('switch-badge-automation.email_channel_enabled');
    expect(off).toHaveTextContent(/Off|معطّل/);
    expect(off.querySelector('a')?.getAttribute('href')).toBe('/admin/settings/alerts/automation');
    const on = screen.getByTestId('switch-badge-integrations.gate_passed_enabled');
    expect(on).toHaveTextContent(/On|مفعّل/);
    expect(on.querySelector('a')?.getAttribute('href')).toBe('/admin/settings/alerts/outbound');
  });
});
