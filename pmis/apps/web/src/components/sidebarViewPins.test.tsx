import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { SavedView } from '@/api/views';
import { viewPinKey } from '@/lib/pinKeys';
import { db, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';
import { RegisterPage } from '@/pages/Register';

/**
 * Pin item 3: a saved view pinned into the menu (star of the views bar, key view.<id> of the profile pin list) opens under its register's row in the
 * sidebar, in the pin order. A view the caller can no longer read drops out. Nothing new is stored beyond the key.
 */
const makeView = async (screen_key: string, name: string) => (await api.post<SavedView>('/saved-views', { body: { screen_key, name } })).id;

const seedPins = (pins: string[]) => {
  db().profiles.pm = { ...(db().profiles.pm ?? { version: 1 }), ui_prefs: { sidebar: { pins } }, version: db().profiles.pm?.version ?? 1 };
  save();
};
const profilePins = () => ((db().profiles.pm?.ui_prefs?.sidebar as { pins?: string[] } | undefined)?.pins ?? []);

describe('Pinned saved views in the menu (pin item 3)', () => {
  it('shows a pinned view under its register and drops a view that cannot be read', async () => {
    await signIn('pm');
    const id = await makeView('register-procurement', 'Late POs');
    const gone = crypto.randomUUID();
    seedPins([viewPinKey(gone), viewPinKey(id)]);
    renderApp(<App />, { route: '/my-work' });
    const link = await screen.findByTestId(`nav-viewpin-${id}`);
    expect(link).toHaveTextContent('Late POs');
    expect(link.getAttribute('href') ?? '').toContain(`/registers/procurement?view_id=${id}`);
    expect(screen.getByTestId('nav-viewpins-procurement')).toContainElement(link);
    // the read of this view 404s, so it drops out of the menu
    expect(screen.queryByTestId(`nav-viewpin-${gone}`)).toBeNull();
  });

  it('the menu pin of the views bar adds and removes the key of the profile pin list', async () => {
    await signIn('pm');
    const id = await makeView('register-procurement', 'Late POs');
    seedPins([]);
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/procurement' });
    const u = userEvent.setup();
    const sel = await screen.findByTestId('views-select');
    await waitFor(() => expect([...sel.querySelectorAll('option')].some((o) => o.value === id)).toBe(true));
    await u.selectOptions(sel, id);
    const btn = await screen.findByTestId('views-pin-nav');
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await u.click(btn);
    await waitFor(() => expect(profilePins()).toContain(viewPinKey(id)));
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
    await u.click(btn);
    await waitFor(() => expect(profilePins()).not.toContain(viewPinKey(id)));
  });
});
