/**
 * AI/Ask group A (2026-12-14): AI-10.02 three-way procurement match
 * (purchase order / goods receipt / invoice) with duplicate-invoice
 * detection as review flags. Pure deterministic rules, OFF by default.
 * AI never approves a purchase and never pays.
 */
export const AI_PROCUREMENT_DEFAULTS = { three_way_match: { enabled: false } } as const;

export interface ProcurementDoc {
  kind: 'purchase_order' | 'goods_receipt' | 'invoice';
  id: string; supplier: string; amount: number; quantity: number;
  po_ref?: string; invoice_no?: string; date: string;
}
export interface MatchResult {
  status: 'matched' | 'review';
  flags: string[];
  citations: string[];
  ai_may_approve: false;
  ai_may_pay: false;
}
export function threeWayMatch(po: ProcurementDoc, receipt: ProcurementDoc | null, invoice: ProcurementDoc, tolerancePercent = 0): MatchResult {
  const flags: string[] = [];
  if (!receipt) flags.push('missing_goods_receipt');
  if (invoice.po_ref !== po.id) flags.push('invoice_po_ref_mismatch');
  if (invoice.supplier !== po.supplier) flags.push('supplier_mismatch');
  const tol = (po.amount * tolerancePercent) / 100;
  if (Math.abs(invoice.amount - po.amount) > tol) flags.push('amount_mismatch');
  if (receipt && receipt.quantity !== invoice.quantity) flags.push('quantity_mismatch');
  if (receipt && receipt.quantity > po.quantity) flags.push('received_more_than_ordered');
  return {
    status: flags.length === 0 ? 'matched' : 'review', flags,
    citations: [po.id, ...(receipt ? [receipt.id] : []), invoice.id],
    ai_may_approve: false, ai_may_pay: false,
  };
}
export function duplicateInvoices(invoices: readonly ProcurementDoc[]): { invoice_no: string; supplier: string; ids: string[] }[] {
  const groups = new Map<string, ProcurementDoc[]>();
  for (const inv of invoices) {
    if (!inv.invoice_no) continue;
    const key = `${inv.supplier}::${inv.invoice_no}`;
    groups.set(key, [...(groups.get(key) ?? []), inv]);
  }
  return [...groups.values()].filter((g) => g.length > 1)
    .map((g) => ({ invoice_no: g[0]?.invoice_no ?? '', supplier: g[0]?.supplier ?? '', ids: g.map((i) => i.id) }));
}
