import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ComfortDefaults } from '@/api/types';
import { clearExtra, getAdminDefault, getExtra, getOwnExtra, setAdminDefaults, setExtra, UI_EXTRAS } from '@/lib/uiExtras';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** The comfort switches: the admin default (migration 0876) and the person's own choice for this device. Option 3 of the owner's decision, 2026-11-29. */
beforeEach(() => { localStorage.clear(); });
afterEach(() => { act(() => { UI_EXTRAS.forEach((k) => clearExtra(k)); setAdminDefaults({}); }); });

describe('comfort switches: admin default and own choice', () => {
  it('follow the admin default until the person chooses; the own choice wins; "use the default" gives it back', () => {
    for (const k of UI_EXTRAS) expect(getExtra(k)).toBe(true);
    act(() => setAdminDefaults({ skip_link: false, peek_keys: false, table_options: false, filter_folders: false, copy_link: false, chart_png: false, totals_row: false, remember_scroll: false }));
    for (const k of UI_EXTRAS) { expect(getAdminDefault(k)).toBe(false); expect(getExtra(k)).toBe(false); expect(getOwnExtra(k)).toBeUndefined(); }
    act(() => setExtra('skip_link', true));
    expect(getExtra('skip_link')).toBe(true);
    expect(getExtra('peek_keys')).toBe(false);
    act(() => clearExtra('skip_link'));
    expect(getExtra('skip_link')).toBe(false);
    act(() => setAdminDefaults({}));
    expect(getExtra('skip_link')).toBe(true);
  });

  it('a System Admin sets the default in Settings with a reason; the card shows who sees what, and a person can reset their own choice', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });
    await screen.findByTestId('ui-comfort-defaults');
    expect(screen.getByTestId('ui-comfort-save')).toBeDisabled();
    await u.click(screen.getByTestId('ui-comfort-skip_link'));
    await u.click(screen.getByTestId('ui-comfort-save'));
    await u.type(await screen.findByTestId('ui-comfort-dialog-reason'), 'Owner decision 2026-11-29');
    await u.click(screen.getByTestId('ui-comfort-dialog-submit'));
    await waitFor(async () => expect((await api.get<ComfortDefaults>('/settings/comfort-defaults')).values.skip_link).toBe(false));
    expect((await api.get<ComfortDefaults>('/settings/comfort-defaults')).values).toMatchObject({ skip_link: false, peek_keys: true });
    expect(await screen.findByTestId('ui-extra-skip_link-source')).toHaveTextContent(/default/i);
    await u.click(screen.getByTestId('ui-extra-peek_keys'));
    expect(screen.getByTestId('ui-extra-peek_keys-source')).toHaveTextContent(/own choice/i);
    await u.click(screen.getByTestId('ui-extra-peek_keys-reset'));
    expect(screen.queryByTestId('ui-extra-peek_keys-reset')).toBeNull();
    const now = await api.get<ComfortDefaults>('/settings/comfort-defaults');
    await api.put('/settings/comfort-defaults', { version: now.version, body: { values: { skip_link: true }, reason: 'Owner decision 2026-11-29' } });
  });

  it('a person who is not an admin sees the default read only', async () => {
    await signIn('engineer');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/interface' });
    await screen.findByTestId('ui-extras');
    const card = screen.queryByTestId('ui-comfort-defaults');
    if (card) { expect(screen.getByTestId('ui-comfort-readonly')).toBeInTheDocument(); expect(screen.queryByTestId('ui-comfort-save')).toBeNull(); }
  });
});
