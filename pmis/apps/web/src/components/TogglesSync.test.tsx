import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TogglesSync } from './TogglesSync';
import { setToggle, setTogglePush, toggleOn } from '@/lib/toggles';

let calls: string[];
const profile = (ui: Record<string, unknown>) => ({ version: 3, ui_prefs: ui });
const mockProfileApi = (ui: Record<string, unknown>, patchStatus = 200) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url} ${String(init?.body ?? '')}`);
    if (method === 'PATCH') {
      if (patchStatus !== 200) return Response.json({ problem: { code: 'locked' } }, { status: patchStatus });
      return Response.json(profile(ui));
    }
    return Response.json(profile(ui));
  });
};
const renderSync = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><TogglesSync /></QueryClientProvider>);
};

beforeEach(() => { calls = []; localStorage.clear(); });
afterEach(() => { localStorage.clear(); setTogglePush(null); vi.restoreAllMocks(); });

describe('TogglesSync (UX-13 phase 4)', () => {
  it('never moves the unscoped legacy browser switches to the profile on its own (cross-user safety)', async () => {
    // Shared-browser case: these keys carry no user id, so they could belong to anyone. Signed in, they must not be sent.
    localStorage.setItem('pmis.celebrate', 'false');
    localStorage.setItem('pmis.extra.peek_keys', 'false');
    mockProfileApi({});
    renderSync();
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    await new Promise((r) => setTimeout(r, 100));
    expect(calls.filter((c) => c.startsWith('PATCH '))).toEqual([]);
    expect(localStorage.getItem('pmis.celebrate')).toBe('false'); // preserved untouched
  });

  it('sends only the switch the person actually flips', async () => {
    localStorage.setItem('pmis.celebrate', 'false');
    mockProfileApi({});
    renderSync();
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    await new Promise((r) => setTimeout(r, 150));
    setToggle('swipe', false);
    await waitFor(() => expect(calls.some((c) => c.startsWith('PATCH ') && c.includes('swipe'))).toBe(true));
    expect(calls.filter((c) => c.startsWith('PATCH ') && c.includes('celebrate'))).toEqual([]);
  });

  it('precedence: the saved server value decides; the browser key is never a fallback (phase 6 hardening)', () => {
    // The server value arrives through the cached effective appearance (pmis.appearance.<userId> + pointer), written when /me answers.
    localStorage.setItem('pmis.swipe', 'false');
    expect(toggleOn('swipe')).toBe(true); // the key carries no user id: reading it would expose one account's switch to another
    localStorage.setItem('pmis.appearance.u1', JSON.stringify({ swipe: 'on' }));
    localStorage.setItem('pmis.appearance.user', 'u1');
    expect(toggleOn('swipe')).toBe(true);
    localStorage.setItem('pmis.appearance.u1', JSON.stringify({ swipe: 'off' }));
    localStorage.setItem('pmis.appearance.user', 'u1');
    expect(toggleOn('swipe')).toBe(false);
    expect(toggleOn('celebrate')).toBe(true); // neither set: default on
  });

  it('an administrator lock (403) drops the change silently: no crash, the effective value wins, nothing local is removed', async () => {
    mockProfileApi({}, 403);
    renderSync();
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET '))).toBe(true));
    await new Promise((r) => setTimeout(r, 150)); // let the profile data land (version) before the flip
    setToggle('swipe', false);
    await waitFor(() => expect(calls.some((c) => c.startsWith('PATCH '))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(localStorage.getItem('pmis.swipe')).toBeNull(); // the flip never touches the shared key; the profile keeps the effective value
  });

  it('a failed profile request keeps the legacy keys untouched and never falls back to them', async () => {
    localStorage.setItem('pmis.celebrate', 'false');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    renderSync();
    await new Promise((r) => setTimeout(r, 100));
    expect(localStorage.getItem('pmis.celebrate')).toBe('false'); // frozen, waiting for the explicit migration choice
    expect(toggleOn('celebrate')).toBe(true); // no server answer yet: default on, not the unscoped key
  });
});
