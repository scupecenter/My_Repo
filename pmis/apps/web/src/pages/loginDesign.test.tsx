import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp } from '@/test/utils';

/** DAY1-15 (2026-12-03): the login screen on the current design tokens — the floating card, the badge and the graded brand panel. */
describe('Login screen design refresh (DAY1-15)', () => {
  it('carries the badge, the token card and the graded brand panel, with the sign-in flow untouched', async () => {
    renderApp(<App />, { route: '/login' });
    expect(await screen.findByTestId('login-identifier')).toBeInTheDocument();
    expect(screen.getByTestId('login-badge')).toBeInTheDocument();
    expect(screen.getByTestId('login-form').className).toContain('auth-card');
    expect(screen.getByTestId('auth-panel').className).toContain('auth-panel');
    expect(screen.getByTestId('login-submit')).toBeInTheDocument();
    expect(screen.getByTestId('login-password-toggle')).toBeInTheDocument();
  });
  it('the other signed-out steps keep the same shell (the code step renders inside it)', async () => {
    renderApp(<App />, { route: '/login' });
    expect((await screen.findByTestId('auth-shell')).getAttribute('data-layout')).toBe('split');
    expect(screen.getByTestId('auth-footer')).toBeInTheDocument();
  });
});
