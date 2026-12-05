import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiProfile, UiProfileDefault } from '@/api/uiProfiles';
import { clearExtra, setExtra, UI_EXTRAS } from '@/lib/uiExtras';
import { applyProfile, captureProfile, clearOwnChoices, favouriteDue, seedDefaultProfile } from '@/lib/uiProfile';
import { SettingsRoutes } from '@/pages/settings/Settings';
import { renderApp, signIn } from '@/test/utils';

/** Favourite UI profile (migration 0881): save, name, switch, favourite, delete; an admin default for what a device has not set. */
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('profile values in this browser', () => {
  it('capture, apply and clear', () => {
    act(() => { setExtra('skip_link', false); localStorage.setItem('pmis.swipe', 'false'); });
    const v = captureProfile();
    expect(v).toMatchObject({ skip_link: false, swipe: false, copy_link: true, motion: 'auto' });
    act(() => { UI_EXTRAS.forEach((k) => clearExtra(k)); localStorage.removeItem('pmis.swipe'); });
    expect(applyProfile({ skip_link: false, swipe: false, motion: 'reduced', site_layout: 'timeline' })).toBe(true);
    expect(captureProfile()).toMatchObject({ skip_link: false, swipe: false, motion: 'reduced', site_layout: 'timeline' });
    expect(applyProfile({ skip_link: false })).toBe(false);
    act(() => clearOwnChoices());
    expect(captureProfile()).toMatchObject({ skip_link: true, motion: 'auto' });
    expect(localStorage.getItem('pmis.swipe')).toBeNull();
  });

  it('the admin default fills only what the device has not set, once per version; the favourite is due once per session', () => {
    localStorage.setItem('pmis.swipe', 'true');
    expect(seedDefaultProfile({ swipe: false, nav_icons: true, motion: 'reduced' }, 3)).toBe(true);
    expect(localStorage.getItem('pmis.swipe')).toBe('true');
    expect(localStorage.getItem('pmis.nav.icons')).toBe('true');
    expect(localStorage.getItem('pmis.motion')).toBe('reduced');
    expect(seedDefaultProfile({ nav_icons: false }, 3)).toBe(false);
    expect(favouriteDue('a', 't1')).toBe(true);
    expect(favouriteDue('a', 't1')).toBe(false);
    expect(favouriteDue('a', 't2')).toBe(true);
  });
});

describe('Settings > Screens > Interface', () => {
  it('saves a named profile, makes it the favourite, renames it and deletes it (hidden)', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });
    await screen.findByTestId('ui-profiles');
    expect(await screen.findByTestId('uiprof-empty')).toBeInTheDocument();
    await u.click(screen.getByTestId('uiprof-save'));
    expect(await screen.findByTestId('uiprof-error')).toBeInTheDocument();
    await u.type(screen.getByTestId('uiprof-name'), 'Field laptop');
    await u.click(screen.getByTestId('uiprof-fav'));
    await u.click(screen.getByTestId('uiprof-save'));
    await screen.findByTestId('uiprof-Field laptop');
    let items = (await api.get<{ items: UiProfile[] }>('/ui-profiles')).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'Field laptop', favourite: true });
    await u.type(screen.getByTestId('uiprof-name'), 'Field laptop');
    await u.click(screen.getByTestId('uiprof-save'));
    await waitFor(() => expect(screen.getByTestId('uiprof-error')).toBeInTheDocument());
    await u.click(screen.getByTestId('uiprof-rename-Field laptop'));
    const input = await screen.findByTestId('uiprof-rename-input');
    await u.clear(input);
    await u.type(input, 'Office');
    await u.click(screen.getByTestId('uiprof-rename-dialog-submit'));
    await screen.findByTestId('uiprof-Office');
    await u.click(screen.getByTestId('uiprof-delete-Office'));
    await screen.findByTestId('uiprof-empty');
    items = (await api.get<{ items: UiProfile[] }>('/ui-profiles')).items;
    expect(items).toHaveLength(0);
  });

  it('a System Admin sets the default profile with a reason; others see it read only', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });
    await screen.findByTestId('ui-profile-default');
    expect(screen.getByTestId('uiprof-def-save')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('uiprof-def-motion'), 'reduced');
    await u.selectOptions(screen.getByTestId('uiprof-def-swipe'), 'off');
    await u.click(screen.getByTestId('uiprof-def-save'));
    await u.type(await screen.findByTestId('uiprof-def-dialog-reason'), 'Owner decision 2026-11-29');
    await u.click(screen.getByTestId('uiprof-def-dialog-submit'));
    await waitFor(async () => expect((await api.get<UiProfileDefault>('/settings/ui-profile-default')).values).toEqual({ motion: 'reduced', swipe: false }));
    const now = await api.get<UiProfileDefault>('/settings/ui-profile-default');
    await api.put('/settings/ui-profile-default', { version: now.version, body: { values: {}, reason: 'Owner decision 2026-11-29' } });
  });
});
