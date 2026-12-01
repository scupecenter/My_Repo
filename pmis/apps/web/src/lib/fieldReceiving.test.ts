import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { RECEIPT_KIND, receiptAction, receiptPayload } from './fieldReceiving';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, syncOutbox } from './fieldSync';

// WH-5: the receiving outbox. A receipt is a queued action of kind "po_receipt", sent with POST /warehouse/movements (record type pl) and its action id as Idempotency-Key.
const LIM = { max_queue: 5, max_photo_mb: 1 };
let n = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1, 11, 0, n++));
const P = { orderId: 'o-1', docNo: ' DN-7 ', lines: [{ item_id: 'i-1', qty: 4, item_label: 'TW-1' }] };

describe('field receiving outbox', () => {
  it('builds one group per order and rejects a payload without usable lines', () => {
    const a = receiptAction(P, 'PO-9');
    expect(a).toMatchObject({ kind: RECEIPT_KIND, groupId: 'po-o-1', label: 'PO-9' });
    const full = { ...a, id: 'x', createdAt: '', state: 'waiting', tries: 0 } as FieldAction;
    expect(receiptPayload(full)?.lines).toHaveLength(1);
    expect(receiptPayload({ ...full, payload: { orderId: 'o-1', lines: [] } })).toBeNull();
    expect(receiptPayload({ ...full, payload: { orderId: 'o-1', lines: [{ item_id: 'i', qty: 0 }] } })).toBeNull();
  });

  it('sends a pl document naming the order, without the labels, with the action id as Idempotency-Key', async () => {
    const seen: { key: string | null; body: Record<string, unknown> }[] = [];
    server.use(http.post('*/warehouse/movements', async ({ request }) => {
      seen.push({ key: request.headers.get('Idempotency-Key'), body: (await request.json()) as Record<string, unknown> });
      return HttpResponse.json({ id: 'm1' }, { status: 201 });
    }));
    const s = memoryStore();
    const r1 = (await enqueue(s, receiptAction(P, 'PO-9'), LIM, tick)) as { ok: true; action: FieldAction };
    const r = await syncOutbox(s, apiSender);
    expect(r).toEqual({ sent: 1, attention: 0, stopped: null });
    expect(seen[0]!.key).toBe(r1.action.id);
    expect(seen[0]!.body).toEqual({ record_type: 'pl', procurement_order_id: 'o-1', doc_no: 'DN-7', lines: [{ item_id: 'i-1', qty: 4 }] });
  });

  it('a refused receipt needs attention with the server words and holds the later receipts of that order only', async () => {
    server.use(http.post('*/warehouse/movements', async ({ request }) => {
      const b = (await request.json()) as { procurement_order_id: string };
      return b.procurement_order_id === 'o-1'
        ? HttpResponse.json({ type: 'x', title: 'Unprocessable', status: 422, code: 'order_closed', detail: 'The order is closed.' }, { status: 422 })
        : HttpResponse.json({ id: 'm2' }, { status: 201 });
    }));
    const s = memoryStore();
    await enqueue(s, receiptAction(P, 'A'), LIM, tick);
    await enqueue(s, receiptAction(P, 'A'), LIM, tick);
    await enqueue(s, receiptAction({ ...P, orderId: 'o-2' }, 'B'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.map((x) => x.state)).toEqual(['attention', 'attention', 'done']);
    expect(l[0]!.message).toBe('The order is closed.');
    expect(l[1]!.reason).toBe('earlier_failed');
  });
});
