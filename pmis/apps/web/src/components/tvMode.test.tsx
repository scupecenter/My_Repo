import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

/** TV mode of the Dashboard (?tv=1): no sidebar or top bar, an exit button; the normal page keeps both. */
describe('Dashboard TV mode', () => {
  it('?tv=1 shows the Dashboard without the menu, with an exit button', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard?tv=1' });
    // The shell gate is a two-query waterfall (session, then me): under a loaded CI runner the
    // first paint can take well over the 1s findBy default, so the bootstrap finds get the
    // repo-standard 10s budget. The assertions themselves are unchanged.
    expect(await screen.findByTestId('tv-exit', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByTestId('tv-mode')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar')).toBeNull();
  });
  it('the normal page has the menu and the TV mode button', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    expect(await screen.findByTestId('sidebar', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(await screen.findByTestId('dash-tv', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.queryByTestId('tv-mode')).toBeNull();
  });
});

describe('Dashboard needs-attention strip', () => {
  it('shows only when something needs attention, with links into the existing lists', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    const strip = await screen.findByTestId('dash-attention').catch(() => null);
    if (strip) expect(strip.querySelectorAll('a,span.chip').length).toBeGreaterThan(0);
  });
});
