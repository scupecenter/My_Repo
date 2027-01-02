import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { CHECKLIST_KIND, pendingTicks, registerChecklistTick } from './fieldChecklist';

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

  const full = (item: string, done: boolean, group = 't1', state: FieldAction['state'] = 'waiting'): FieldAction => ({ id: `${group}-${item}-${done}-${state}`, kind: CHECKLIST_KIND, groupId: group, label: 'x', payload: { task_id: group, item_id: item, done }, createdAt: '', state, tries: 0 });
  it('pendingTicks: the last queued tick of an item wins, other tasks and sent ticks do not count', () => {
    const q = [full('i1', true), full('i1', false), full('i2', true), full('i3', true, 't2'), full('i4', true, 't1', 'done')];
    expect([...pendingTicks(q, 't1')]).toEqual([['i1', false], ['i2', true]]);
  });
  it('sends each tick to its item in the order made', async () => {
    const seen: [string, boolean][] = [];
    server.use(http.patch('*/tasks/:id/checklist/:item', async ({ params, request }) => {
      seen.push([`${String(params.id)}/${String(params.item)}`, ((await request.json()) as { done: boolean }).done]);
      return HttpResponse.json({ id: 'i1', done: true });
    }));
    const s = memoryStore();
    const mk = (item: string, done: boolean) => ({ kind: CHECKLIST_KIND, groupId: 't1', label: 'x', payload: { task_id: 't1', item_id: item, done } });
    await enqueue(s, mk('i1', true), LIM, () => new Date(Date.UTC(2026, 11, 1, 11, 0, 1)));
    await enqueue(s, mk('i1', false), LIM, () => new Date(Date.UTC(2026, 11, 1, 11, 0, 2)));
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 2, attention: 0, stopped: null });
    expect(seen).toEqual([['t1/i1', true], ['t1/i1', false]]);
  });
  it('a refused tick holds only the later ticks of its task; the network failing keeps it waiting', async () => {
    server.use(http.patch('*/tasks/:id/checklist/:item', ({ params }) => (params.id === 't1'
      ? HttpResponse.json({ type: 'x', title: 'Forbidden', status: 403, code: 'forbidden', detail: 'No access to this task.' }, { status: 403, headers: { 'Content-Type': 'application/problem+json' } })
      : HttpResponse.json({ id: 'i3', done: true }))));
    const s = memoryStore();
    const mk = (g: string, item: string) => ({ kind: CHECKLIST_KIND, groupId: g, label: 'x', payload: { task_id: g, item_id: item, done: true } });
    let n = 0; const at = () => new Date(Date.UTC(2026, 11, 1, 11, 0, n++));
    await enqueue(s, mk('t1', 'i1'), LIM, at); await enqueue(s, mk('t1', 'i2'), LIM, at); await enqueue(s, mk('t2', 'i3'), LIM, at);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.map((x) => x.state)).toEqual(['attention', 'attention', 'done']);
    expect(l[0]!.message).toBe('No access to this task.');
    expect(l[1]!.reason).toBe('earlier_failed');
    server.use(http.patch('*/tasks/:id/checklist/:item', () => HttpResponse.error()));
    const s2 = memoryStore();
    await enqueue(s2, mk('t2', 'i1'), LIM, at);
    expect((await syncOutbox(s2, apiSender)).stopped).toBe('offline');
    expect((await s2.list())[0]).toMatchObject({ state: 'waiting', tries: 1 });
  });
});
