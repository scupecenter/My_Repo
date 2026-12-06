import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { sanitizeUiNav } from '@/lib/sidebarPrefs';
import { renderApp, signIn } from '@/test/utils';
import { pageKeyOf } from './SettingsFavourites';
import { SettingsRoutes } from './Settings';

describe('Settings favourites and recent pages (SL-8)', () => {
  it('reads the page key from the address and keeps the two lists through the sidebar sanitizer', () => {
    expect(pageKeyOf('/admin/settings/sla/rules')).toBe('sla/rules');
    expect(pageKeyOf('/admin/settings/identity')).toBe('identity');
    expect(pageKeyOf('/admin/settings/all')).toBeNull();
    expect(pageKeyOf('/sites')).toBeNull();
    expect(sanitizeUiNav({ settings_favs: ['sla/rules', 'sla/rules', 'Bad Key', 'screens/daily-plan'], settings_recent: ['identity'] }))
      .toEqual({ settings_favs: ['sla/rules', 'screens/daily-plan'], settings_recent: ['identity'] });
  });

  it('the star on a page adds it to the favourites row, and a second press removes it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/sla/rules' });
    const star = await screen.findByTestId('settings-fav-toggle', {}, { timeout: 10_000 });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    await u.click(star);
    expect(await screen.findByTestId('settings-favs-sla-rules', {}, { timeout: 10_000 })).toHaveAttribute('href', '/admin/settings/sla/rules');
    await waitFor(() => expect(screen.getByTestId('settings-fav-toggle')).toHaveAttribute('aria-pressed', 'true'));
    await u.click(screen.getByTestId('settings-fav-toggle'));
    await waitFor(() => expect(screen.queryByTestId('settings-favs-sla-rules')).toBeNull(), { timeout: 10_000 });
  });

  it('SL-8 rollout: a starred page comes first in the Settings search and carries the star', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/sla/rules' });
    await u.click(await screen.findByTestId('settings-fav-toggle', {}, { timeout: 10_000 }));
    await screen.findByTestId('settings-favs-sla-rules', {}, { timeout: 10_000 });
    await u.type(screen.getByTestId('settings-search-input'), 'sla');
    expect(await screen.findByTestId('settings-search-fav-0')).toBeInTheDocument();
    expect(screen.getByTestId('settings-search-hit-0')).toHaveAttribute('href', '/admin/settings/sla/rules');
  });
});
