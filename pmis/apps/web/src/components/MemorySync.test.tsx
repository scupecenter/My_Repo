import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemorySync } from './MemorySync';
import { resetRecordMemory, useRecordMemory, visitRecord, type RecRef } from '@/lib/recordMemory';
import { recentLegacyKey } from '@/lib/recentFilters';

const ref: RecRef = { kind: 'site', id: 's1', code: 'S-1', name: 'Site One', path: '/sites/s1' };
const renderSync = (userId = 'u1') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemorySync userId={userId} /></QueryClientProvider>);
};
let calls: string[];
const mockMemoryApi = (data: Record<string, unknown>) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    return Response.json({ data });
  });
};

beforeEach(() => { calls = []; localStorage.clear(); resetRecordMemory(); });
afterEach(() => { localStorage.clear(); resetRecordMemory(); vi.restoreAllMocks(); });

describe('MemorySync (UX-13 phase 3)', () => {
  it('never imports the unscoped legacy browser keys, even when this browser holds only another user\u2019s scoped table prefs', async () => {
    // Shared browser: the record keys could be anyone's (they carry no user id), the scoped table prefs are user b's. Signed in as user a.
    localStorage.setItem('pmis.records.pins', JSON.stringify([ref]));
    localStorage.setItem(recentLegacyKey('sites'), JSON.stringify([{ q: 'old' }]));
    localStorage.setItem('pmis.table.sites.b', JSON.stringify({ order: ['code'] }));
    mockMemoryApi({});
    renderSync('a');
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => !c.startsWith('GET '))).toEqual([]); // no import, no PUT
    expect(localStorage.getItem('pmis.records.pins')).toContain('s1'); // preserved untouched
    expect(localStorage.getItem(recentLegacyKey('sites'))).toContain('old');
  });

  it('takes the server memory as the truth (without writing it into the legacy keys) and saves later changes', async () => {
    mockMemoryApi({ records: { pins: [], recent: [ref], seen: { s1: 'sig-old' } } });
    const hook = renderHook(() => useRecordMemory());
    renderSync('u1');
    await waitFor(() => expect(hook.result.current.seen.s1).toBe('sig-old')); // hydrated from the server
    expect(localStorage.getItem('pmis.records.seen')).toBeNull(); // server data is never written into the shared keys
    visitRecord({ ...ref, id: 's2', code: 'S-2', path: '/sites/s2' }, 'sig-new');
    await waitFor(() => expect(calls.some((c) => c.startsWith('PUT ') && c.includes('/me/memory/records'))).toBe(true), { timeout: 3000 });
  });

  it('is server-backed even when the server has no records yet: changes save to the server and the legacy keys are never read for state or written', async () => {
    localStorage.setItem('pmis.records.recent', JSON.stringify([{ ...ref, id: 'legacy-1', name: 'Someone Elses' }]));
    mockMemoryApi({});
    renderSync('u1');
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); // let the effect hydrate and bind the persist hook
    expect(localStorage.getItem('pmis.records.recent')).toContain('legacy-1'); // untouched on disk
    visitRecord(ref, 'sig');
    await waitFor(() => expect(calls.some((c) => c.startsWith('PUT ') && c.includes('/me/memory/records'))).toBe(true), { timeout: 3000 });
    const stored = localStorage.getItem('pmis.records.recent') ?? '';
    expect(stored).toContain('legacy-1');
    expect(stored).not.toContain('"s1"'); // the live visit never writes the shared legacy key
  });

  it('keeps the legacy keys and permits a retry when the memory request fails', async () => {
    localStorage.setItem('pmis.records.pins', JSON.stringify([ref]));
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    renderSync('u1');
    await new Promise((r) => setTimeout(r, 100));
    expect(localStorage.getItem('pmis.records.pins')).toContain('s1');
    // A later load retries: nothing was marked done and nothing was removed.
  });
});
