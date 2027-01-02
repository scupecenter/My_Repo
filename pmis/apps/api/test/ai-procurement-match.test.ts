import { describe, expect, it } from 'vitest';
import { AI_PROCUREMENT_DEFAULTS, duplicateInvoices, threeWayMatch, type ProcurementDoc } from '../src/pmo-baseline/ai-procurement-match.rules';

const po: ProcurementDoc = { kind: 'purchase_order', id: 'PO-1', supplier: 'Acme', amount: 1000, quantity: 10, date: '2026-12-01' };
const receipt: ProcurementDoc = { kind: 'goods_receipt', id: 'GR-1', supplier: 'Acme', amount: 1000, quantity: 10, po_ref: 'PO-1', date: '2026-12-05' };
const invoice: ProcurementDoc = { kind: 'invoice', id: 'INV-1', supplier: 'Acme', amount: 1000, quantity: 10, po_ref: 'PO-1', invoice_no: 'A-77', date: '2026-12-06' };
describe('AI-10.02 three-way match (off by default)', () => {
  it('defaults off; clean match cited, AI never approves or pays', () => {
    expect(AI_PROCUREMENT_DEFAULTS.three_way_match.enabled).toBe(false);
    const m = threeWayMatch(po, receipt, invoice);
    expect(m.status).toBe('matched'); expect(m.citations).toEqual(['PO-1', 'GR-1', 'INV-1']);
    expect(m.ai_may_approve).toBe(false); expect(m.ai_may_pay).toBe(false);
  });
  it('planted discrepancies are all flagged for review', () => {
    const m = threeWayMatch(po, null, { ...invoice, amount: 1200, po_ref: 'PO-9', supplier: 'Other' });
    expect(m.status).toBe('review');
    expect(m.flags).toEqual(expect.arrayContaining(['missing_goods_receipt', 'invoice_po_ref_mismatch', 'supplier_mismatch', 'amount_mismatch']));
    const q = threeWayMatch(po, { ...receipt, quantity: 12 }, invoice);
    expect(q.flags).toEqual(expect.arrayContaining(['quantity_mismatch', 'received_more_than_ordered']));
  });
  it('duplicate invoice numbers per supplier are detected', () => {
    const dups = duplicateInvoices([invoice, { ...invoice, id: 'INV-2' }, { ...invoice, id: 'INV-3', supplier: 'Beta' }]);
    expect(dups).toEqual([{ invoice_no: 'A-77', supplier: 'Acme', ids: ['INV-1', 'INV-2'] }]);
  });
});
