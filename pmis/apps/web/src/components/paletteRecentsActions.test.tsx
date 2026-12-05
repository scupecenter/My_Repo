import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { visitRegister } from '@/lib/quickCreate';
import { renderApp, signIn } from '@/test/utils';

describe('palette: recents and actions (shell 4)', () => {
  it('shows recent registers and the theme and language actions when nothing is typed, and the theme action switches the theme', async () => {
    await signIn('pm');
    visitRegister('procurement');
    renderApp(<App />, { route: '/my-work' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('topbar-search'));
    expect(await screen.findByTestId('palette-section-recent')).toBeInTheDocument();
    expect(screen.getByTestId('palette-recent-reg-procurement')).toBeInTheDocument();
    expect(screen.getByTestId('palette-action-lang')).toBeInTheDocument();
    const before = document.documentElement.getAttribute('data-theme');
    fireEvent.click(screen.getByTestId('palette-action-theme'));
    expect(document.documentElement.getAttribute('data-theme')).not.toBe(before);
  });
});
