import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { db } from '@/mocks/db';
import { resetRegisterRules } from '@/mocks/handlers.registerRules';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

afterEach(() => resetRegisterRules());

/** 9403 (C3-01): picking the linked record in the entry form applies the active fills at once (entry targets, empty fields only). */
describe('link fills on pick', () => {
  it('fills the empty fields of the linked order when the invoice picks it, and says so', async () => {
    await signIn('pm');
    // the seeded rules are OFF: turn the invoice number fill on, as the owner does in Settings
    const lf = await api.get<{ rows: { register_key: string; link_field: string; target_field: string; source_field: string; sort_order: number; is_active: boolean }[]; version: number }>('/settings/link-fills');
    await api.put('/settings/link-fills', { body: { reason: 'Turn on the invoice number fill', rows: lf.rows.map((r) => ({ ...r, is_active: r.target_field === 'latest_invoice_no' })) }, version: lf.version });
    // the picker normally lists approved orders only; the fill writes an order still in entry, so offer one directly
    const order = db().reg.records.find((r) => r.register_key === 'procurement' && r.state === 'entry')!;
    server.use(http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })));
    renderApp(<Routed />, { route: '/registers/invoices' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-field-invoice_no'), 'INV-9');
    await u.type(screen.getByTestId('reg-field-invoice_date'), '2026-10-01');
    await u.selectOptions(await screen.findByTestId('reg-field-procurement_record_id'), order.entity_id);
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/filled one empty field of the linked record/));
    expect(order.data.latest_invoice_no).toBe('INV-9');
    expect(order.data.latest_invoice_date).toBeUndefined(); // the second seeded rule stayed OFF
  });

  it('stays silent when every rule is OFF', async () => {
    await signIn('pm');
    const order = db().reg.records.find((r) => r.register_key === 'procurement' && r.state === 'entry')!;
    let applied = 0;
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })),
      http.post(`${API_BASE}/registers/invoices/link-fills/apply`, () => { applied += 1; return HttpResponse.json({ filled: [] }); }),
    );
    renderApp(<Routed />, { route: '/registers/invoices' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-field-invoice_no'), 'INV-9');
    await u.selectOptions(await screen.findByTestId('reg-field-procurement_record_id'), order.entity_id);
    await waitFor(() => expect(applied).toBe(1)); // the pick asks the door, the door fills nothing
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(order.data.latest_invoice_no).toBeUndefined();
  });
});
