import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CopySettingLinkButton } from './SettingDeepLink';
import { SettingsRoutes } from './Settings';

describe('setting deep links (C2-1)', () => {
  it('copies the absolute deep link of one setting row', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const u = userEvent.setup();
    renderApp(<CopySettingLinkButton group="data" section="values" settingKey="invitations.expiry_hours" />);
    await u.click(screen.getByTestId('setting-copy-link-invitations-expiry-hours'));
    expect(writeText).toHaveBeenCalledWith(
      'http://localhost/admin/settings/data/values#setting:invitations.expiry_hours',
    );
    expect(screen.getByTestId('setting-copy-link-invitations-expiry-hours')).toHaveTextContent('Link copied');
  });

  it('highlights the section of a deep link when the row is not on the page yet', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, {
      route: '/admin/settings/alerts/policy#setting:notifications.policy',
    });
    await screen.findByTestId('settings-search-input', {}, { timeout: 8000 });
    await waitFor(() => {
      const target = document.querySelector('[data-settings-section="alerts/policy"]') as HTMLElement | null;
      expect(target?.style.outline).toBe('2px solid var(--accent)');
    });
  }, 30_000);

  it('shows no access, and no value, for a deep link to a section this role may not open', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, {
      route: '/admin/settings/data/reset#setting:tasks.idle_alert',
    });
    expect(await screen.findByTestId('setting-no-access', {}, { timeout: 8000 })).toHaveTextContent(
      'You do not have access to this setting.',
    );
    expect(screen.queryByTestId('setting-no-access')).not.toHaveTextContent('tasks.idle_alert');
  }, 30_000);
});
