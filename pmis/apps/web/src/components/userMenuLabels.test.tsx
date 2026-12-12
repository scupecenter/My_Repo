import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('My Labels in the user menu (shell 7)', () => {
  it('opens the My labels page from the user menu', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/' });
    await u.click(await screen.findByTestId('topbar-user'));
    await u.click(await screen.findByTestId('user-menu-labels'));
    expect(await screen.findByTestId('page-my-labels')).toBeInTheDocument();
  });
});
