import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Sites } from './Sites';

/** 9523 (F10): subscribe to a saved view from the views bar; the mode can be changed and the subscription removed. */
describe('saved view subscription', () => {
  it('subscribes to a view, switches it to the daily digest, and unsubscribes', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await screen.findByTestId('sites-list');
    await u.click(await screen.findByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Watched');
    await u.click(screen.getByTestId('views-name-ok'));
    const bell = await screen.findByTestId('views-subscribe');
    expect(bell).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('views-sub-mode')).toBeNull();
    await u.click(bell);
    await waitFor(() => expect(screen.getByTestId('views-subscribe')).toHaveAttribute('aria-pressed', 'true'));
    const mode = await screen.findByTestId('views-sub-mode');
    expect(mode).toHaveValue('changes');
    await u.selectOptions(mode, 'digest');
    await waitFor(() => expect(screen.getByTestId('views-sub-mode')).toHaveValue('digest'));
    await u.click(screen.getByTestId('views-subscribe'));
    await waitFor(() => expect(screen.getByTestId('views-subscribe')).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByTestId('views-sub-mode')).toBeNull();
    cleanup();
  });
});
