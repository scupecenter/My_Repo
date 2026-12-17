import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMyTasks } from '@/api/hooks';
import { deviceId, registerPush } from './mobile';
import {
  MOBILE_PERF, MobileRequestCoordinator, connectionClass, measureMobileRequest,
  mobileDebounceMs, mobileImageLoading, mobilePerfReport, mobileSkeleton,
  pickMobileImageWidth, useDebouncedValue,
} from './mobilePerf';

/**
 * Connect Mobile safe performance, proven on the actual surface paths:
 * react-query dedupes identical concurrent API reads and aborts the
 * superseded search request (My Work / Approvals), typing is debounced,
 * and the coordinator dedupes the non-query mobile work (device/push
 * registration, sync). No response cache: a settled read is forgotten.
 */

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('mobile API requests: duplicate prevention and stale cancellation', () => {
  it('identical concurrent My Work reads share one network request', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return jsonResponse({ items: [], counts: { total: 0, filtered: 0 } });
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const a = renderHook(() => useMyTasks('late', { q: 'site' }), { wrapper });
    const b = renderHook(() => useMyTasks('late', { q: 'site' }), { wrapper });
    await waitFor(() => expect(a.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(b.result.current.isSuccess).toBe(true));
    expect(calls).toBe(1);
  });

  it('a newer search term aborts the superseded request on the network', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      const slow = String(url).includes('q=old');
      return new Promise<Response>((resolve, reject) => {
        const handle = setTimeout(() => resolve(jsonResponse({ items: [], counts: { total: 0, filtered: 0 } })), slow ? 200 : 5);
        init.signal?.addEventListener('abort', () => {
          clearTimeout(handle);
          const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
        });
      });
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const view = renderHook(({ q }) => useMyTasks('late', { q }), { wrapper, initialProps: { q: 'old' } });
    await waitFor(() => expect(signals.length).toBe(1));
    view.rerender({ q: 'new' });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(signals[0]!.aborted).toBe(true);
  });

  it('search typing is debounced: only the settled term is delivered', async () => {
    vi.useFakeTimers();
    const view = renderHook(({ v }) => useDebouncedValue(v, MOBILE_PERF.searchDebounceMs), { initialProps: { v: '' } });
    view.rerender({ v: 's' });
    act(() => { vi.advanceTimersByTime(100); });
    view.rerender({ v: 'si' });
    act(() => { vi.advanceTimersByTime(100); });
    view.rerender({ v: 'site' });
    expect(view.result.current).toBe('');
    act(() => { vi.advanceTimersByTime(MOBILE_PERF.searchDebounceMs); });
    expect(view.result.current).toBe('site');
  });
});

describe('mobile coordinator: non-query work', () => {
  it('identical concurrent work shares one run and is forgotten on settle', async () => {
    const c = new MobileRequestCoordinator();
    let calls = 0;
    const work = async () => { calls++; await new Promise((r) => setTimeout(r, 15)); return calls; };
    const [a, b] = await Promise.all([c.run('k', work), c.run('k', work)]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    await c.run('k', work);
    expect(calls).toBe(2); // not a cache
  });

  it('runLatest aborts the previous channel request and never delivers it', async () => {
    const c = new MobileRequestCoordinator();
    const stale = c.runLatest('search', async () => { await new Promise((r) => setTimeout(r, 40)); return 'stale'; })
      .then((v) => v, (e: Error) => e.name);
    const fresh = c.runLatest('search', async () => 'fresh');
    await expect(fresh).resolves.toBe('fresh');
    await expect(stale).resolves.toBe('AbortError');
  });

  it('concurrent device-id and push-registration triggers share one run', async () => {
    const d1 = deviceId(); const d2 = deviceId();
    expect(d1).toBe(d2);
    await expect(d1).resolves.toBeTruthy();
    const p1 = registerPush(); const p2 = registerPush();
    expect(p1).toBe(p2);
    await expect(p1).resolves.toEqual({ supported: false, reason: 'web' });
  });
});

describe('mobile geometry, images, connection and measurement', () => {
  it('skeleton reserves fixed dimensions', () => {
    expect(mobileSkeleton('list')).toEqual({ rows: 5, heightPx: 5 * 56 + 4 * 8 });
    expect(mobileSkeleton('list', 3).heightPx).toBe(3 * 56 + 2 * 8);
    expect(mobileSkeleton('cards').heightPx).toBe(4 * 96 + 3 * 8);
  });

  it('images: smallest sufficient variant, lazy unless critical, slow link drops DPR boost', () => {
    expect(pickMobileImageWidth(150, 2, 'normal')).toBe(320);
    expect(pickMobileImageWidth(150, 2, 'slow')).toBe(160);
    expect(mobileImageLoading(false)).toEqual({ loading: 'lazy', decoding: 'async', fetchPriority: 'auto' });
    expect(mobileImageLoading(true).loading).toBe('eager');
    expect(MOBILE_PERF.photoMaxEdgePx).toBe(1920);
  });

  it('slow connection is classified and lengthens debounce', () => {
    expect(connectionClass({ effectiveType: '3g' }, true)).toBe('slow');
    expect(connectionClass({ saveData: true }, true)).toBe('slow');
    expect(connectionClass(undefined, false)).toBe('offline');
    expect(mobileDebounceMs('search', 'normal')).toBe(300);
    expect(mobileDebounceMs('search', 'slow')).toBe(550);
    expect(mobileDebounceMs('filter', 'slow')).toBe(600);
  });

  it('measurement records samples and reports against the warn-first budget', async () => {
    const before = mobilePerfReport().samples;
    await measureMobileRequest(async () => 1);
    await expect(measureMobileRequest(async () => { throw new Error('x'); })).rejects.toThrow('x');
    const report = mobilePerfReport();
    expect(report.samples).toBe(before + 2);
    expect(report.budgetP75Ms).toBe(MOBILE_PERF.requestBudgetP75Ms);
    expect(report.p75Ms).not.toBeNull();
  });
});
