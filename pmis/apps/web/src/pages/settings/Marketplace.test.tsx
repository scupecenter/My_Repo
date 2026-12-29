import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { api } from '@/api/client';
import { setCustomRegisterColumns } from '@/mocks/handlers.customRegisters';
import { setMarketplaceReadOnly } from '@/mocks/handlers.settings';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings, Screens, App Marketplace (FT-32, contract 0.15.5072): the catalogue screen lists the merged cards with their states, filters them by kind,
 * state and search, shows the read-only note where the caller may not change the owning setting, and links each card to its owning screen.
 */
const page = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/marketplace', locale });

afterEach(async () => {
  setMarketplaceReadOnly(false);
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
    expect(screen.getByTestId('mp-badge-module-warehouse')).toHaveTextContent('Restricted');
    expect(screen.getByTestId('mp-readonly-module-warehouse')).toBeInTheDocument();
    expect(screen.getByTestId('mp-open-module-warehouse')).toHaveAttribute('href', '/admin/roles');
    // Interface features from the ui.features seed: on.
    expect(screen.getByTestId('mp-badge-ui-avatars')).toHaveTextContent('On');
    expect(screen.getByTestId('mp-badge-ui-new_badge')).toHaveTextContent('On');
    // Module switches, off by default.
    expect(screen.getByTestId('mp-badge-switch-weather')).toHaveTextContent('Off');
    expect(screen.getByTestId('mp-open-switch-weather')).toHaveAttribute('href', '/admin/settings/screens/weather');
    expect(screen.getByTestId('mp-badge-switch-outbound')).toHaveTextContent('Off');
    expect(screen.getByTestId('mp-counts')).toHaveTextContent(/parts: \d+ on, \d+ restricted, \d+ off/);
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
    await u.click(screen.getByTestId('mp-state-restricted'));
    expect(screen.getByTestId('mp-card-module-warehouse')).toBeInTheDocument();
    expect(screen.queryByTestId('mp-card-switch-weather')).toBeNull();
    await u.click(screen.getByTestId('mp-state-all'));
    await u.type(screen.getByTestId('mp-search'), 'warehouse');
    expect(screen.getByTestId('mp-card-module-warehouse')).toBeInTheDocument();
    expect(screen.queryByTestId('mp-card-switch-weather')).toBeNull();
    await u.clear(screen.getByTestId('mp-search'));
    await u.type(screen.getByTestId('mp-search'), 'nothing-matches-this');
    expect(await screen.findByTestId('mp-empty')).toBeInTheDocument();
  });

  it('turns the weather switch on through its own route (reason dialog), and the badge follows', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mp-toggle-switch-weather'));
    await u.type(screen.getByTestId('mp-dialog-switch-weather-reason'), 'Try the overlay');
    await u.click(screen.getByTestId('mp-dialog-switch-weather-submit'));
    expect(await screen.findByTestId('mp-badge-switch-weather')).toHaveTextContent('On');
    // and off again (the mock starts each suite fresh, the flip proves both directions of the same route)
    await u.click(await screen.findByTestId('mp-toggle-switch-weather'));
    await u.type(screen.getByTestId('mp-dialog-switch-weather-reason'), 'Back off');
    await u.click(screen.getByTestId('mp-dialog-switch-weather-submit'));
    expect(await screen.findByTestId('mp-badge-switch-weather')).toHaveTextContent('Off');
  });

  it('turns an interface feature off through the ui.features route', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mp-toggle-ui-new_badge'));
    await u.type(screen.getByTestId('mp-dialog-ui-new_badge-reason'), 'No badges for now');
    await u.click(screen.getByTestId('mp-dialog-ui-new_badge-submit'));
    expect(await screen.findByTestId('mp-badge-ui-new_badge')).toHaveTextContent('Off');
    // a section without an on/off flag (avatars) has no toggle, only the link to its screen
    expect(screen.queryByTestId('mp-toggle-ui-avatars')).toBeNull();
    expect(screen.getByTestId('mp-open-ui-avatars')).toHaveAttribute('href', '/admin/settings/screens/interface');
  });

  it('enables a custom register through its own door, then hides it; data is never deleted', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    setCustomRegisterColumns('custom_market_probe', 1, 1);
    const c = await api.post<{ register_key: string }>('/custom-registers', { body: { name_en: 'Market probe', site_scoped: false, reason: 'Marketplace test' } });
    expect(c.register_key).toBe('custom_market_probe');
    page();
    const card = await screen.findByTestId('mp-card-register-custom_market_probe');
    expect(card).toHaveTextContent('Off');
    // the toggle uses the owner's own action names: enable a draft, hide a live register, show a hidden one
    expect(await screen.findByTestId('mp-toggle-register-custom_market_probe')).toHaveTextContent('Enable');
    await u.click(screen.getByTestId('mp-toggle-register-custom_market_probe'));
    await u.type(screen.getByTestId('mp-dialog-register-custom_market_probe-reason'), 'Columns are ready');
    await u.click(screen.getByTestId('mp-dialog-register-custom_market_probe-submit'));
    expect(await screen.findByTestId('mp-badge-register-custom_market_probe')).toHaveTextContent('Restricted');
    expect(screen.getByTestId('mp-toggle-register-custom_market_probe')).toHaveTextContent('Hide');
    await u.click(screen.getByTestId('mp-toggle-register-custom_market_probe'));
    await u.type(screen.getByTestId('mp-dialog-register-custom_market_probe-reason'), 'Hide it again');
    await u.click(screen.getByTestId('mp-dialog-register-custom_market_probe-submit'));
    expect(await screen.findByTestId('mp-badge-register-custom_market_probe')).toHaveTextContent('Off');
    expect(screen.getByTestId('mp-toggle-register-custom_market_probe')).toHaveTextContent('Show');
  });

  it('renders Arabic names and RTL', async () => {
    await signIn('pm');
    page('ar');
    const wh = await screen.findByTestId('mp-card-module-warehouse');
    expect(wh).toHaveTextContent('المخزن');
    expect(screen.getByTestId('mp-badge-switch-weather')).toHaveTextContent('موقوف');
    expect(screen.getByTestId('page-marketplace')).toHaveTextContent('سوق الإضافات');
    expect(screen.getByTestId('mp-badge-module-warehouse')).toHaveTextContent('مقيّد');
    expect(screen.getByTestId('mp-summary-switch-weather')).toHaveTextContent('توقّع الطقس');
    expect(screen.getByTestId('mp-audience-switch-weather')).toHaveTextContent('كل من سجّل دخوله');
  });

  it('turns the outbound integrations switch on through its own route', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('mp-toggle-switch-outbound'));
    await u.type(screen.getByTestId('mp-dialog-switch-outbound-reason'), 'Open the deliveries');
    await u.click(screen.getByTestId('mp-dialog-switch-outbound-submit'));
    expect(await screen.findByTestId('mp-badge-switch-outbound')).toHaveTextContent('On');
  });

  it('turns the OCR switch on through its own route, and the card state follows the switch', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    expect(await screen.findByTestId('mp-badge-switch-ocr')).toHaveTextContent('Off');
    await u.click(await screen.findByTestId('mp-toggle-switch-ocr'));
    await u.type(screen.getByTestId('mp-dialog-switch-ocr-reason'), 'Read the scans');
    await u.click(screen.getByTestId('mp-dialog-switch-ocr-submit'));
    expect(await screen.findByTestId('mp-badge-switch-ocr')).toHaveTextContent('On');
  });

  it('a caller without the edit right reads every switchable card read only: no toggle, the note instead', async () => {
    setMarketplaceReadOnly(true);
    await signIn('pm');
    page();
    expect(await screen.findByTestId('mp-readonly-switch-weather')).toHaveTextContent('admin.settings edit');
    expect(screen.queryByTestId('mp-toggle-switch-weather')).toBeNull();
    expect(screen.queryByTestId('mp-toggle-ui-new_badge')).toBeNull();
    expect(screen.getByTestId('mp-readonly-ui-new_badge')).toBeInTheDocument();
    // the links to the owning screens stay
    expect(screen.getByTestId('mp-open-switch-weather')).toHaveAttribute('href', '/admin/settings/screens/weather');
  });

  it('shows who may use it, version, compatibility and the last change per card; the grid holds 1/2/3 columns', async () => {
    setCustomRegisterColumns('custom_market_probe_two', 1, 1);
    await signIn('pm');
    const c = await api.post<{ register_key: string }>('/custom-registers', { body: { name_en: 'Market probe two', site_scoped: false, reason: 'Marketplace test' } });
    page();
    await screen.findByTestId('mp-card-module-warehouse');
    const regId = `register-${c.register_key}`;
    // who may use it
    expect(screen.getByTestId('mp-audience-module-warehouse')).toHaveTextContent('Who may use it: People with a Warehouse grant.');
    expect(screen.getByTestId('mp-audience-switch-weather')).toHaveTextContent('Who may use it: Everyone signed in.');
    // version and compatibility
    expect(screen.getByTestId('mp-version-switch-weather')).toHaveTextContent(/Version \d+/);
    expect(screen.getByTestId(`mp-version-${regId}`)).toHaveTextContent('Version 1');
    expect(screen.getByTestId('mp-compat-switch-weather')).toHaveTextContent('Built into this system; nothing to install.');
    // the last change through the owning route, from the audit trail
    expect(screen.getByTestId(`mp-lastchange-${regId}`)).toHaveTextContent(/Last change: .+ by System Admin \(register_create\)/);
    expect(screen.queryByTestId('mp-lastchange-module-warehouse')).toBeNull(); // a built-in module has no switch, so no change is tracked
    // the grid: one column on narrow screens, two from md, three from xl
    const grid = screen.getByTestId('mp-grid');
    expect(grid.className).toContain('md:grid-cols-2');
    expect(grid.className).toContain('xl:grid-cols-3');
  });

  it('shows external chip, permissions, data policy, dependencies and toggles the kill switch', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    expect(await screen.findByTestId('mp-external-switch-outbound')).toHaveTextContent('External');
    expect(screen.getByTestId('mp-permissions-switch-outbound')).toHaveTextContent('Permission');
    expect(screen.getByTestId('mp-datapolicy-switch-outbound')).toHaveTextContent('never deleted');
    expect(screen.getByTestId('mp-depends-switch-weather')).toHaveTextContent('module:sites');
    expect(screen.getByTestId('mp-approval-switch-ocr')).toHaveTextContent('System Admin');
    expect(screen.getByTestId('mp-security-switch-weather')).toHaveTextContent('vulnerability');
    expect(screen.getByTestId('mp-killswitch')).toHaveTextContent('not suspended');
    await u.click(screen.getByTestId('mp-killswitch-toggle'));
    await u.type(screen.getByTestId('mp-killswitch-dialog-reason'), 'Suspend external');
    await u.click(screen.getByTestId('mp-killswitch-dialog-submit'));
    expect(await screen.findByTestId('mp-suspended-switch-outbound')).toHaveTextContent('Suspended');
    // resume so later suites start clean
    await u.click(screen.getByTestId('mp-killswitch-toggle'));
    await u.type(screen.getByTestId('mp-killswitch-dialog-reason'), 'Resume external');
    await u.click(screen.getByTestId('mp-killswitch-dialog-submit'));
    expect(await screen.findByTestId('mp-killswitch')).toHaveTextContent('not suspended');
  });

  it('applies an installed language pack: the UI language switches and the choice is remembered', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    const fd = new FormData();
    fd.append('file', new File(['{}'], 'demo.json', { type: 'application/json' }));
    fd.append('reason', 'Marketplace language test');
    await api.post('/settings/marketplace/packages/install', { body: fd });
    page();
    await u.click(await screen.findByTestId('mp-pkg-apply-demo-pack'));
    expect(await screen.findByTestId('mp-pkg-result')).toHaveTextContent('Language applied.');
    expect(i18n.language).toBe('fr');
    expect(localStorage.getItem('workspace.locale')).toBe('fr');
    expect(localStorage.getItem('workspace.marketplacePackage')).toBe('demo-pack');
    localStorage.removeItem('workspace.marketplacePackage');
    localStorage.setItem('workspace.locale', 'en');
  });
});
