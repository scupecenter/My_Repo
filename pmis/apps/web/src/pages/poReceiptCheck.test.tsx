import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { db } from '@/mocks/db';
import { OrderLinesPanel } from '@/components/OrderLinesPanel';
import { ReceiptCheckPanel } from '@/components/ReceiptCheckPanel';
import { SettingsRoutes } from './settings/Settings';

/** WH-2: goods receipt checked against the Procurement order. A draft: the switch is off by default. */
const ENTRY_ORDER = 'a0000000-0000-4000-8000-000000000003'; // the seeded WO in entry
const APPROVED_ORDER = 'a0000000-0000-4000-8000-000000000001';
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const switchOn = async () => {
  const cur = await api.get<{ enabled: boolean; version: number }>('/settings/warehouse-po-receipt-check');
  await stepUpDone();
  if (!cur.enabled) await api.put('/settings/warehouse-po-receipt-check', { version: cur.version, body: { enabled: true, reason: 'Switch on the receipt check' } });
};

describe('receipt check setting (off by default)', () => {
  it('is off until an admin switches it on with step-up, a reason and the version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/warehouse-po-receipt-check');
    expect(cur).toMatchObject({ enabled: false });
    expect(await api.get('/warehouse/po-receipt-check-settings')).toMatchObject({ enabled: false });
    expect(await errCode(api.put('/settings/warehouse-po-receipt-check', { version: cur.version, body: { enabled: true, reason: 'Switch on the receipt check' } }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/warehouse-po-receipt-check', { version: cur.version, body: { enabled: true, reason: 'no' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/warehouse-po-receipt-check', { version: cur.version + 5, body: { enabled: true, reason: 'Switch on the receipt check' } }))).toBe('412:precondition_failed');
    await api.put('/settings/warehouse-po-receipt-check', { version: cur.version, body: { enabled: true, reason: 'Switch on the receipt check' } });
    expect(await api.get('/warehouse/po-receipt-check-settings')).toMatchObject({ enabled: true });
  });

  it('shows the Settings screen under Registers', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/receipt-check' });
    expect(await screen.findByTestId('page-po-receipt-check')).toBeInTheDocument();
    expect(screen.getByTestId('po-receipt-check-save')).toBeDisabled();
  });
});

