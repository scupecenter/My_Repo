import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { api, ApiError, parseFilename, API_BASE, setCsrfToken, setStepUpHandler } from './client';
import type { Problem } from './types';
import { signIn } from '@/test/utils';

describe('api client', () => {
  it('sends credentials, CSRF and If-Match', async () => {
    let seen: Request | undefined;
    server.use(http.post(`${API_BASE}/x`, ({ request }) => { seen = request; return HttpResponse.json({ ok: true }); }));
    setCsrfToken('tok');
    const spy = vi.spyOn(globalThis, 'fetch');
    await api.post('/x', { version: 7, body: { a: 1 }, idempotencyKey: 'k1' });
    expect(spy.mock.calls[0][1]?.credentials).toBe('include');
    spy.mockRestore();
    expect(seen!.headers.get('If-Match')).toBe('"7"');
    expect(seen!.headers.get('X-CSRF-Token')).toBe('tok');
    expect(seen!.headers.get('Idempotency-Key')).toBe('k1');
  });

  it('turns problem+json into ApiError with code and errors[]', async () => {
    await signIn('pm');
    const e = await api.post('/tasks/10000000-0000-4000-8000-000000000006/reject', { version: 1, body: { note: '' } }).then(() => { throw new Error('should fail'); }, (x: ApiError) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(422);
    expect(e.code).toBe('note_required');
    expect(e.problem.errors?.[0].path).toBe('/note');
  });

  it('maps stale If-Match to 412 and missing to 428', async () => {
    await signIn('pm');
    const id = '10000000-0000-4000-8000-000000000006';
    expect((await api.post(`/tasks/${id}/review`, { version: 99, body: {} }).then(() => { throw new Error('should fail'); }, (x: ApiError) => x)).code).toBe('precondition_failed');
    expect((await api.post(`/tasks/${id}/review`, { body: {} }).then(() => { throw new Error('should fail'); }, (x: ApiError) => x)).code).toBe('precondition_required');
  });

  it('handles a non-JSON error body', async () => {
    server.use(http.get(`${API_BASE}/boom`, () => new HttpResponse('nope', { status: 502 })));
    const e = await api.get('/boom').then(() => { throw new Error('should fail'); }, (x: ApiError) => x);
    expect(e.status).toBe(502);
    expect(e.code).toBe('unknown');
  });

  it('retries once after a successful step-up', async () => {
    await signIn('pm');
    const handler = vi.fn(async (_p: Problem) => { await api.post('/__mock/step-up'); return true; });
    setStepUpHandler(handler);
    const id = '10000000-0000-4000-8000-000000000001';
    const r = await api.post<{ task: { state: string } }>(`/tasks/${id}/approve`, { version: 1, body: {} });
    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].code).toBe('step_up_required');
    expect(r.task.state).toBe('approved');
    setStepUpHandler(null);
  });

  it('does not retry when the user cancels step-up', async () => {
    await signIn('pm');
    setStepUpHandler(async () => false);
    const e = await api.post('/tasks/10000000-0000-4000-8000-000000000001/approve', { version: 1, body: {} }).then(() => { throw new Error('should fail'); }, (x: ApiError) => x);
    expect(e.code).toBe('step_up_required');
    expect(e.problem.step_up_url).toContain('step-up');
    setStepUpHandler(null);
  });

  it('one step-up covers concurrent requests', async () => {
    await signIn('pm');
    const handler = vi.fn(async (_p: Problem) => { await api.post('/__mock/step-up'); return true; });
    setStepUpHandler(handler);
    const bulk = (ids: string[]) => api.post('/approvals/bulk', { body: { action: 'approve', items: ids.map((id) => ({ id, version: 1 })) } });
    await Promise.all([bulk(['10000000-0000-4000-8000-000000000001']), bulk(['10000000-0000-4000-8000-000000000002'])]);
    expect(handler).toHaveBeenCalledOnce();
    setStepUpHandler(null);
  });
});

