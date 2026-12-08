import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { db } from '@/mocks/db';
import { resetRegisterRules } from '@/mocks/handlers.registerRules';
import type { MockRecord } from '@/mocks/registersData';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

afterEach(() => resetRegisterRules());

/** An entry-state invoice with its number typed and its order not yet linked. */
function seedInvoice(): MockRecord {
  const id = 'a0000000-0000-4000-8000-00000000f001';
  const rec: MockRecord = {
    id, entity_id: id, version_no: 1, register_key: 'invoices', record_type: null, site_index: 0, state: 'entry', current_level: 1,
    data: { invoice_no: 'INV-9', invoice_date: '2026-10-01' }, version: 1, return_count: 0, last_return_note: null,
    created_by: '1509', created_at: '2026-10-12T08:00:00Z', updated_at: '2026-10-20T08:00:00Z', steps: [],
  };
  db().reg.records.push(rec);
  return rec;
}

const ENTRY_ORDER = () => db().reg.records.find((r) => r.register_key === 'procurement' && r.state === 'entry')!;

/** 9403 (C3-01): picking the linked record in the entry form applies the active fills at once (entry targets, empty fields only, values re-read from the stored source record). */
describe('link fills on pick', () => {
  it('fills the empty fields of the linked order when the saved invoice picks it, and says so', async () => {
    await signIn('pm');
    // the seeded rules are OFF: turn the invoice number fill on, as the owner does in Settings
    const lf = await api.get<{ rows: { register_key: string; link_field: string; target_field: string; source_field: string; sort_order: number; is_active: boolean }[]; version: number }>('/settings/link-fills');
    await api.put('/settings/link-fills', { body: { reason: 'Turn on the invoice number fill', rows: lf.rows.map((r) => ({ ...r, is_active: r.target_field === 'latest_invoice_no' })) }, version: lf.version });
    const invoice = seedInvoice();
    const order = ENTRY_ORDER();
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })),
      http.get(`${API_BASE}/registers/invoices/${invoice.id}/related`, () => HttpResponse.json({ groups: [] })),
    );
    renderApp(<Routed />, { route: `/registers/invoices?record=${invoice.id}` });
    const u = userEvent.setup();
    await screen.findByTestId('reg-field-procurement_record_id');
    await waitFor(() => expect(screen.getByTestId('reg-field-procurement_record_id').tagName).toBe('SELECT')); // the link picker replaces the plain input once the declared links load
    await screen.findByText('WO-2026-007'); // the options query resolves after the select renders
    await u.selectOptions(screen.getByTestId('reg-field-procurement_record_id'), order.entity_id);
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/filled one empty field of the linked record/));
    expect(order.data.latest_invoice_no).toBe('INV-9');
    expect(order.data.latest_invoice_date).toBeUndefined(); // the second seeded rule stayed OFF
  });

  it('stays silent when every rule is OFF', async () => {
    await signIn('pm');
    const invoice = seedInvoice();
    const order = ENTRY_ORDER();
    let applied = 0;
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })),
      http.get(`${API_BASE}/registers/invoices/${invoice.id}/related`, () => HttpResponse.json({ groups: [] })),
      http.post(`${API_BASE}/registers/invoices/link-fills/apply`, () => { applied += 1; return HttpResponse.json({ filled: [] }); }),
    );
    renderApp(<Routed />, { route: `/registers/invoices?record=${invoice.id}` });
    const u = userEvent.setup();
    await screen.findByTestId('reg-field-procurement_record_id');
    await waitFor(() => expect(screen.getByTestId('reg-field-procurement_record_id').tagName).toBe('SELECT'));
    await screen.findByText('WO-2026-007');
    await u.selectOptions(screen.getByTestId('reg-field-procurement_record_id'), order.entity_id);
    await waitFor(() => expect(applied).toBe(1)); // the pick asks the door, the door fills nothing
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(order.data.latest_invoice_no).toBeUndefined();
  });

  it('does not ask the door for a record not yet saved (its values are not stored yet)', async () => {
    await signIn('pm');
    let applied = 0;
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: ENTRY_ORDER().entity_id, label: 'WO-2026-007' }] })),
      http.post(`${API_BASE}/registers/invoices/link-fills/apply`, () => { applied += 1; return HttpResponse.json({ filled: [] }); }),
    );
    renderApp(<Routed />, { route: '/registers/invoices' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-field-invoice_no'), 'INV-9');
    await u.selectOptions(await screen.findByTestId('reg-field-procurement_record_id'), ENTRY_ORDER().entity_id);
    await screen.findByTestId('reg-field-invoice_no');
    await new Promise((r) => setTimeout(r, 400));
    expect(applied).toBe(0);
  });
});
