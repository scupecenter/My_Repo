import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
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
  it('opens a read-only pick list of a delivery document with its store, lines in the order the server sends (0.15.1595)', async () => {
    await signIn('pm');
    const l = { item_id: '11111111-1111-4111-8111-111111111111', item_code: 'ANT-900', qty: 4 };
    const dn = { id: 'c1', doc_no: 'DN-2026-0500', record_type: 'te_dn', kind: 'issue', status: 'pending', site_id: '22222222-2222-4222-8222-222222222222', site_code: 'TRP-001', register_record_id: 'e1', lines: [l], version: 1, doc_no_locked: false, reserved: true, created_at: '2026-10-20T08:00:00Z' };
    let writes = 0;
    server.use(
      http.get(`${API_BASE}/warehouse/movements`, () => HttpResponse.json({ items: [dn], next_cursor: null })),
      http.get(`${API_BASE}/warehouse/movements/c1/pick-list`, () => HttpResponse.json({ movement_id: 'c1', doc_no: 'DN-2026-0500', record_type: 'te_dn', kind: 'issue', status: 'pending', site_code: 'TRP-001', store_id: 's1', store_code: 'TRP-MAIN', bins_enabled: true,
        lines: [{ item_id: 'i2', item_code: 'CAB-1', description: 'Cable', uom: 'm', qty: 10, bins: [{ site_code: 'TRP-001', bin_location: 'A-01' }] }, { item_id: l.item_id, item_code: 'ANT-900', description: 'Antenna', uom: null, qty: 4, bins: [] }] })),
      http.post(`${API_BASE}/warehouse/*`, () => { writes += 1; return HttpResponse.json({}); }),
    );
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await u.click(await screen.findByTestId('wh-mv-pick-open-DN-2026-0500'));
    expect(await screen.findByTestId('wh-pick-store')).toHaveTextContent('TRP-MAIN');
    const rows = within(screen.getByTestId('wh-pick-table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('A-01 (TRP-001)');
    expect(rows[2]).toHaveTextContent('ANT-900');
    await u.click(screen.getByTestId('wh-pick-close'));
    await waitFor(() => expect(screen.queryByTestId('wh-pick')).toBeNull());
    expect(writes).toBe(0);
  });

  it('sets the bin of an item in the store of the document, with a reason, and shows the store bin first (1602)', async () => {
    await signIn('pm');
    const l = { item_id: '11111111-1111-4111-8111-111111111111', item_code: 'ANT-900', qty: 4 };
    const dn = { id: 'c1', doc_no: 'DN-2026-0500', record_type: 'te_dn', kind: 'issue', status: 'pending', site_id: '22222222-2222-4222-8222-222222222222', site_code: 'TRP-001', register_record_id: 'e1', lines: [l], version: 1, doc_no_locked: false, reserved: true, created_at: '2026-10-20T08:00:00Z' };
    let put: { url: string; body: unknown } | null = null;
    server.use(
      http.get(`${API_BASE}/warehouse/movements`, () => HttpResponse.json({ items: [dn], next_cursor: null })),
      http.get(`${API_BASE}/warehouse/movements/c1/pick-list`, () => HttpResponse.json({ movement_id: 'c1', doc_no: 'DN-2026-0500', record_type: 'te_dn', kind: 'issue', status: 'pending', site_code: 'TRP-001', store_id: 's1', store_code: 'TRP-MAIN', bins_enabled: true,
        lines: [{ item_id: l.item_id, item_code: 'ANT-900', description: 'Antenna', uom: null, qty: 4, bins: [{ site_code: 'TRP-MAIN', bin_location: 'S-09' }, { site_code: 'TRP-001', bin_location: 'A-01' }] }] })),
      http.put(`${API_BASE}/warehouse/store-bins/:item/:store`, async ({ request }) => { put = { url: new URL(request.url).pathname, body: await request.json() }; return HttpResponse.json({ item_id: l.item_id, store_id: 's1', bin_location: 'S-10', version: 2 }); }),
    );
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await u.click(await screen.findByTestId('wh-mv-pick-open-DN-2026-0500'));
    expect(await screen.findByTestId('wh-pick-line-ANT-900')).toHaveTextContent('S-09 (TRP-MAIN), A-01 (TRP-001)');
    await u.type(screen.getByTestId('wh-pick-bin-ANT-900'), 'S-10');
    expect(screen.getByTestId('wh-pick-bin-save-ANT-900')).toBeDisabled();
    await u.type(screen.getByTestId('wh-pick-reason'), 'Shelf moved');
    await u.click(screen.getByTestId('wh-pick-bin-save-ANT-900'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ url: expect.stringContaining('/warehouse/store-bins/11111111-1111-4111-8111-111111111111/s1'), body: { bin_location: 'S-10', reason: 'Shelf moved' } });
  });
});

