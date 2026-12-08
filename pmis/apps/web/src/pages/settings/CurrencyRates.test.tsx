import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { CurrenciesSettings } from './CurrenciesSettings';

describe('Settings, Currencies: exchange rates (0.15.2781)', () => {
  it('lists the rates, opens the reason dialog for a new one, and the server refuses a same-currency or non-positive rate', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<CurrenciesSettings />, { route: '/' });
    expect(await screen.findByTestId('cur-rates-empty')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('cur-rate-from'), 'USD');
    await u.selectOptions(screen.getByTestId('cur-rate-to'), 'LYD');
    expect(screen.getByTestId('cur-rate-add')).toBeDisabled();
    await u.type(screen.getByTestId('cur-rate-value'), '4.85');
    await waitFor(() => expect(screen.getByTestId('cur-rate-add')).toBeEnabled());
    await u.click(screen.getByTestId('cur-rate-add'));
    expect(await screen.findByTestId('cur-rate-dialog')).toBeInTheDocument();
  });
  it('the API refuses a rate of zero and a pair of the same currency (422)', async () => {
    await signIn('pm');
    const post = (b: Record<string, unknown>) => api.post('/settings/currencies/rates', { body: { reason: 'Because', rate_date: '2026-12-01', ...b } }).then(() => 'ok', (e: { status?: number }) => String(e.status));
    expect(await post({ from: 'USD', to: 'LYD', rate: 0 })).toBe('422');
    expect(await post({ from: 'USD', to: 'USD', rate: 1 })).toBe('422');
    expect(await post({ from: 'USD', to: 'LYD', rate: 4.85 })).toBe('ok');
  });
});
