import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { SNAG_STATUS_KIND, registerSnagStatus } from './fieldSnagStatus';

const LIM = { max_queue: 10, max_photo_mb: 5 };
const url = `${API_BASE}/snags/g1`;
const action = (note?: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: SNAG_STATUS_KIND, groupId: 'g1', label: 'S-1 Cracked weld', payload: { snag_id: 'g1', ...(note ? { note } : {}) } });

async function run(state: string, note?: string) {
  const posts: { body: unknown; version: string | null; key: string | null }[] = [];
  server.use(
    http.get(url, () => HttpResponse.json({ id: 'g1', state, version: 7 })),
    http.post(`${url}/submit`, async ({ request }) => { posts.push({ body: request.headers.get('Content-Type')?.includes('json') ? await request.json() : null, version: request.headers.get('If-Match'), key: request.headers.get('Idempotency-Key') }); return HttpResponse.json({ id: 'g1' }); }),
  );
  const store = memoryStore();
  await enqueue(store, action(note), LIM);
  const r = await syncOutbox(store, apiSender);
  return { r, posts, a: (await store.list())[0]! };
}

describe('a snag fix submission with a note in the Field queue', () => {
  beforeEach(() => { clearFieldSenders(); registerSnagStatus(); });
  it('submits with the note, the read version and the action id', async () => {
    const { r, posts, a } = await run('fix_submitted', 'Fixed with a new bracket, torque checked.');
    expect(r.sent).toBe(1);
    expect(posts[0]!.body).toEqual({ note: 'Fixed with a new bracket, torque checked.' });
    expect(posts[0]!.version).toContain('7');
    expect(posts[0]!.key).toBe(a.id);
  });
  it('shares the submit rules: already in review is done without a write, cancelled needs attention', async () => {
    expect((await run('in_review')).posts).toHaveLength(0);
    const back = await run('cancelled');
    expect(back.posts).toHaveLength(0);
    expect(back.a).toMatchObject({ state: 'attention', reason: 'already_changed' });
  });
  it('waits behind a queued photo of the same snag', async () => {
    server.use(
      http.get(url, () => HttpResponse.json({ id: 'g1', state: 'fix_submitted', version: 7 })),
      http.post(`${url}/submit`, () => HttpResponse.json({ id: 'g1' })),
      http.post(`${url}/photos`, () => HttpResponse.json({ type: 'x', title: 'gone', status: 413, code: 'too_large', detail: 'The photo is too large.' }, { status: 413, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    const store = memoryStore();
    await enqueue(store, { kind: 'snag_photo', snagId: 'g1', snagLabel: 'S-1', blob: new Blob(['x']), fileName: 'p.jpg' }, LIM);
    await enqueue(store, action('note'), LIM);
    const r = await syncOutbox(store, apiSender);
    expect(r.attention).toBe(2);
    const list = await store.list();
    expect(list.find((a) => a.kind === SNAG_STATUS_KIND)).toMatchObject({ state: 'attention', reason: 'earlier_failed' });
  });
});
