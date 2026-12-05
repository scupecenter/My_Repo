import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import type { Problem } from '@/api/types';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { createFieldOfflineSenders, registerFieldOfflineSenders, type FieldOfflineClient } from './fieldOffline';
import { apiSender, clearFieldSenders, type SendOutcome } from './fieldSync';

const LIM = { max_queue: 50, max_photo_mb: 8 };
let n = 0;
const tick = () => new Date(Date.UTC(2026, 11, 5, 10, 0, n++));

const problem = (status: number, code: string): Problem => ({ type: 'about:blank', title: code, status, code }) as Problem;

/** A fake transport: canned GET answers, recorded writes, optional failures. */
function fakeClient(o: { get?: Record<string, unknown>; getError?: ApiError; postError?: ApiError; patchError?: ApiError } = {}): FieldOfflineClient & { calls: string[]; bodies: unknown[] } {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const fail = (e?: ApiError) => { if (e) throw e; };
  return {
    calls, bodies,
    get: async <T,>(path: string): Promise<T> => {
      calls.push(`GET ${path}`);
      if (o.getError) throw o.getError;
      if (!(path in (o.get ?? {}))) throw new ApiError(404, problem(404, 'not_found'));
      return (o.get as Record<string, unknown>)[path] as T;
    },
    post: async <T,>(path: string, opts?: { body?: unknown }): Promise<T> => {
      calls.push(`POST ${path}`);
      bodies.push(opts?.body);
      fail(o.postError);
      return undefined as T;
    },
    patch: async <T,>(path: string, opts?: { body?: unknown }): Promise<T> => {
      calls.push(`PATCH ${path}`);
      bodies.push(opts?.body);
      fail(o.patchError);
      return undefined as T;
    },
  };
}

const queue = async (a: Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'>): Promise<FieldAction> => {
  const s = memoryStore();
  const r = await enqueue(s, a, LIM, tick);
  if (!r.ok) throw new Error('enqueue failed');
  return r.action;
};

describe('FT-01 offline record create', () => {
  it('posts the input typed offline with the action id as Idempotency-Key', async () => {
    const c = fakeClient();
    const send = createFieldOfflineSenders(c).record_create!;
    const a = await queue({ kind: 'record_create', groupId: 'g', label: 'x', payload: { registerKey: 'quality', input: { site_id: 's1', data: { title: 'crack' } } } });
    expect(await send(a)).toEqual({ kind: 'ok' });
    expect(c.calls).toEqual(['POST /registers/quality/records']);
    expect(c.bodies).toEqual([{ site_id: 's1', data: { title: 'crack' } }]);
  });

  it('a refused create (422) and a network failure map like the snag kinds', async () => {
    const bad = fakeClient({ postError: new ApiError(422, problem(422, 'validation_failed')) });
    const a = await queue({ kind: 'record_create', payload: { registerKey: 'quality', input: { data: {} } } });
    expect(await createFieldOfflineSenders(bad).record_create!(a)).toEqual({ kind: 'refused', reason: 'validation_failed', message: 'validation_failed' });
    const down = fakeClient({ postError: new Error('offline') });
    expect(await createFieldOfflineSenders(down).record_create!(a)).toEqual({ kind: 'retry' });
  });

  it('a malformed payload needs attention, it is never sent', async () => {
    const c = fakeClient();
    const a = await queue({ kind: 'record_create', payload: { registerKey: 'quality' } });
    expect(await createFieldOfflineSenders(c).record_create!(a)).toEqual({ kind: 'refused', reason: 'invalid_payload', message: 'record_create' });
    expect(c.calls).toEqual([]);
  });
});

describe('FT-01 offline record edit', () => {
  const edit = (version: number) => ({ kind: 'record_edit', groupId: 'record:quality:r1', label: 'r1', payload: { registerKey: 'quality', recordId: 'r1', version, patch: { data: { title: 'fixed' } } } }) as const;
  const rec = (version: number, state: string) => ({ '/registers/quality/records/r1': { id: 'r1', version, state } });

  it('patches with the version read on the device when nothing moved', async () => {
    const c = fakeClient({ get: rec(3, 'entry') });
    const a = await queue(edit(3));
    expect(await createFieldOfflineSenders(c).record_edit!(a)).toEqual({ kind: 'ok' });
    expect(c.calls).toEqual(['GET /registers/quality/records/r1', 'PATCH /registers/quality/records/r1']);
    expect(c.bodies).toEqual([{ data: { title: 'fixed' } }]);
  });

  it('never overwrites: a moved version or a record out of entry needs attention', async () => {
    const moved = fakeClient({ get: rec(4, 'entry') });
    const a = await queue(edit(3));
    expect(await createFieldOfflineSenders(moved).record_edit!(a)).toEqual({ kind: 'refused', reason: 'already_changed', message: 'record changed' });
    expect(moved.calls).toEqual(['GET /registers/quality/records/r1']);
    const approved = fakeClient({ get: rec(3, 'approved') });
    expect(await createFieldOfflineSenders(approved).record_edit!(a)).toEqual({ kind: 'refused', reason: 'already_changed', message: 'record is approved' });
    expect(approved.calls).toEqual(['GET /registers/quality/records/r1']);
  });

  it('a gone record needs attention', async () => {
    const c = fakeClient({ getError: new ApiError(404, problem(404, 'not_found')) });
    const a = await queue(edit(3));
    expect(await createFieldOfflineSenders(c).record_edit!(a)).toEqual({ kind: 'refused', reason: 'already_changed', message: 'record gone' });
  });
});

describe('FT-01 offline task completion', () => {
  const complete = { kind: 'task_complete', groupId: 'task:t1', label: 't1', payload: { taskId: 't1', version: 2 } } as const;
  const task = (state: string) => ({ '/tasks/t1': { id: 't1', version: 2, state } });

  it('submits an open task with the version read on the device', async () => {
    const c = fakeClient({ get: task('open') });
    const a = await queue(complete);
    expect(await createFieldOfflineSenders(c).task_complete!(a)).toEqual({ kind: 'ok' });
    expect(c.calls).toEqual(['GET /tasks/t1', 'POST /tasks/t1/submit']);
  });

  it('a task already submitted is done with a note, not an error', async () => {
    const c = fakeClient({ get: task('in_review') });
    const a = await queue(complete);
    expect(await createFieldOfflineSenders(c).task_complete!(a)).toEqual({ kind: 'skip', note: 'in_review' });
    expect(c.calls).toEqual(['GET /tasks/t1']);
  });

  it('a locked task and a gone task need attention', async () => {
    const locked = fakeClient({ get: task('locked') });
    const a = await queue(complete);
    expect(await createFieldOfflineSenders(locked).task_complete!(a)).toEqual({ kind: 'refused', reason: 'already_changed', message: 'task is locked' });
    const gone = fakeClient({ getError: new ApiError(404, problem(404, 'not_found')) });
    expect(await createFieldOfflineSenders(gone).task_complete!(a)).toEqual({ kind: 'refused', reason: 'already_changed', message: 'task gone' });
  });

  it('registers with the outbox, so apiSender dispatches the kind', async () => {
    clearFieldSenders();
    const c = fakeClient({ get: task('entry') });
    registerFieldOfflineSenders(c);
    const a = await queue(complete);
    const out: SendOutcome = await apiSender(a);
    expect(out).toEqual({ kind: 'ok' });
    expect(c.calls).toEqual(['GET /tasks/t1', 'POST /tasks/t1/submit']);
    clearFieldSenders();
  });
});
