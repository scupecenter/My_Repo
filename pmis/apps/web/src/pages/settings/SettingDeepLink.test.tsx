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
    const u = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderApp(<CopySettingLinkButton group="data" section="values" settingKey="invitations.expiry_hours" />);
    await u.click(screen.getByTestId('setting-copy-link-invitations-expiry-hours'));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/admin/settings/data/values#setting:invitations.expiry_hours`,
    );
    expect(screen.getByTestId('setting-copy-link-invitations-expiry-hours')).toHaveTextContent('Link copied');
  });

  it('copies the deep link of a whole section', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const u = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderApp(<CopySettingLinkButton group="alerts" section="policy" />);
    await u.click(screen.getByTestId('setting-copy-link-section-alerts-policy'));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/admin/settings/alerts/policy#setting:alerts.policy`);
  });

  it('search results link to the section deep link', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    await u.type(await screen.findByTestId('settings-search-input', {}, { timeout: 8000 }), 'holidays');
    const hit = await screen.findByTestId('settings-search-hit-0');
    expect(hit).toHaveAttribute('href', '/admin/settings/sla/calendar#setting:sla.calendar');
  }, 30_000);

  it('highlights the section of a deep link', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, {
      route: '/admin/settings/alerts/policy#setting:alerts.policy',
    });
    await screen.findByTestId('settings-search-input', {}, { timeout: 8000 });
    await waitFor(() => {
      const target = document.querySelector('[data-settings-section="alerts/policy"]') as HTMLElement | null;
      expect(target?.getAttribute('data-setting-highlighted')).toBe('alerts.policy');
      expect(target?.style.outline).toBe('2px solid var(--accent)');
    }, { timeout: 8000 });
  }, 30_000);

  it('shows no access, and no value, for a deep link to a section this role may not open', async () => {
    await signIn('engineer');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, {
      route: '/admin/settings/data/reset#setting:data.reset',
    });
    expect(await screen.findByTestId('setting-no-access', {}, { timeout: 8000 })).toHaveTextContent(
      'You do not have access to this setting.',
    );
    expect(screen.queryByTestId('setting-no-access')).not.toHaveTextContent('data.reset');
  }, 30_000);
});
