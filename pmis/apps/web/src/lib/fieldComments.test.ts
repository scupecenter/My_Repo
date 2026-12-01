import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { COMMENT_KIND, commentAction, commentPayload } from './fieldComments';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, syncOutbox } from './fieldSync';

// WH-5: the comments outbox. A comment is a queued action of kind "comment", sent with POST /tasks/{id}/comments and its action id as Idempotency-Key.
const LIM = { max_queue: 5, max_photo_mb: 1 };
let n = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1, 10, 0, n++));
const URL_RE = /\/tasks\/([^/]+)\/comments$/;

describe('field comments outbox', () => {
  it('builds one group per task and keeps plain JSON', () => {
    const a = commentAction('t1', 'Done early', 'S1 Pour');
    expect(a).toEqual({ kind: COMMENT_KIND, groupId: 'task-t1', label: 'S1 Pour', payload: { taskId: 't1', body: 'Done early' } });
    expect(commentPayload({ ...a, id: 'x', createdAt: '', state: 'waiting', tries: 0 } as FieldAction)).toEqual({ taskId: 't1', body: 'Done early' });
    expect(commentPayload({ ...a, payload: { taskId: 't1', body: '  ' }, id: 'x', createdAt: '', state: 'waiting', tries: 0 } as FieldAction)).toBeNull();
  });

  it('sends the text to the task with the action id as Idempotency-Key, in the order written', async () => {
    const seen: { task: string; key: string | null; body: string }[] = [];
    server.use(http.post('*/tasks/:id/comments', async ({ params, request }) => {
      seen.push({ task: String(params.id), key: request.headers.get('Idempotency-Key'), body: ((await request.json()) as { body: string }).body });
      return HttpResponse.json({ id: 'c1' }, { status: 201 });
    }));
    const s = memoryStore();
    const one = (await enqueue(s, commentAction('t1', 'First', 'S1'), LIM, tick)) as { ok: true; action: FieldAction };
    await enqueue(s, commentAction('t1', 'Second', 'S1'), LIM, tick);
    const r = await syncOutbox(s, apiSender);
    expect(r).toEqual({ sent: 2, attention: 0, stopped: null });
    expect(seen.map((x) => [x.task, x.body])).toEqual([['t1', 'First'], ['t1', 'Second']]);
    expect(seen[0]!.key).toBe(one.action.id);
    expect(seen[1]!.key).not.toBe(seen[0]!.key);
  });

  it('a refused comment needs attention with the server words and holds only the later comments of that task', async () => {
    server.use(http.post('*/tasks/:id/comments', ({ params }) => (params.id === 't1'
      ? HttpResponse.json({ type: 'x', title: 'Forbidden', status: 403, code: 'forbidden', detail: 'No access to this task.' }, { status: 403 })
      : HttpResponse.json({ id: 'c2' }, { status: 201 }))));
    const s = memoryStore();
    await enqueue(s, commentAction('t1', 'A', 'S1'), LIM, tick);
    await enqueue(s, commentAction('t1', 'B', 'S1'), LIM, tick);
    await enqueue(s, commentAction('t2', 'C', 'S2'), LIM, tick);
    const r = await syncOutbox(s, apiSender);
    expect(r).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.map((x) => x.state)).toEqual(['attention', 'attention', 'done']);
    expect(l[0]!.message).toBe('No access to this task.');
    expect(l[1]!.reason).toBe('earlier_failed');
  });

  it('keeps the comment waiting when the network fails', async () => {
    server.use(http.post('*/tasks/:id/comments', () => HttpResponse.error()));
    const s = memoryStore();
    await enqueue(s, commentAction('t1', 'A', 'S1'), LIM, tick);
    const r = await syncOutbox(s, apiSender);
    expect(r.stopped).toBe('offline');
    expect((await s.list())[0]).toMatchObject({ state: 'waiting', tries: 1 });
    expect(URL_RE.test('/tasks/t1/comments')).toBe(true);
  });
});
