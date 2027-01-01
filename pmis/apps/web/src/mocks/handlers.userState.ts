import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard, problem } from './handlers';

/** U-13: the caller's own personal state (in memory, per test run; reset with resetUserStateMock). */
const B = API_BASE;
const KEY = /^[a-z0-9][a-z0-9._:-]{0,79}$/;
let store: Record<string, { value: unknown; version: number; updated_at: string }> = {};
export const resetUserStateMock = () => { store = {}; };

export const userStateHandlers = [
  http.get(`${B}/me/state`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: Object.fromEntries(Object.entries(store).map(([k, v]) => [k, { value: v.value, version: v.version }])) }); }),
  http.post(`${B}/me/state/reset`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.userState.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { prefix?: string };
    const pre = b.prefix ?? '';
    const gone = Object.keys(store).filter((k) => k.startsWith(pre));
    gone.forEach((k) => delete store[k]);
    return HttpResponse.json({ prefix: pre, removed: gone.length });
  }),
  http.get(`${B}/me/state/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    const k = String(params.key); const e = store[k];
    if (!KEY.test(k)) return problem(422, 'validation_failed', 'The key is not valid.');
    return e ? HttpResponse.json({ key: k, value: e.value, version: e.version, updated_at: e.updated_at }) : problem(404, 'not_found', 'No value is stored for this key.');
  }),
  http.put(`${B}/me/state/:key`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const k = String(params.key);
    if (!KEY.test(k)) return problem(422, 'validation_failed', 'The key is not valid.');
    const b = (await request.json()) as { value: unknown; version: number };
    const cur = store[k];
    if ((cur?.version ?? 0) !== b.version) return problem(412, 'precondition_failed', 'The value changed since you read it. Reload and try again.');
    if (!cur && Object.keys(store).length >= 200) return problem(422, 'validation_failed', 'At most 200 keys.');
    store[k] = { value: b.value, version: (cur?.version ?? 0) + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json({ key: k, value: b.value, version: store[k]!.version });
  }),
  http.delete(`${B}/me/state/:key`, ({ params }) => { const g = guard(); if (g) return g; delete store[String(params.key)]; return HttpResponse.json({ key: String(params.key), deleted: true }); }),
];
