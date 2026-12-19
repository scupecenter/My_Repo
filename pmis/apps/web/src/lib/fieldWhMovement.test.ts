import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender } from './fieldSync';

// ENG-6 on the generalised queue (WH-5 base): the warehouse note is sent by a registered sender, once, with its action id as Idempotency-Key.
describe('warehouse note on the generalised queue', () => {
  it('posts the movement with the action id as Idempotency-Key; a refusal needs attention', async () => {
    const seen: { key: string | null; body: unknown }[] = [];
    let refuse = false;
    server.use(http.post('*/warehouse/movements', async ({ request }) => {
      seen.push({ key: request.headers.get('Idempotency-Key'), body: await request.json() });
      return refuse ? HttpResponse.json({ type: 'x', title: 'No', status: 403, code: 'forbidden', detail: 'No right.' }, { status: 403 }) : HttpResponse.json({ id: 'm' }, { status: 201 });
    }));
    const s = memoryStore();
    const r = (await enqueue(s, { kind: 'wh_movement', snagId: 'wh-1', snagLabel: 'TE_DN S1', movement: { record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 2, item_label: 'X' }] } }, { max_queue: 5, max_photo_mb: 1 })) as { ok: true; action: FieldAction };
    expect(await apiSender(r.action)).toEqual({ kind: 'ok' });
    expect(seen[0]).toEqual({ key: r.action.id, body: { record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 2 }] } });
    refuse = true;
    expect(await apiSender(r.action)).toEqual({ kind: 'refused', reason: 'forbidden', message: 'No right.' });
  });
});
