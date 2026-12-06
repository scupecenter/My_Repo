import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings, Screens, Marketplace (FT-32, contract 0.15.5070): the catalogue screen lists the merged cards with their states, filters them by kind,
 * state and search, shows the read-only note where the caller may not change the owning setting, and links each card to its owning screen.
 */
const page = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/marketplace', locale });

afterEach(async () => {
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('Settings, Marketplace (FT-32)', () => {
  it('lists the merged cards with their states, the counts and the owning-screen links', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-marketplace')).toBeInTheDocument();
    // Built-in module: on, gated, read only (no switch), links to the roles screen.
    const wh = await screen.findByTestId('mp-card-module-warehouse');
    expect(wh).toHaveTextContent('Warehouse');
    expect(screen.getByTestId('mp-badge-module-warehouse')).toHaveTextContent('On');
    expect(screen.getByTestId('mp-readonly-module-warehouse')).toBeInTheDocument();
    expect(screen.getByTestId('mp-open-module-warehouse')).toHaveAttribute('href', '/admin/roles');
    // Interface features from the ui.features seed: on.
    expect(screen.getByTestId('mp-badge-ui-avatars')).toHaveTextContent('On');
    expect(screen.getByTestId('mp-badge-ui-new_badge')).toHaveTextContent('On');
    // Module switches, off by default.
    expect(screen.getByTestId('mp-badge-switch-weather')).toHaveTextContent('Off');
    expect(screen.getByTestId('mp-open-switch-weather')).toHaveAttribute('href', '/admin/settings/screens/weather');
    expect(screen.getByTestId('mp-badge-switch-outbound')).toHaveTextContent('Off');
    expect(screen.getByTestId('mp-counts')).toHaveTextContent(/parts: \d+ on, \d+ off/);
  });

  it('filters by kind, state and search', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('mp-card-module-warehouse');
    await u.click(screen.getByTestId('mp-kind-module_switch'));
    expect(screen.queryByTestId('mp-card-module-warehouse')).toBeNull();
    expect(screen.getByTestId('mp-card-switch-weather')).toBeInTheDocument();
    expect(screen.getByTestId('mp-card-switch-ocr')).toBeInTheDocument();
    await u.click(screen.getByTestId('mp-kind-all'));
    await u.click(screen.getByTestId('mp-state-off'));
    expect(screen.queryByTestId('mp-card-module-warehouse')).toBeNull();
    expect(screen.getByTestId('mp-card-switch-weather')).toBeInTheDocument();
    await u.click(screen.getByTestId('mp-state-all'));
    await u.type(screen.getByTestId('mp-search'), 'warehouse');
    expect(screen.getByTestId('mp-card-module-warehouse')).toBeInTheDocument();
    expect(screen.queryByTestId('mp-card-switch-weather')).toBeNull();
    await u.clear(screen.getByTestId('mp-search'));
    await u.type(screen.getByTestId('mp-search'), 'nothing-matches-this');
    expect(await screen.findByTestId('mp-empty')).toBeInTheDocument();
  });

  it('renders Arabic names and RTL', async () => {
    await signIn('pm');
    page('ar');
    const wh = await screen.findByTestId('mp-card-module-warehouse');
    expect(wh).toHaveTextContent('المخزن');
    expect(screen.getByTestId('mp-badge-switch-weather')).toHaveTextContent('موقوف');
  });
});
