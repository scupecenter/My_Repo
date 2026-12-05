import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { invoices, recId } from '@/mocks/registersData';
import { AdvanceSelect, LinkedDerivedPreview, WarehouseOrderSelect, resolveLinkedPreview } from './P4cPanels';
import { RegisterDrawer } from './RegisterDrawer';
import type { RegisterRecord } from '@/api/types';

const order = (over: Partial<RegisterRecord> = {}): RegisterRecord => ({
  id: recId(16), entity_id: recId(16), register_key: 'procurement', record_type: 'wo', site_id: null, site_code: null,
  region_id: null, state: 'approved', data: { pr_no: 'PR-2026-061', po_wo_no: 'WO-2026-061' },
  external_party: { id: 'e0000000-0000-4000-8000-000000000061', name: 'Desert Lift Services (synthetic)', type: 'cw_contractor' },
  version: 1, ...over,
} as RegisterRecord);

describe('C3-03 + F11 linked-record derived preview', () => {
  it('resolves the seeded procurement outputs (contractor + PR No.) for a linked order', () => {
    expect(resolveLinkedPreview('issues', 'procurement_order_id', 'procurement', order())).toEqual([
      { output: 'procurement_contractor', value: 'Desert Lift Services (synthetic)' },
      { output: 'procurement_pr_no', value: 'PR-2026-061' },
    ]);
  });
  it('shows nothing for a register with no derive rule on the link (invoices, change control)', () => {
    expect(resolveLinkedPreview('invoices', 'procurement_record_id', 'procurement', order())).toEqual([]);
    expect(resolveLinkedPreview('change_control', 'procurement_order_id', 'procurement', order())).toEqual([]);
  });
  it('shows nothing without a linked record, or for another target register', () => {
    expect(resolveLinkedPreview('issues', 'procurement_order_id', 'procurement', null)).toEqual([]);
    expect(resolveLinkedPreview('issues', 'risk_entity_id', 'risks', order())).toEqual([]);
  });
  it('renders the preview read-only under a picked link', async () => {
    await signIn('pm');
    renderApp(<LinkedDerivedPreview registerKey="issues" linkField="procurement_order_id" targetRegister="procurement" value={recId(16)} />);
    const box = await screen.findByTestId('reg-derived-preview-procurement_order_id', undefined, { timeout: 3000 });
    expect(box).toHaveTextContent('Desert Lift Services (synthetic)');
    expect(box).toHaveTextContent('PR-2026-061');
    expect(box).toHaveTextContent('Read-only preview');
  });
});

describe('C3-02 order picker in the record form', () => {
  it('a new invoices record shows the warehouse order picker instead of the generic link select', async () => {
    await signIn('pm');
    renderApp(<RegisterDrawer def={invoices} recordId="new" onClose={() => {}} onOpen={() => {}} />);
    expect(await screen.findByTestId('reg-warehouse-order', undefined, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByTestId('reg-link-select-procurement_record_id')).toBeNull();
  }, 20_000);
});

describe('C3-03 fill-on-pick fires from the order and advance pickers', () => {
  const pick = async (id: string) => {
    const el = await screen.findByTestId(id, undefined, { timeout: 15000 });
    const sel = el as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1), { timeout: 15000 });
    return sel;
  };
  it('the order picker calls onPicked with the chosen entity, not when cleared', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/warehouse/order-options`, () => HttpResponse.json({ items: [{ entity_id: 'ord-1', record_id: 'r1', pr_no: 'PR-1', po_wo_no: 'PO-1' }] })));
    const calls: string[] = [];
    const changes: (string | null)[] = [];
    renderApp(<WarehouseOrderSelect siteId={null} value={null} onChange={(v) => changes.push(v)} onPicked={(id) => calls.push(id)} editable />);
    const sel = await pick('reg-field-procurement_order_id');
    const u = userEvent.setup();
    const first = sel.options[1]!.value;
    await u.selectOptions(sel, first);
    expect(calls).toEqual([first]);
    await u.selectOptions(sel, '');
    expect(calls).toEqual([first]);
    expect(changes.at(-1)).toBeNull();
  }, 40_000);
  it('the advance picker calls onPicked with the chosen advance', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/financial_advances/advance-options`, () => HttpResponse.json({ items: [{ entity_id: 'adv-1', advance_kind: 'travel' }] })));
    const calls: string[] = [];
    renderApp(<AdvanceSelect siteId={null} value={null} onChange={() => undefined} onPicked={(id) => calls.push(id)} editable />);
    const sel = await pick('reg-field-advance_id');
    await userEvent.setup().selectOptions(sel, sel.options[1]!.value);
    expect(calls).toHaveLength(1);
  }, 40_000);
});
