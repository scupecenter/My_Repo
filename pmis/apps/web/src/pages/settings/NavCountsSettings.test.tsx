import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Screens > Interface > Register menu counters (0.15.1459)', () => {
  it('is off by default; the admin turns it on with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/interface' });
    const sw = (await screen.findByTestId('nc-enabled')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('nc-save'));
    await u.type(await screen.findByTestId('nc-dialog-reason'), 'pilot menu counters');
    await u.click(screen.getByTestId('nc-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('nc-save')).toBeDisabled());
    expect((screen.getByTestId('nc-enabled') as HTMLInputElement).checked).toBe(true);
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/screens/interface' });
    expect(await screen.findByTestId('nc-read-only')).toBeInTheDocument();
  });
});
