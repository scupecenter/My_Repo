import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { setPinKey } from '@/lib/pinKeys';
import { db, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';

/**
 * Pin item 5: a Settings page pinned into the menu (button next to the section star, key set.<slug> of the profile pin list) sits in the sidebar
 * Favourites with its tab and section name and opens its page. A key that names no Settings page drops out. Nothing new is stored beyond the key.
 */
const KEY = setPinKey('/admin/settings/sla/calendar');

const seedPins = (pins: string[]) => {
  db().profiles.pm = { ...(db().profiles.pm ?? { version: 1 }), ui_prefs: { sidebar: { pins } }, version: db().profiles.pm?.version ?? 1 };
  save();
};
const profilePins = () => ((db().profiles.pm?.ui_prefs?.sidebar as { pins?: string[] } | undefined)?.pins ?? []);

describe('Pinned Settings pages in the menu (pin item 5)', () => {
  it('a pinned Settings page sits in Favourites and opens its page; an unknown key drops out', async () => {
    await signIn('pm');
    seedPins([KEY, 'set.no_such_page']);
    renderApp(<App />, { route: '/my-work' });
    const link = await screen.findByTestId(`nav-fav-${KEY}`);
    expect(link).toHaveTextContent(/SLA and time/);
    expect(link.getAttribute('href')).toBe('/admin/settings/sla/calendar');
    expect(screen.queryByTestId('nav-fav-set.no_such_page')).toBeNull();
    await userEvent.setup().click(screen.getByTestId(`fav-remove-${KEY}`));
    await waitFor(() => expect(profilePins()).not.toContain(KEY));
  });

  it('the menu pin of an open section adds and removes the key of the profile pin list', async () => {
    await signIn('pm');
    seedPins([]);
    renderApp(<App />, { route: '/admin/settings/sla/calendar' });
    const btn = await screen.findByTestId('settings-navpin');
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(btn);
    await waitFor(() => expect(profilePins()).toContain(KEY));
    await waitFor(() => expect(btn).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.setup().click(btn);
    await waitFor(() => expect(profilePins()).not.toContain(KEY));
  });
});
