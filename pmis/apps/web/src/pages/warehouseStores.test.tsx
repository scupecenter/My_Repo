import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Contract 0.15.1540 (migration 1540): stores of a region. Configuration; switched off, never deleted. */
describe('Warehouse stores', () => {
  it('adds a store to a region, edits it and switches it off', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-stores'));
    await screen.findByTestId('wh-st-empty');
    await u.click(screen.getByTestId('wh-st-new'));
    let dlg = await screen.findByTestId('wh-st-dialog');
    await u.type(within(dlg).getByTestId('wh-st-code'), 'trp-main');
    await u.type(within(dlg).getByTestId('wh-st-name-en'), 'Tripoli main store');
    const sel = within(dlg).getByTestId('wh-st-region');
    await waitFor(() => expect(sel.querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.querySelectorAll('option')[1] as HTMLOptionElement);
    await u.type(within(dlg).getByRole('textbox', { name: /reason|السبب/i }), 'First store');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    const row = await screen.findByTestId('wh-st-TRP-MAIN');
    expect(row).toHaveTextContent('Tripoli main store');
    await u.click(screen.getByTestId('wh-st-edit-TRP-MAIN'));
    dlg = await screen.findByTestId('wh-st-dialog');
    await u.type(within(dlg).getByRole('textbox', { name: /reason|السبب/i }), 'Not used');
    await u.click(within(dlg).getByTestId('wh-st-toggle'));
    await waitFor(() => expect(screen.queryByTestId('wh-st-TRP-MAIN')).toBeNull());
    await u.click(screen.getByTestId('wh-st-inactive'));
    expect(await screen.findByTestId('wh-st-TRP-MAIN')).toBeInTheDocument();
  });

  it('shows the stock per store and the store choice on a receipt only once a store exists (1594)', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-stores'));
    expect((await screen.findAllByText('No store')).length).toBeGreaterThan(0);
    await u.click(await screen.findByTestId('wh-tab-stock'));
    await u.click(await screen.findByTestId('wh-rc-open'));
    await screen.findByTestId('wh-rc');
    expect(screen.queryByTestId('wh-rc-store')).toBeNull();
  });
});

