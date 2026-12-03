import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { CHECKLIST_KIND, registerChecklistTick } from './fieldChecklist';

const LIM = { max_queue: 10, max_photo_mb: 5 };
const url = `${API_BASE}/tasks/t1/checklist/i9`;
const action = (done: boolean): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: CHECKLIST_KIND, groupId: 't1', label: 'S-1 Fix the bracket: Torque checked', payload: { task_id: 't1', item_id: 'i9', done } });

describe('a checklist tick in the Field queue', () => {
  beforeEach(() => { clearFieldSenders(); registerChecklistTick(); });
  it('patches the item with done and the action id as Idempotency-Key', async () => {
    const calls: { body: unknown; key: string | null }[] = [];
    server.use(http.patch(url, async ({ request }) => { calls.push({ body: await request.json(), key: request.headers.get('Idempotency-Key') }); return HttpResponse.json({ id: 'i9', done: true }); }));
    const store = memoryStore();
    await enqueue(store, action(true), LIM);
    const r = await syncOutbox(store, apiSender);
    expect(r.sent).toBe(1);
    expect(calls[0]!.body).toEqual({ done: true });
    expect(calls[0]!.key).toBe((await store.list())[0]!.id);
  });
  it('untick sends done false; a removed item (404) needs attention and changes nothing', async () => {
    const calls: { body: unknown }[] = [];
    server.use(http.patch(url, async ({ request }) => { calls.push({ body: await request.json() }); return HttpResponse.json({ id: 'i9', done: false }); }));
    const store = memoryStore();
    await enqueue(store, action(false), LIM);
    expect((await syncOutbox(store, apiSender)).sent).toBe(1);
    expect(calls[0]!.body).toEqual({ done: false });
    server.use(http.patch(url, () => HttpResponse.json({ type: 'x', title: 'not found', status: 404, code: 'not_found', detail: 'The item is gone.' }, { status: 404, headers: { 'Content-Type': 'application/problem+json' } })));
    const store2 = memoryStore();
    await enqueue(store2, action(true), LIM);
    expect((await syncOutbox(store2, apiSender)).attention).toBe(1);
    expect((await store2.list())[0]).toMatchObject({ state: 'attention', reason: 'not_found', message: 'The item is gone.' });
  });
});
