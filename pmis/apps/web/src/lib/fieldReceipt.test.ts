import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { RECEIPT_KIND, registerReceipt } from './fieldReceipt';

const LIM = { max_queue: 10, max_photo_mb: 5 };
const url = `${API_BASE}/warehouse/movements`;
const lines = [{ item_id: 'i1', code: 'ANT-9', name: 'Antenna', qty: 4 }, { item_id: 'i2', code: 'CBL-1', name: 'Cable', qty: 120 }];
const action = (po: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: RECEIPT_KIND, groupId: po, label: po, payload: { po, doc_no: 'PL-77', lines } });

async function run(po: string, answer?: (posts: { body: never; key: string | null }[]) => ReturnType<typeof HttpResponse.json>) {
  const posts: { body: never; key: string | null }[] = [];
  server.use(http.post(url, async ({ request }) => {
    posts.push({ body: (await request.json()) as never, key: request.headers.get('Idempotency-Key') });
    return answer ? answer(posts) : HttpResponse.json({ id: 'm1', version: 1 }, { status: 201 });
  }));
  const store = memoryStore();
  await enqueue(store, action(po), LIM, () => new Date(2026, 11, 2, 9, 0, 0));
  const r = await syncOutbox(store, apiSender);
  return { r, posts, a: (await store.list())[0]! };
}

describe('receiving against a purchase order in the Field queue', () => {
  beforeEach(() => { clearFieldSenders(); registerReceipt(); });
  it('posts one packing list with the order number, the day it was pressed, the lines and the action id as Idempotency-Key', async () => {
    const { r, posts, a } = await run('PO-2026-114');
    expect(r.sent).toBe(1);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ record_type: 'pl', procurement_order_id: 'PO-2026-114', doc_no: 'PL-77', doc_date: '2026-12-02', txn_status: 'Received', lines: [{ item_id: 'i1', qty: 4 }, { item_id: 'i2', qty: 120 }] });
    expect(posts[0]!.key).toBe(a.id);
  });
  it('a refused post (422) needs attention with the server words and changes nothing', async () => {
    const { r, a } = await run('PO-2026-114', () => HttpResponse.json({ type: 'x', title: 'invalid', status: 422, code: 'unknown_item', detail: 'Item i9 is not known.' }, { status: 422, headers: { 'Content-Type': 'application/problem+json' } }));
    expect(r.attention).toBe(1);
    expect(a).toMatchObject({ state: 'attention', reason: 'unknown_item', message: 'Item i9 is not known.' });
  });
  it('a second receipt of the same order waits behind one that needs attention', async () => {
    server.use(
      http.post(url, () => HttpResponse.json({ type: 'x', title: 'forbidden', status: 403, code: 'module_forbidden', detail: 'No warehouse right.' }, { status: 403, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    const store = memoryStore();
    await enqueue(store, action('PO-1'), LIM);
    await enqueue(store, action('PO-1'), LIM);
    await enqueue(store, action('PO-2'), LIM);
    const r = await syncOutbox(store, apiSender);
    expect(r.attention).toBe(3);
    const list = await store.list();
    expect(list.filter((a) => a.reason === 'earlier_failed')).toHaveLength(1);
    // a refusal of one order never blocks another order
    expect(list.find((a) => a.groupId === 'PO-2')).toMatchObject({ state: 'attention', reason: 'module_forbidden' });
  });
});
