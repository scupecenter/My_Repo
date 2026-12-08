import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender, type SendOutcome } from './fieldSync';

/**
 * Field queue kind `po_receipt`: the person on site receives goods against a purchase order. Each queued action is one packing list
 * (POST /warehouse/movements, record type `pl`) with the order number in `procurement_order_id`; it waits for the normal warehouse approval
 * like any document. Nothing here is a new door: the server checks the person's rights again when the action is sent.
 * The action's group is the order number (the receipts of one order are sent in order and stop together when one needs attention);
 * its payload holds what the sender needs: { po, doc_no?, lines: [{ item_id, qty }] }.
 */
export const RECEIPT_KIND = 'po_receipt';
export interface ReceiptLine { item_id: string; code: string; name: string; qty: number }
export interface ReceiptPayload extends Record<string, unknown> { po: string; doc_no?: string; lines: ReceiptLine[] }

const dayOf = (iso: string): string => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function sendReceipt(a: FieldAction): Promise<SendOutcome> {
  const p = (a.payload ?? {}) as Partial<ReceiptPayload>;
  const lines = (p.lines ?? []).filter((l) => l && typeof l.item_id === 'string' && typeof l.qty === 'number' && l.qty > 0).slice(0, 500);
  if (!p.po || !lines.length) return { kind: 'refused', reason: 'unknown_kind', message: a.kind };
  await api.post('/warehouse/movements', {
    idempotencyKey: a.id,
    body: {
      record_type: 'pl',
      procurement_order_id: p.po.slice(0, 64),
      ...(p.doc_no ? { doc_no: p.doc_no.slice(0, 80) } : {}),
      doc_date: dayOf(a.createdAt),
      txn_status: 'Received',
      lines: lines.map((l) => ({ item_id: l.item_id, qty: l.qty })),
    },
  });
  return { kind: 'ok' };
}

/** Registers the sender. Called by the Field screen; apiSender maps a thrown ApiError to the shared outcome. */
export const registerReceipt = (): void => registerFieldSender(RECEIPT_KIND, sendReceipt);