describe('parseFilename', () => {
  it('prefers filename* with Arabic UTF-8', () => {
    const n = encodeURIComponent('تصدير_المشروع.xlsx');
    expect(parseFilename(`attachment; filename="export.xlsx"; filename*=UTF-8''${n}`)).toBe('تصدير_المشروع.xlsx');
  });
  it('falls back to quoted/plain filename and default', () => {
    expect(parseFilename('attachment; filename="a b.xlsx"')).toBe('a b.xlsx');
    expect(parseFilename('attachment; filename=a.xlsx')).toBe('a.xlsx');
    expect(parseFilename(null)).toBe('download');
    expect(parseFilename("attachment; filename*=UTF-8''%E0%A4%A")).toBe('download');
    expect(parseFilename('attachment; filename="../x.xlsx"')).toBe('.._x.xlsx');
  });
});

describe('assertSafePath', () => {
  it('accepts normal API paths and rejects traversal from interpolated IDs', async () => {
    const { assertSafePath } = await import('./client');
    expect(() => assertSafePath('/tasks/3f2b-11/approve')).not.toThrow();
    for (const bad of ['/tasks/../users', '/tasks/a%2F..%2Fx', '/tasks/a?x=1', '/tasks/', '/tasks/.']) expect(() => assertSafePath(bad)).toThrow();
  });
});

describe('concurrent GET sharing (UI performance)', () => {
  it('two identical concurrent GETs make one network request, and nothing is cached after settle', async () => {
    let calls = 0;
    server.use(http.get(`${API_BASE}/perf-dedupe`, async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return HttpResponse.json({ calls });
    }));
    const [a, b] = await Promise.all([api.get<{ calls: number }>('/perf-dedupe'), api.get<{ calls: number }>('/perf-dedupe')]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);
    const c = await api.get<{ calls: number }>('/perf-dedupe');
    expect(calls).toBe(2);
    expect(c.calls).toBe(2);
  });

  it('mutations are never shared', async () => {
    let calls = 0;
    server.use(http.post(`${API_BASE}/perf-mutation`, async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return HttpResponse.json({ calls });
    }));
    await Promise.all([api.post('/perf-mutation', { body: { x: 1 } }), api.post('/perf-mutation', { body: { x: 1 } })]);
    expect(calls).toBe(2);
  });

  it('identity, project and language are part of the sharing key', async () => {
    const { setRequestScope } = await import('./client');
    let calls = 0;
    server.use(http.get(`${API_BASE}/perf-scope`, async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return HttpResponse.json({ calls });
    }));
    setRequestScope({ identity: 'user-a', project: 'PMIS', language: 'en' });
    await Promise.all([api.get('/perf-scope'), api.get('/perf-scope')]);
    expect(calls).toBe(1);
    setRequestScope({ project: 'OTHER' });
    const otherProject = api.get('/perf-scope');
    setRequestScope({ project: 'PMIS', language: 'ar' });
    const otherLanguage = api.get('/perf-scope');
    setRequestScope({ identity: 'user-b', language: 'en' });
    const otherIdentity = api.get('/perf-scope');
    await Promise.all([otherProject, otherLanguage, otherIdentity]);
    expect(calls).toBe(4);
    setRequestScope({ identity: undefined, project: undefined, language: undefined });
  });

  it('aborting the last waiter aborts the network request; aborting one of two does not', async () => {
    let calls = 0;
    server.use(http.get(`${API_BASE}/perf-abort`, async ({ request }) => {
      calls++;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 50);
        request.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
      });
      return HttpResponse.json({ calls });
    }));
    const one = new AbortController();
    const kept = api.get<{ calls: number }>('/perf-abort');
    const dropped = api.get('/perf-abort', { signal: one.signal }).then(() => 'resolved', (e: Error) => e.name);
    one.abort();
    expect(await dropped).toBe('AbortError');
    expect((await kept).calls).toBe(1);
    expect(calls).toBe(1);

    const solo = new AbortController();
    const soloResult = api.get('/perf-abort', { signal: solo.signal }).then(() => 'resolved', (e: Error) => e.name);
    solo.abort();
    expect(await soloResult).toBe('AbortError');
  });
});
