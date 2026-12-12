import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SETTINGS_GROUPS, SETTINGS_TABS, TAB_GROUP, SettingsRoutes } from './settings/Settings';

/** P3 (columns-and-direct-edit plan, owner decision 2026-12-09): the 11 Settings tabs sit in 6 groups; no tab was removed and every old URL still opens. */
const at = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings groups (P3)', () => {
  beforeEach(async () => { await signIn('pm'); });

  it('has the six groups of the owner decision, in order', () => {
    expect(SETTINGS_GROUPS.map((g) => g.key)).toEqual(['setup', 'registers-data', 'rules-automation', 'notifications-mail', 'security', 'access']);
  });

  it('every tab is in exactly one group and no tab was removed', () => {
    const inGroups = SETTINGS_GROUPS.flatMap((g) => g.tabs);
    expect([...inGroups].sort()).toEqual([...SETTINGS_TABS.map((t) => t.key)].sort());
    expect(new Set(inGroups).size).toBe(inGroups.length);
    for (const t of SETTINGS_TABS) expect(TAB_GROUP[t.key]).toBeTruthy();
  });

  it('the group row shows the six groups and the active group shows its tabs', async () => {
    at('/admin/settings/rules-automation/sla/rules');
    for (const g of SETTINGS_GROUPS) expect(await screen.findByTestId(`settings-group-${g.key}`)).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-rules-automation')).toHaveClass('btn-accent');
    expect(screen.getByTestId('settings-tab-sla')).toHaveClass('btn-accent');
    expect(screen.getByTestId('settings-tab-workflow')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-tab-registers')).toBeNull(); // only the tabs of the active group
  });

  it('the index lists every group with its tabs', async () => {
    at('/admin/settings/all');
    expect(await screen.findByTestId('settings-index')).toBeInTheDocument();
    for (const g of SETTINGS_GROUPS) expect(screen.getByTestId(`settings-index-group-${g.key}`)).toBeInTheDocument();
    for (const t of SETTINGS_TABS) expect(screen.getByTestId(`settings-index-${t.key}`)).toBeInTheDocument();
  });

  it('a group address opens its first tab', async () => {
    at('/admin/settings/registers-data');
    await waitFor(() => expect(screen.getByTestId('settings-tab-registers')).toHaveClass('btn-accent'));
  });
});
