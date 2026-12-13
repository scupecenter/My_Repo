import { useEffect, useState } from 'react';

/**
 * Connect Mobile safe performance, wired into the actual mobile surfaces.
 *
 * The Connect Mobile UI is this web app packaged by Capacitor
 * (apps/web/android, apps/web/ios); `apps/connectmobile/src/perf.ts` is the
 * platform-neutral contract and this module is its runtime mirror inside
 * the app the phone actually runs. The constants are identical on both
 * sides and both sides are tested.
 *
 * Rules: identical concurrent work shares one in-flight request (forgotten
 * on settle — deliberately NOT a response cache), a search/filter channel
 * aborts its superseded request, typing is debounced before it becomes a
 * request, skeletons reserve fixed dimensions, images use the smallest
 * sufficient variant and load lazily unless critical, and slow networks
 * are classified/measured with warn-first budgets. No general cache, no
 * optimistic update, no streaming (programme decision, 2026-12-13).
 */
export const MOBILE_PERF = {
  searchDebounceMs: 300,
  filterDebounceMs: 350,
  slowNetworkExtraDebounceMs: 250,
  skeletonRowHeightPx: 56,
  skeletonCardHeightPx: 96,
  skeletonGapPx: 8,
  skeletonRows: 5,
  skeletonCards: 4,
  imageWidths: [160, 320, 480, 640, 960, 1280] as readonly number[],
  photoMaxEdgePx: 1920,
  photoQuality: 85,
  requestBudgetP75Ms: 2500,
} as const;

export type ConnectionClass = 'offline' | 'slow' | 'normal' | 'fast';

interface ConnectionLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: 'change', fn: () => void) => void;
  removeEventListener?: (type: 'change', fn: () => void) => void;
}

const connection = (): ConnectionLike | undefined =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { connection?: ConnectionLike }).connection;

/** Classify the current connection; unknown information is 'normal', never a reason to block. */
export function connectionClass(c: ConnectionLike | undefined = connection(), online?: boolean): ConnectionClass {
  const isOnline = online ?? (typeof navigator === 'undefined' ? true : navigator.onLine);
  if (!isOnline) return 'offline';
  if (!c) return 'normal';
  if (c.saveData) return 'slow';
  const t = (c.effectiveType ?? '').toLowerCase();
  if (t === 'slow-2g' || t === '2g' || t === '3g') return 'slow';
  if (typeof c.downlink === 'number' && c.downlink > 0 && c.downlink < 1.5) return 'slow';
  if (typeof c.rtt === 'number' && c.rtt > 600) return 'slow';
  if (t === '4g' && (c.downlink ?? 0) >= 10) return 'fast';
  return 'normal';
}

/** Effective debounce: a slow connection waits longer, so fewer and later requests are issued. */
export function mobileDebounceMs(kind: 'search' | 'filter', conn: ConnectionClass = connectionClass()): number {
  const base = kind === 'search' ? MOBILE_PERF.searchDebounceMs : MOBILE_PERF.filterDebounceMs;
  return conn === 'slow' || conn === 'offline' ? base + MOBILE_PERF.slowNetworkExtraDebounceMs : base;
}

/**
 * The value after typing settles. Every change restarts the timer, so only
 * the last value ever reaches a search/filter query; the superseded
 * query's request is aborted through its react-query signal.
 */
export function useDebouncedValue<T>(value: T, waitMs: number): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setShown(value), Math.max(0, waitMs));
    return () => clearTimeout(handle);
  }, [value, waitMs]);
  return shown;
}

const abortError = (): Error => {
  try { return new DOMException('The request was aborted', 'AbortError'); }
  catch { const e = new Error('The request was aborted'); e.name = 'AbortError'; return e; }
};

/**
 * Dedupe + supersede for mobile-surface work that is not a react-query
 * read (device/push registration, sync triggers, one-off lookups):
 * `run` shares identical concurrent work by key and forgets it on settle;
 * `runLatest` aborts the channel's previous request and never delivers a
 * superseded answer.
 */
export class MobileRequestCoordinator {
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly channels = new Map<string, { controller: AbortController; generation: number }>();

