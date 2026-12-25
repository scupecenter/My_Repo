import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, pickSelect } from '@/test/utils';
import { AdvanceSelect, WarehouseOrderSelect } from './P4cPanels';

// C3-03 (preparatory): the order/advance pickers report the pick through the
// optional onPicked callback, so the record form can fill from the linked
// record once the RegisterDrawer wiring lands (after #2982 + #2987). Until
// then no caller passes onPicked and behavior is unchanged; these tests pin
// the callback contract itself. The option hooks are stubbed so the test does
// not depend on mock-server data.
vi.mock('@/api/p4c', () => ({
  useIssueRisks: () => ({ data: [] }),
  useRiskIssues: () => ({ data: [] }),
  useRiskCreateIssues: () => ({ mutate: () => {}, isPending: false, isError: false }),
  useDismantleOrders: () => ({ data: [] }),
  useDismantleRns: () => ({ data: [] }),
  useOrderReceipts: () => ({ data: [], isError: false }),
  useWarehouseOrders: () => ({
    data: [{ entity_id: 'order-1', po_wo_no: 'WO-1', pr_no: 'PR-1', external_party: { name: 'Contractor A' } }],
  }),
  useAdvanceOptions: () => ({
    data: [{ entity_id: 'advance-1', po_wo_no: 'WO-2', advance_kind: 'advance', disbursed_date: '2026-12-01' }],
  }),
  useInvoiceSuppliers: () => ({ data: [] }),
  useRegisterLinkOptions: () => ({ data: [] }),
  useRegisterLinkSuggest: () => ({ data: [] }),
  useOpticalFiberLegacyMigration: () => ({ mutate: () => {}, isPending: false, isError: false }),
  useSetOpticalFiberPurchaseRequests: () => ({ mutate: () => {}, isPending: false }),
}));

describe('C3-03 order/advance pickers report the pick (onPicked)', () => {
  it('WarehouseOrderSelect: choosing an order fires onChange then onPicked; clearing fires only onChange(null)', async () => {
    const onChange = vi.fn();
    const onPicked = vi.fn();
    const u = userEvent.setup();
    const { unmount } = renderApp(
      <WarehouseOrderSelect siteId={null} value="" onChange={onChange} onPicked={onPicked} editable />,
    );
    await pickSelect(u, screen.getByTestId('reg-field-procurement_order_id'), 'order-1');
    expect(onChange).toHaveBeenCalledWith('order-1');
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(onPicked).toHaveBeenCalledWith('order-1');

    onChange.mockClear();
    onPicked.mockClear();
    unmount();
    renderApp(
      <WarehouseOrderSelect siteId={null} value="order-1" onChange={onChange} onPicked={onPicked} editable />,
    );
    await pickSelect(u, screen.getByTestId('reg-field-procurement_order_id'), '');
    expect(onChange).toHaveBeenCalledWith(null);
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('AdvanceSelect: choosing an advance fires onChange then onPicked; clearing fires only onChange(null)', async () => {
    const onChange = vi.fn();
    const onPicked = vi.fn();
    const u = userEvent.setup();
    const { unmount } = renderApp(
      <AdvanceSelect siteId={null} value="" onChange={onChange} onPicked={onPicked} editable />,
    );
    await pickSelect(u, screen.getByTestId('reg-field-advance_id'), 'advance-1');
    expect(onChange).toHaveBeenCalledWith('advance-1');
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(onPicked).toHaveBeenCalledWith('advance-1');

    onChange.mockClear();
    onPicked.mockClear();
    unmount();
    renderApp(
      <AdvanceSelect siteId={null} value="advance-1" onChange={onChange} onPicked={onPicked} editable />,
    );
    await pickSelect(u, screen.getByTestId('reg-field-advance_id'), '');
    expect(onChange).toHaveBeenCalledWith(null);
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('works without onPicked (current main: no caller passes it yet)', async () => {
    const onChange = vi.fn();
    const u = userEvent.setup();
    renderApp(<WarehouseOrderSelect siteId={null} value="" onChange={onChange} editable />);
    await pickSelect(u, screen.getByTestId('reg-field-procurement_order_id'), 'order-1');
    expect(onChange).toHaveBeenCalledWith('order-1');
  });
});
