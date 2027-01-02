import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect, selectHasOption } from '@/test/utils';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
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
    await waitFor(async () => expect(await selectHasOption(u, sel, /ANT-900/)).toBe(true));
    await pickSelect(u, sel, { name: /ANT-900/ });
    await waitFor(() => expect(within(dlg).getByTestId('wh-rma-qty')).toHaveValue(3));
    const party = await within(dlg).findByTestId('wh-rma-party');
    await pickSelect(u, party, 'Delta Cables');
    expect(within(dlg).getByTestId('wh-rma-supplier')).toHaveValue('Delta Cables');
    await u.type(within(dlg).getByRole('textbox', { name: /reason|السبب/i }), 'Faulty on arrival');
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit|ok|حفظ|تأكيد/i }));
    const row = await screen.findByTestId('wh-rma-RMA-00001');
    expect(row).toHaveTextContent('Delta Cables');
  });

  // WH-10 (0.15.1592): without a previous RMA, the supplier comes from the order named on the item's latest warehouse document,
  // then from the region vendor of the item's latest site movement.
  it('fills the supplier from the order before the region vendor', async () => {
    server.use(http.get(`${API_BASE}/warehouse/rma/prefill`, () => HttpResponse.json({ movement: null, supplier: null, supplier_party_id: null, order_supplier: 'Orbit Wireless', order_supplier_party_id: null, region_vendor: 'Cambium' })));
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-rma'));
    await u.click(await screen.findByTestId('wh-rma-new'));
    const dlg = await screen.findByTestId('wh-rma-dialog');
    const sel = within(dlg).getByTestId('wh-rma-item');
    await waitFor(() => expect(within(sel).getByRole('option', { name: /ANT-900/ })).toBeInTheDocument());
    await u.selectOptions(sel, within(sel).getByRole('option', { name: /ANT-900/ }));
    await waitFor(() => expect(within(dlg).getByTestId('wh-rma-supplier')).toHaveValue('Orbit Wireless'));
  });

  it('falls back to the region vendor when no order named a supplier', async () => {
    server.use(http.get(`${API_BASE}/warehouse/rma/prefill`, () => HttpResponse.json({ movement: null, supplier: null, supplier_party_id: null, order_supplier: null, order_supplier_party_id: null, region_vendor: 'Cambium' })));
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-rma'));
    await u.click(await screen.findByTestId('wh-rma-new'));
    const dlg = await screen.findByTestId('wh-rma-dialog');
    const sel = within(dlg).getByTestId('wh-rma-item');
    await waitFor(() => expect(within(sel).getByRole('option', { name: /ANT-900/ })).toBeInTheDocument());
    await u.selectOptions(sel, within(sel).getByRole('option', { name: /ANT-900/ }));
    await waitFor(() => expect(within(dlg).getByTestId('wh-rma-supplier')).toHaveValue('Cambium'));
  });
});
