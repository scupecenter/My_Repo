// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > System (migration 10182, contract 0.15.10182): the settings of the Settings. */
const settings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/system' });

describe('Settings > Data > System', () => {
  it('shows the six personal preferences, the notification setting, the reset actions, the retention link and the PMO export', async () => {
    await signIn('pm');
    settings();
    expect(await screen.findByTestId('page-settings-system')).toBeInTheDocument();
    for (const k of ['settings_default_page', 'settings_show_goals', 'settings_show_changed_by_others', 'settings_show_changed_dots', 'settings_show_defaults', 'settings_search_shortcut']) {
      expect(screen.getByTestId(`sys-pref-${k}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('sys-notify-enabled')).not.toBeChecked();
    expect(screen.getByTestId('sys-notify-save')).toBeDisabled();
    expect(screen.getByTestId('settings-system-never-saved')).toBeInTheDocument();
    expect(screen.getByTestId('sys-reshow-banners')).toBeInTheDocument();
    expect(screen.getByTestId('sys-clear-stars')).toBeInTheDocument();
    expect(screen.getByTestId('sys-retention-open')).toBeInTheDocument();
    expect(screen.getByTestId('sys-export-json')).toBeInTheDocument();
    expect(screen.getByTestId('sys-export-csv')).toBeInTheDocument();
  });

  it('saves the notification setting with a reason; the saved value stays', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId('sys-notify-enabled'));
    await u.click(screen.getByTestId('sys-notify-save'));
    await u.type(screen.getByTestId('settings-system-dialog-reason'), 'Notify admins on sensitive changes');
    await u.click(screen.getByTestId('settings-system-dialog-submit'));
    await screen.findByTestId('sys-notify-enabled');
    expect(screen.getByTestId('sys-notify-enabled')).toBeChecked();
    expect(screen.getByTestId('sys-notify-save')).toBeDisabled();
  });
});
