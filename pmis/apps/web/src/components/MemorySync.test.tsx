import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemorySync } from './MemorySync';
import { resetRecordMemory, visitRecord, type RecRef } from '@/lib/recordMemory';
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

  it('takes the server memory as the truth and saves later changes', async () => {
    mockMemoryApi({ records: { pins: [], recent: [ref], seen: { s1: 'sig-old' } } });
    renderSync('u1');
    await waitFor(() => expect(localStorage.getItem('pmis.records.seen') ?? '').toContain('sig-old')); // hydrated from the server
    visitRecord({ ...ref, id: 's2', code: 'S-2', path: '/sites/s2' }, 'sig-new');
    await waitFor(() => expect(calls.some((c) => c.startsWith('PUT ') && c.includes('/me/memory/records'))).toBe(true), { timeout: 3000 });
  });

  it('is local-only when the server has no records: no writes to the server, legacy keys kept, same as before the feature', async () => {
    mockMemoryApi({});
    renderSync('u1');
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    visitRecord(ref, 'sig');
    await new Promise((r) => setTimeout(r, 600));
    expect(calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    expect(localStorage.getItem('pmis.records.recent')).toContain('s1'); // local behavior unchanged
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