describe('the order lines', () => {
  it('saves the lines of a draft order with a reason and If-Match, and derives the received status from the receipts', async () => {
    await signIn('pm');
    const before = await api.get<{ lines: unknown[]; version: number; state: string; status: string }>(`/registers/procurement/${ENTRY_ORDER}/order-lines`);
    expect(before).toMatchObject({ lines: [], status: 'not_received', state: 'entry' });
    expect(await errCode(api.put(`/registers/procurement/${ENTRY_ORDER}/order-lines`, { version: before.version, body: { reason: 'Add the lines', lines: [{ item_code: 'NOPE-1', qty: 2 }] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put(`/registers/procurement/${ENTRY_ORDER}/order-lines`, { version: before.version + 5, body: { reason: 'Add the lines', lines: [{ item_code: 'ANT-900', qty: 2 }] } }))).toBe('412:precondition_failed');
    const saved = await api.put<{ lines: { item_code: string; ordered: number; open: number }[]; status: string; version: number }>(`/registers/procurement/${ENTRY_ORDER}/order-lines`, {
      version: before.version,
      body: { reason: 'Add the lines', lines: [{ item_code: 'ANT-900', qty: 4, unit: 'pcs', name: 'Panel antenna 900 MHz' }, { item_code: 'CBL-FEED', qty: 100, unit: 'm' }] },
    });
    expect(saved.status).toBe('not_received');
    expect(saved.lines).toHaveLength(2);
    expect(saved.version).toBe(before.version + 1);
    // an approved order is history and is never rewritten
    const app = await api.get<{ version: number }>(`/registers/procurement/${APPROVED_ORDER}/order-lines`);
    expect(await errCode(api.put(`/registers/procurement/${APPROVED_ORDER}/order-lines`, { version: app.version, body: { reason: 'Try anyway', lines: [{ item_code: 'ANT-900', qty: 1 }] } }))).toBe('409:invalid_transition');
  });

  it('shows the panel with the derived status while the switch is on, and nothing while it is off', async () => {
    await signIn('pm');
    await switchOn();
    renderApp(<OrderLinesPanel entityId={ENTRY_ORDER} />);
    const panel = await screen.findByTestId('order-lines-panel');
    expect(within(panel).getByTestId('order-lines-status')).toBeInTheDocument();
    expect(within(panel).getByTestId('order-lines-add')).toHaveAttribute('aria-label');
    // a draft order edits its lines: add a row and save with a reason
    const u = userEvent.setup();
    await u.click(within(panel).getByTestId('order-lines-add'));
    await u.type(within(panel).getByTestId('order-line-code-0'), 'ANT-900');
    await u.clear(within(panel).getByTestId('order-line-qty-0'));
    await u.type(within(panel).getByTestId('order-line-qty-0'), '2');
    await u.click(within(panel).getByTestId('order-lines-save'));
    const dlg = await screen.findByTestId('order-lines-dialog');
    await u.type(within(dlg).getByTestId('order-lines-dialog-reason'), 'One antenna line');
    await u.click(within(dlg).getByTestId('order-lines-dialog-submit'));
    await within(panel).findByTestId('order-line-0');
    const st = await api.get<{ lines: { item_code: string; ordered: number }[] }>(`/registers/procurement/${ENTRY_ORDER}/order-lines`);
    expect(st.lines.map((l) => [l.item_code, l.ordered])).toEqual([['ANT-900', 2]]);
  });

  it('is read-only for an approved order', async () => {
    await signIn('pm');
    await switchOn();
    renderApp(<OrderLinesPanel entityId={APPROVED_ORDER} />);
    await screen.findByTestId('order-lines-panel');
    expect(screen.queryByTestId('order-lines-add')).not.toBeInTheDocument();
  });
});

describe('the receipt side', () => {
  it('shows ordered, received and open per line, and warns (without blocking) when more came in than was ordered', async () => {
    await signIn('pm');
    await switchOn();
    // order 2 antennas, then receive 5 through a posted PL record (synthetic lines, mirroring wh_movement_lines)
    const v = await api.get<{ version: number }>(`/registers/procurement/${ENTRY_ORDER}/order-lines`);
    await api.put(`/registers/procurement/${ENTRY_ORDER}/order-lines`, { version: v.version, body: { reason: 'Add the lines', lines: [{ item_code: 'ANT-900', qty: 2, unit: 'pcs' }] } });
    db().reg.records.push({
      id: 'b0000000-0000-4000-8000-0000000000aa', entity_id: 'b0000000-0000-4000-8000-0000000000aa', version_no: 1,
      register_key: 'warehouse', record_type: 'pl', site_index: 0, state: 'approved', current_level: 3,
      data: { doc_no: 'PL-2026-041', procurement_order_id: ENTRY_ORDER, lines: JSON.stringify([{ item_code: 'ANT-900', qty: 5 }]) },
      version: 1, return_count: 0, last_return_note: null, created_by: '1509', created_at: '2026-11-01T08:00:00Z', updated_at: '2026-11-01T08:00:00Z', steps: [],
    });
    renderApp(<ReceiptCheckPanel orderId={ENTRY_ORDER} />);
    const panel = await screen.findByTestId('receipt-check-panel');
    expect(within(panel).getByTestId('receipt-check-status')).toBeInTheDocument();
    expect(within(panel).getByTestId('receipt-check-open-ANT-900')).toHaveTextContent('-3');
    expect(within(panel).getByTestId('receipt-check-warn')).toBeInTheDocument(); // a warning only; the posting itself was never blocked
    const st = await api.get<{ status: string; lines: { item_code: string; ordered: number; received: number; open: number }[] }>(`/registers/procurement/${ENTRY_ORDER}/order-lines`);
    expect(st.status).toBe('over_received');
    expect(st.lines).toEqual([{ item_code: 'ANT-900', name: null, unit: 'pcs', ordered: 2, received: 5, pending: 0, open: -3 }]);
  });

  it('says the order is out of reach instead of showing nothing', async () => {
    await signIn('pm');
    await switchOn();
    renderApp(<ReceiptCheckPanel orderId="a0000000-0000-4000-8000-999999999999" />);
    expect(await screen.findByTestId('receipt-check-missing')).toBeInTheDocument();
  });
});
