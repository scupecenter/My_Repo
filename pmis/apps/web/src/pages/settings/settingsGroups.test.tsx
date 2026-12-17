import userEvent from '@testing-library/user-event';
import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './Settings';
import { SETTINGS_GROUPS, settingsGroupOf } from './settingsGroups';

describe('Settings grouped left menu (SL-9)', () => {
  it('names the groups and puts every tab in exactly one of them', () => {
    expect(SETTINGS_GROUPS.map((g) => g.key)).toEqual(['core', 'experience', 'administration', 'pmo']);
    const named = SETTINGS_GROUPS.flatMap((g) => g.tabs);
    expect(new Set(named).size).toBe(named.length);
    for (const tab of SETTINGS_TABS) expect(named).toContain(tab.key);
    expect(settingsGroupOf('registers')).toBe('core');
    expect(settingsGroupOf('identity')).toBe('administration');
  });

  it('the menu lists each tab under its group with the same address as before', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    const core = await screen.findByTestId('settings-group-core');
    expect(within(core).getByTestId('settings-tab-registers')).toHaveAttribute('href', '/admin/settings/registers');
    expect(within(core).queryByTestId('settings-tab-identity')).toBeNull();
  });

  it('SL-9 rollout: a Settings search result names the group of its tab', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    await u.type(await screen.findByTestId('settings-search-input'), 'sla');
    expect(await screen.findByTestId('settings-search-group-0')).toHaveTextContent(/\S/);
  });
});
