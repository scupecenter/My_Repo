import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE, ApiError } from '@/api/client';
import { seedOrderLines } from '@/mocks/handlers.p4c';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** 1630 (RULE-59): the Receive dialog names an approved order and starts a receipt line with the order's unit cost (editable);
 * the order lines are listed and replaced through GET / PUT /registers/procurement/{id}/lines. */
const ORDER = 'a0000000-0000-4000-8000-000000000001'; // PR-2026-014 (approved, active)
const ANT = 'b0000000-0000-4000-8000-000000000001'; // ANT-900
const show = () => renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=stock' });

describe('Warehouse receive with a Procurement order (RULE-59)', () => {
  it('lists, replaces and validates the lines of an order', async () => {
    await signIn('pm');
    seedOrderLines(ORDER, [{ item_id: ANT, qty: 100, unit_cost: 12.5 }]);
    const listed = await api.get<{ items: { item_id: string; qty: number; unit_cost: number | null; version: number }[] }>(`/registers/procurement/${ORDER}/lines`);
    expect(listed.items).toEqual([{ id: expect.any(String), order_id: ORDER, item_id: ANT, qty: 100, unit_cost: 12.5, version: 1 }]);
    const err = await api.put(`/registers/procurement/${ORDER}/lines`, { body: { lines: [{ item_id: ANT, qty: 1 }], reason: 'x' } }).then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
    expect(err).toBe('422:validation_failed');
    const saved = await api.put<{ items: { item_id: string; qty: number; unit_cost: number | null; version: number }[] }>(`/registers/procurement/${ORDER}/lines`, { body: { lines: [{ item_id: ANT, qty: 200, unit_cost: 13 }], reason: 'Recount after the site visit' } });
    expect(saved.items).toEqual([{ id: expect.any(String), order_id: ORDER, item_id: ANT, qty: 200, unit_cost: 13, version: 2 }]);
  });

  it('offers the approved orders and prefills the unit cost of a matching line (editable)', async () => {
    await signIn('pm');
    seedOrderLines(ORDER, [{ item_id: ANT, qty: 100, unit_cost: 12.5 }]);
    show();
    const u = userEvent.setup();
    // the unit cost field shows while the valuation is on
    await u.click(await screen.findByTestId('wh-val-toggle'));
    const val = await screen.findByTestId('wh-val');
    await u.type(within(val).getByRole('textbox'), 'value the stock');
    await u.click(within(val).getByRole('button', { name: 'Save' }));
    await screen.findByTestId('wh-stock-total-value');
    await u.click(screen.getByTestId('wh-rc-open'));
    await screen.findByTestId('wh-rc');
    const picker = await screen.findByTestId('wh-rc-order');
    await waitFor(() => expect(within(picker).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(picker, ORDER);
    await u.selectOptions(screen.getByTestId('wh-rc-item-0'), ANT);
    const cost = screen.getByTestId('wh-rc-cost-0');
    await waitFor(() => expect(cost).toHaveValue(12.5));
    await u.clear(cost);
    await u.type(cost, '14');
    expect(cost).toHaveValue(14);
  });

  it('sends the named order on the receipt', async () => {
    await signIn('pm');
    let posted: Record<string, unknown> | null = null;
    server.use(http.post(`${API_BASE}/warehouse/movements`, async ({ request }) => {
      posted = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ id: 'm1', doc_no: 'PL-WH-2026-0099', record_type: 'pl', kind: 'receipt', status: 'pending', lines: [] }, { status: 201 });
    }));
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-rc-open'));
    await screen.findByTestId('wh-rc');
    const picker = await screen.findByTestId('wh-rc-order');
    await waitFor(() => expect(within(picker).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(picker, ORDER);
    await u.selectOptions(screen.getByTestId('wh-rc-item-0'), ANT);
    await u.type(screen.getByTestId('wh-rc-qty-0'), '3');
    await u.click(screen.getByRole('button', { name: 'Create receipt' }));
    await screen.findByText(/PL-WH-2026-0099/);
    expect((posted as Record<string, unknown> | null)?.procurement_order_id).toBe(ORDER);
  });
});
