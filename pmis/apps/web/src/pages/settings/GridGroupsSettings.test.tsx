import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Screens > Tables > Register row grouping (0.15.1413)', () => {
  it('is off by default; the admin turns it on with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    const sw = (await screen.findByTestId('gg-enabled')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('gg-save'));
    await u.type(await screen.findByTestId('gg-dialog-reason'), 'pilot row grouping');
    await u.click(screen.getByTestId('gg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('gg-save')).toBeDisabled());
    expect((screen.getByTestId('gg-enabled') as HTMLInputElement).checked).toBe(true);
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    expect(await screen.findByTestId('gg-read-only')).toBeInTheDocument();
  });
});
