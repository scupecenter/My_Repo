import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './settings/Settings';

/** N-051: Basic mode hides the tabs marked advanced; Advanced (the default) shows every tab; the choice is personal. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });

describe('Settings Basic / Advanced mode', () => {
  beforeEach(async () => { await signIn('pm'); });

  it('marks the rarely used tabs as advanced and leaves the daily ones', () => {
    expect(SETTINGS_TABS.filter((t) => t.advanced).map((t) => t.key)).toEqual(['data', 'security', 'ai', 'identity']);
    expect(SETTINGS_TABS.filter((t) => t.advanced).map((t) => t.key)).toEqual(['data', 'security', 'integrations', 'identity']);
    expect(SETTINGS_TABS.find((t) => t.key === 'sla')?.advanced).toBeUndefined();
  });

  it('Advanced by default shows every tab; Basic hides the advanced ones and the toggle brings them back', async () => {
    open();
    const u = userEvent.setup();
    const toggle = await screen.findByTestId('settings-mode-toggle');
    await waitFor(() => expect(toggle).toHaveAttribute('data-mode', 'advanced'));
    expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument();
    await u.click(toggle);
    await waitFor(() => expect(screen.getByTestId('settings-mode-toggle')).toHaveAttribute('data-mode', 'basic'));
    expect(screen.queryByTestId('settings-tab-security')).toBeNull();
    expect(screen.getByTestId('settings-tab-sla')).toBeInTheDocument();
    await u.click(screen.getByTestId('settings-mode-toggle'));
    await waitFor(() => expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument());
  });
});
