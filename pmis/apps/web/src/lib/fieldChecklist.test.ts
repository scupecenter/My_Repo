import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { pendingTicks, TICK_KIND, tickAction, tickPayload } from './fieldChecklist';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, syncOutbox } from './fieldSync';

// WH-5: the checklist outbox. A tick is a queued action of kind "checklist_tick", sent with PATCH /tasks/{id}/checklist/{item} and {done}.
const LIM = { max_queue: 5, max_photo_mb: 1 };
let n = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1, 11, 0, n++));
const full = (a: ReturnType<typeof tickAction>, state: FieldAction['state'] = 'waiting'): FieldAction => ({ ...a, id: `x${n++}`, createdAt: '', state, tries: 0 });

describe('field checklist outbox', () => {
  it('builds one group per task and keeps plain JSON', () => {
    const a = tickAction('t1', 'i1', true, 'S1 Pour - Rebar');
    expect(a).toEqual({ kind: TICK_KIND, groupId: 'task-t1', label: 'S1 Pour - Rebar', payload: { taskId: 't1', itemId: 'i1', done: true } });
    expect(tickPayload(full(a))).toEqual({ taskId: 't1', itemId: 'i1', done: true });
    expect(tickPayload({ ...full(a), payload: { taskId: 't1', itemId: 'i1' } })).toBeNull();
  });

  it('the last waiting tick of an item wins, and sent ticks no longer count', () => {
    const q = [full(tickAction('t1', 'i1', true, 'a')), full(tickAction('t1', 'i1', false, 'a')), full(tickAction('t1', 'i2', true, 'b')), full(tickAction('t2', 'i3', true, 'c')), full(tickAction('t1', 'i4', true, 'd'), 'done')];
    expect([...pendingTicks(q, 't1')]).toEqual([['i1', false], ['i2', true]]);
  });

  it('sends each tick to its item in the order made', async () => {
    const seen: [string, boolean][] = [];
    server.use(http.patch('*/tasks/:id/checklist/:item', async ({ params, request }) => {
      seen.push([`${String(params.id)}/${String(params.item)}`, ((await request.json()) as { done: boolean }).done]);
      return HttpResponse.json({ id: 'i1', done: true });
    }));
    const s = memoryStore();
    await enqueue(s, tickAction('t1', 'i1', true, 'a'), LIM, tick);
    await enqueue(s, tickAction('t1', 'i1', false, 'a'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 2, attention: 0, stopped: null });
    expect(seen).toEqual([['t1/i1', true], ['t1/i1', false]]);
  });

  it('a refused tick needs attention with the server words and holds only the later ticks of that task', async () => {
    server.use(http.patch('*/tasks/:id/checklist/:item', ({ params }) => (params.id === 't1'
      ? HttpResponse.json({ type: 'x', title: 'Forbidden', status: 403, code: 'forbidden', detail: 'No access to this task.' }, { status: 403 })
      : HttpResponse.json({ id: 'i3', done: true }))));
    const s = memoryStore();
    await enqueue(s, tickAction('t1', 'i1', true, 'a'), LIM, tick);
    await enqueue(s, tickAction('t1', 'i2', true, 'b'), LIM, tick);
    await enqueue(s, tickAction('t2', 'i3', true, 'c'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.map((x) => x.state)).toEqual(['attention', 'attention', 'done']);
    expect(l[0]!.message).toBe('No access to this task.');
    expect(l[1]!.reason).toBe('earlier_failed');
  });

  it('keeps the tick waiting when the network fails', async () => {
    server.use(http.patch('*/tasks/:id/checklist/:item', () => HttpResponse.error()));
    const s = memoryStore();
    await enqueue(s, tickAction('t1', 'i1', true, 'a'), LIM, tick);
    expect((await syncOutbox(s, apiSender)).stopped).toBe('offline');
    expect((await s.list())[0]).toMatchObject({ state: 'waiting', tries: 1 });
  });
});
