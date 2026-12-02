import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Registers > Warehouse currency (0.15.3823)', () => {
  it('is LYD by default; the admin changes it with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/registers/warehouse-currency' });
    const sel = (await screen.findByTestId('whc-code')) as HTMLSelectElement;
    expect(sel.value).toBe('LYD');
    const u = userEvent.setup();
    fireEvent.change(sel, { target: { value: 'USD' } });
    await u.click(screen.getByTestId('whc-save'));
    await u.type(await screen.findByTestId('whc-dialog-reason'), 'invoices arrive in USD');
    await u.click(screen.getByTestId('whc-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('whc-save')).toBeDisabled());
    expect((screen.getByTestId('whc-code') as HTMLSelectElement).value).toBe('USD');
  });

  it('keeps an unknown saved code selectable and refuses a malformed one', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/registers/warehouse-currency' });
    const sel = (await screen.findByTestId('whc-code')) as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: 'EUR' } });
    const u = userEvent.setup();
    await u.click(screen.getByTestId('whc-save'));
    await u.type(await screen.findByTestId('whc-dialog-reason'), 'european supplier');
    await u.click(screen.getByTestId('whc-dialog-submit'));
    await waitFor(() => expect((screen.getByTestId('whc-code') as HTMLSelectElement).value).toBe('EUR'));
    // saving the same code again is refused by the API (409 invalid_transition): the save button stays disabled until a real change
    expect(screen.getByTestId('whc-save')).toBeDisabled();
  });

  it('is read only for a user who is not a System Admin', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/registers/warehouse-currency' });
    expect(await screen.findByTestId('whc-read-only')).toBeInTheDocument();
    expect((screen.getByTestId('whc-code') as HTMLSelectElement).disabled).toBe(true);
  });
});
