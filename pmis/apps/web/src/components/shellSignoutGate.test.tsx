import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

// Two queued field actions: signing out now would leave them on the device, so DAY1-13 asks first.
vi.mock('@/lib/fieldOutbox', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/fieldOutbox')>();
  return { ...m, fieldPendingCount: () => 2 };
});

describe('sign out with queued field actions (DAY1-13)', () => {
  it('asks first, keeps the session until OK, then signs out', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('topbar-user'));
    await u.click(await screen.findByTestId('user-menu-signout'));
    const dlg = await screen.findByTestId('confirm'); // the gate appears
    expect(dlg).toHaveTextContent(/2/);
    expect(screen.queryByTestId('login-identifier')).toBeNull(); // still signed in
    await u.click(screen.getByTestId('confirm-ok'));
    expect(await screen.findByTestId('login-identifier')).toBeInTheDocument();
  });
});
