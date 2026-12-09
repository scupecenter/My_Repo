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
  it('a saved record whose stored link does not name the picked order fills nothing (no echo)', async () => {
    await signIn('pm');
    const lf = await api.get<{ rows: { register_key: string; link_field: string; target_field: string; source_field: string; sort_order: number; is_active: boolean }[]; version: number }>('/settings/link-fills');
    await api.put('/settings/link-fills', { body: { reason: 'Turn on the invoice number fill', rows: lf.rows.map((r) => ({ ...r, is_active: r.target_field === 'latest_invoice_no' })) }, version: lf.version });
    const invoice = seedInvoice(); // stored WITHOUT a link
    const order = ENTRY_ORDER();
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })),
      http.get(`${API_BASE}/registers/invoices/${invoice.id}/related`, () => HttpResponse.json({ groups: [] })),
    );
    renderApp(<Routed />, { route: `/registers/invoices?record=${invoice.id}` });
    const u = userEvent.setup();
    await screen.findByTestId('reg-field-procurement_record_id');
    await waitFor(() => expect(screen.getByTestId('reg-field-procurement_record_id').tagName).toBe('SELECT'));
    await screen.findByText('WO-2026-007');
    await u.selectOptions(screen.getByTestId('reg-field-procurement_record_id'), order.entity_id);
    await waitFor(() => expect(invoice.data.procurement_record_id).toBeUndefined()); // the pick is not saved yet, so the stored source names no order
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(order.data.latest_invoice_no).toBeUndefined();
  });

  it('stays silent when every rule is OFF', async () => {
    await signIn('pm');
    const order = ENTRY_ORDER();
    let applied = 0;
    server.use(
      http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })),
      http.post(`${API_BASE}/registers/invoices/link-fills/apply`, () => { applied += 1; return HttpResponse.json({ filled: [] }); }),
    );
    renderApp(<Routed />, { route: '/registers/invoices' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'TR101');
    await u.click(await screen.findByTestId('reg-site-opt-TR101'));
    await u.type(screen.getByTestId('reg-field-invoice_no'), 'INV-9');
    await u.type(screen.getByTestId('reg-field-invoice_date'), '2026-10-01');
    await u.type(screen.getByTestId('reg-field-amount'), '1200');
    await waitFor(() => expect(screen.getByTestId('reg-field-procurement_record_id').tagName).toBe('SELECT'));
    await screen.findByText('WO-2026-007');
    await u.selectOptions(screen.getByTestId('reg-field-procurement_record_id'), order.entity_id);
    await u.click(screen.getByTestId('reg-save'));
    await waitFor(() => expect(applied).toBe(1)); // the first save asks the door, the door fills nothing
    expect(screen.queryAllByTestId('toast').every((x) => !/filled/.test(x.textContent ?? ''))).toBe(true);
    expect(order.data.latest_invoice_no).toBeUndefined();
  });

  it('applies the fills of the declared-link picks right after the first save of a new record', async () => {
    await signIn('pm');
    const lf = await api.get<{ rows: { register_key: string; link_field: string; target_field: string; source_field: string; sort_order: number; is_active: boolean }[]; version: number }>('/settings/link-fills');
    await api.put('/settings/link-fills', { body: { reason: 'Turn on the invoice number fill', rows: lf.rows.map((r) => ({ ...r, is_active: r.target_field === 'latest_invoice_no' })) }, version: lf.version });
    const order = ENTRY_ORDER();
    server.use(http.get(`${API_BASE}/registers/invoices/link-options/procurement_record_id`, () => HttpResponse.json({ items: [{ entity_id: order.entity_id, label: 'WO-2026-007' }] })));
    renderApp(<Routed />, { route: '/registers/invoices' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'TR101');
    await u.click(await screen.findByTestId('reg-site-opt-TR101'));
    await u.type(screen.getByTestId('reg-field-invoice_no'), 'INV-9');
    await u.type(screen.getByTestId('reg-field-invoice_date'), '2026-10-01');
    await u.type(screen.getByTestId('reg-field-amount'), '1200');
    await waitFor(() => expect(screen.getByTestId('reg-field-procurement_record_id').tagName).toBe('SELECT'));
    await screen.findByText('WO-2026-007');
    await u.selectOptions(screen.getByTestId('reg-field-procurement_record_id'), order.entity_id);
    await u.click(screen.getByTestId('reg-save'));
    await waitFor(() => expect(screen.getAllByTestId('toast').some((x) => /filled one empty field of the linked record/.test(x.textContent ?? ''))).toBe(true));
    expect(order.data.latest_invoice_no).toBe('INV-9');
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
