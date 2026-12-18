import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';

/**
 * AUD-MENU-HIDE-PER-USER: the per-user hide of menu items, stored on the server (0242, contract 0.15.231, ui_prefs.sidebar.hidden), is driven
 * from Profile > My sidebar: the eye toggle, the save through the profile PATCH, and the menu without the hidden screen. The Dashboard can never be hidden.
 */
const hiddenOf = () => ((db().profiles.pm?.ui_prefs as { sidebar?: { hidden?: string[] } } | undefined)?.sidebar?.hidden ?? []);

describe('Profile, My sidebar: the per-user hide of menu items, stored on the server', () => {
  it('hides a screen, keeps it after the save, shows it again, and never hides the Dashboard', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/profile' });
    const item = await screen.findByTestId('pf-sb-item-warehouse');
    const hide = within(item).getByTestId('pf-sb-hide-warehouse');
    expect(hide).toHaveAttribute('aria-pressed', 'false');
    // the Dashboard is the fixed first entry and can never be hidden
    expect(screen.getByTestId('pf-sb-hide-dashboard')).toBeDisabled();
    await u.click(hide);
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    await u.click(screen.getByTestId('pf-sb-apply'));
    await waitFor(() => expect(hiddenOf()).toContain('warehouse'));
    // the menu drops the hidden screen
    await waitFor(() => expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument());
    // and shows it again
    await u.click(screen.getByTestId('pf-sb-hide-warehouse'));
    await u.click(screen.getByTestId('pf-sb-apply'));
    await waitFor(() => expect(hiddenOf()).not.toContain('warehouse'));
    expect(await screen.findByTestId('nav-warehouse')).toBeInTheDocument();
  });
});
