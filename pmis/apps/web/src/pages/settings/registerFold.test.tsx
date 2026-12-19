import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Registers > Field fold (U-27 step 4)', () => {
  it('is off by default with the store counts; the admin turns it on with a reason and off again', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/registers/fold' });
    expect((await screen.findByTestId('fold-state')).textContent).toBe('Off');
    expect(screen.getByTestId('fold-register-rows').textContent).toBe('12');
    expect(screen.getByTestId('fold-folded-rows').textContent).toBe('0');
    expect(screen.getByTestId('fold-parity-open').textContent).toBe('0');

    const u = userEvent.setup();
    await api.post('/__mock/step-up'); // the switch asks for a fresh sign-in, as the server does
    await u.click(screen.getByTestId('fold-toggle'));
    await u.type(await screen.findByTestId('register-fold-dialog-reason'), 'switch the reads to the one table');
    await u.click(screen.getByTestId('register-fold-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fold-state').textContent).toBe('On'));
    expect(screen.getByTestId('fold-folded-rows').textContent).toBe('12');

    await u.click(screen.getByTestId('fold-toggle'));
    await u.type(await screen.findByTestId('register-fold-dialog-reason'), 'back to the register store');
    await u.click(screen.getByTestId('register-fold-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fold-state').textContent).toBe('Off'));
    expect(screen.getByTestId('fold-register-rows').textContent).toBe('12');
  });
});
