import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Migration 1517 (WH-11): a supplier party on the supplier return and a draft filled from the latest returned-to-supplier exit. */
describe('Supplier return with a supplier party', () => {
  it('fills the quantity from the exit, fills the supplier text from the chosen party and saves both', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-rma'));
    await screen.findByTestId('wh-rma-empty');
    await u.click(screen.getByTestId('wh-rma-new'));
    const dlg = await screen.findByTestId('wh-rma-dialog');
    const sel = within(dlg).getByTestId('wh-rma-item');
    await waitFor(() => expect(within(sel).getByRole('option', { name: /ANT-900/ })).toBeInTheDocument());
    await u.selectOptions(sel, within(sel).getByRole('option', { name: /ANT-900/ }));
    await waitFor(() => expect(within(dlg).getByTestId('wh-rma-qty')).toHaveValue(3));
    const party = await within(dlg).findByTestId('wh-rma-party');
    await u.selectOptions(party, 'Delta Cables');
    expect(within(dlg).getByTestId('wh-rma-supplier')).toHaveValue('Delta Cables');
    await u.type(within(dlg).getByRole('textbox', { name: /reason|السبب/i }), 'Faulty on arrival');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit|ok|حفظ|تأكيد/i }));
    const row = await screen.findByTestId('wh-rma-RMA-00001');
    expect(row).toHaveTextContent('Delta Cables');
  });
});