  run<T>(key: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const controller = new AbortController();
    const promise = (async () => work(controller.signal))();
    this.inflight.set(key, promise);
    const forget = () => { if (this.inflight.get(key) === promise) this.inflight.delete(key); };
    promise.then(forget, forget);
    return promise;
  }

  runLatest<T>(channel: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const prev = this.channels.get(channel);
    if (prev) prev.controller.abort();
    const controller = new AbortController();
    const generation = (prev?.generation ?? 0) + 1;
    this.channels.set(channel, { controller, generation });
    return (async () => {
      const result = await work(controller.signal);
      if (controller.signal.aborted || this.channels.get(channel)?.generation !== generation) throw abortError();
      return result;
    })();
  }

  cancelChannel(channel: string): void {
    this.channels.get(channel)?.controller.abort();
    this.channels.delete(channel);
  }

  get inFlightCount(): number { return this.inflight.size; }
}

/** The one coordinator shared by the mobile surfaces in this app instance. */
export const mobileRequests = new MobileRequestCoordinator();

/** Fixed skeleton geometry for a mobile list/card surface (no layout shift on arrival). */
export function mobileSkeleton(kind: 'list' | 'cards', count?: number): { rows: number; heightPx: number } {
  const rows = Math.max(1, Math.round(count ?? (kind === 'list' ? MOBILE_PERF.skeletonRows : MOBILE_PERF.skeletonCards)));
  const each = kind === 'list' ? MOBILE_PERF.skeletonRowHeightPx : MOBILE_PERF.skeletonCardHeightPx;
  return { rows, heightPx: rows * each + (rows - 1) * MOBILE_PERF.skeletonGapPx };
}

/** Smallest sufficient image variant; a slow connection drops the DPR boost. */
export function pickMobileImageWidth(displayWidthPx: number, dpr = 1, conn: ConnectionClass = connectionClass()): number {
  const boost = conn === 'slow' || conn === 'offline' ? 1 : Math.min(3, Math.max(1, dpr || 1));
  const need = Math.max(1, Math.ceil((displayWidthPx || 1) * boost));
  return MOBILE_PERF.imageWidths.find((w) => w >= need) ?? MOBILE_PERF.imageWidths[MOBILE_PERF.imageWidths.length - 1]!;
}

/** Non-critical images load lazily with async decode; critical ones never do. */
export function mobileImageLoading(critical: boolean): { loading: 'eager' | 'lazy'; decoding: 'sync' | 'async'; fetchPriority: 'high' | 'auto' } {
  return critical
    ? { loading: 'eager', decoding: 'sync', fetchPriority: 'high' }
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto' };
}

const samples: number[] = [];
const MAX_SAMPLES = 200;

/** Record one mobile request timing (bounded ring; measurement only, never a cache of answers). */
export function recordMobileRequestSample(ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  samples.push(Math.round(ms));
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
}

export function mobilePerfReport(): { samples: number; p50Ms: number | null; p75Ms: number | null; p95Ms: number | null; budgetP75Ms: number; overBudget: boolean } {
  const pct = (p: number): number | null => {
    if (!samples.length) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1]!;
  };
  const p75 = pct(75);
  return {
    samples: samples.length,
    p50Ms: pct(50),
    p75Ms: p75,
    p95Ms: pct(95),
    budgetP75Ms: MOBILE_PERF.requestBudgetP75Ms,
    overBudget: p75 !== null && p75 > MOBILE_PERF.requestBudgetP75Ms,
  };
}

/** Time one mobile request and record the sample even when it fails. */
export async function measureMobileRequest<T>(work: () => Promise<T>): Promise<T> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    return await work();
  } finally {
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    recordMobileRequestSample(end - start);
  }
}

/**
 * Publish the live connection class on <html data-connection> and keep it
 * current, so mobile surfaces (and measurement) read one source. Returns
 * an unsubscribe; safe on web, where it only reflects the browser state.
 */
export function applyMobilePerfProfile(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const publish = () => { document.documentElement.dataset.connection = connectionClass(); };
  publish();
  const c = connection();
  c?.addEventListener?.('change', publish);
  if (typeof window !== 'undefined') {
    window.addEventListener('online', publish);
    window.addEventListener('offline', publish);
  }
  return () => {
    c?.removeEventListener?.('change', publish);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', publish);
      window.removeEventListener('offline', publish);
    }
  };
}
