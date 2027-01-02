import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Data > Import wizard', () => {
  it('every switch is off by default; the admin turns one on with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/data/import_wizard' });
    const sw = (await screen.findByTestId('iws-cleanup')) as HTMLInputElement;
    for (const k of ['auto_map', 'cleanup', 'match_lists']) expect((screen.getByTestId(`iws-${k}`) as HTMLInputElement).checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('iws-save'));
    await u.type(await screen.findByTestId('iws-dialog-reason'), 'trial with one file');
    await u.click(screen.getByTestId('iws-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('iws-save')).toBeDisabled());
    expect((screen.getByTestId('iws-cleanup') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('iws-auto_map') as HTMLInputElement).checked).toBe(false);
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/data/import_wizard' });
    expect(await screen.findByTestId('iws-read-only')).toBeInTheDocument();
  });
});
