import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { COMMENT_KIND, registerComment } from './fieldComment';

const LIM = { max_queue: 10, max_photo_mb: 5 };
const url = `${API_BASE}/tasks/t1/comments`;
const action = (): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: COMMENT_KIND, groupId: 't1', label: 'S-1 Fix the bracket', payload: { task_id: 't1', body: 'The bracket is loose on the north leg.' } });

describe('a task comment in the Field queue', () => {
  beforeEach(() => { clearFieldSenders(); registerComment(); });
  it('posts the comment to the task with the action id as Idempotency-Key', async () => {
    const posts: { body: unknown; key: string | null }[] = [];
    server.use(http.post(url, async ({ request }) => { posts.push({ body: await request.json(), key: request.headers.get('Idempotency-Key') }); return HttpResponse.json({ id: 'c1' }, { status: 201 }); }));
    const store = memoryStore();
    await enqueue(store, action(), LIM);
    const r = await syncOutbox(store, apiSender);
    expect(r.sent).toBe(1);
    expect(posts[0]!.body).toEqual({ body: 'The bracket is loose on the north leg.' });
    expect(posts[0]!.key).toBe((await store.list())[0]!.id);
  });
  it('a refused comment (403) needs attention with the server words and changes nothing', async () => {
    server.use(http.post(url, () => HttpResponse.json({ type: 'x', title: 'forbidden', status: 403, code: 'module_forbidden', detail: 'No right on this task.' }, { status: 403, headers: { 'Content-Type': 'application/problem+json' } })));
    const store = memoryStore();
    await enqueue(store, action(), LIM);
    const r = await syncOutbox(store, apiSender);
    expect(r.attention).toBe(1);
    expect((await store.list())[0]).toMatchObject({ state: 'attention', reason: 'module_forbidden', message: 'No right on this task.' });
  });
  it('an empty body is never sent', async () => {
    const posts: unknown[] = [];
    server.use(http.post(url, async ({ request }) => { posts.push(await request.json()); return HttpResponse.json({ id: 'c1' }, { status: 201 }); }));
    const store = memoryStore();
    await enqueue(store, { kind: COMMENT_KIND, groupId: 't1', label: 'x', payload: { task_id: 't1', body: '   ' } }, LIM);
    const r = await syncOutbox(store, apiSender);
    expect(posts).toHaveLength(0);
    expect(r.attention).toBe(1);
  });
});
