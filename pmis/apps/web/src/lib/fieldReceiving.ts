import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender } from './fieldSync';

/**
 * Field mode receiving outbox (WH-5, contract 0.15.1596). A receipt against a Procurement order made on the device is a queued action of kind "po_receipt": it is
 * sent with POST /warehouse/movements (record type pl, procurement_order_id), the action id as Idempotency-Key. The document then waits for the normal approval and
 * posts stock only then. Receipts of one order go in the order written. The server checks the rights again; nothing here is a permission.
 */
export const RECEIPT_KIND = 'po_receipt';

export interface ReceiptLine { item_id: string; qty: number; item_label?: string }
export interface ReceiptPayload { orderId: string; docNo?: string; remark?: string; lines: ReceiptLine[] }

export function receiptAction(p: ReceiptPayload, label: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> {
  return { kind: RECEIPT_KIND, groupId: `po-${p.orderId}`, label, payload: { ...p } };
}

export function receiptPayload(a: FieldAction): ReceiptPayload | null {
  const p = a.payload as Partial<ReceiptPayload> | undefined;
  if (!p || typeof p.orderId !== 'string' || !Array.isArray(p.lines) || p.lines.length === 0) return null;
  if (!p.lines.every((l) => l && typeof l.item_id === 'string' && typeof l.qty === 'number' && l.qty > 0)) return null;
  return { orderId: p.orderId, docNo: p.docNo, remark: p.remark, lines: p.lines };
}

registerFieldSender(RECEIPT_KIND, async (a) => {
  const p = receiptPayload(a);
  if (!p) return { kind: 'skip', note: 'no lines' };
  await api.post('/warehouse/movements', {
    body: {
      record_type: 'pl',
      procurement_order_id: p.orderId,
      ...(p.docNo?.trim() ? { doc_no: p.docNo.trim() } : {}),
      ...(p.remark?.trim() ? { remark: p.remark.trim() } : {}),
      lines: p.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })),
    },
    idempotencyKey: a.id,
  });
  return { kind: 'ok' };
});
