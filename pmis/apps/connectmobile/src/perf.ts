/**
 * Connect Mobile safe-performance contract: the platform-neutral rules the
 * Capacitor shell (the web app packaged for iOS/Android) and any native
 * surface follow, in one place with safe defaults.
 *
 * - Identical concurrent reads share ONE in-flight request; the entry is
 *   forgotten the moment it settles, so the next read always goes to the
 *   network. This is deliberately NOT a response cache.
 * - A search/filter channel supersedes itself: starting a newer request
 *   aborts the older one, and a superseded answer is never delivered.
 * - Typing is debounced (trailing edge) before it becomes a request.
 * - Loading skeletons reserve fixed dimensions, so content arrival does
 *   not shift the layout.
 * - Images pick the smallest sufficient variant; non-critical images load
 *   lazily, critical (first-viewport) images never do.
 * - Slow networks are classified and measured; budgets warn first.
 *
 * There is deliberately no general cache, no optimistic update and no
 * streaming here (programme decision, 2026-12-13). The web runtime mirror
 * is `apps/web/src/lib/mobilePerf.ts`; the constants below are the shared
 * source both sides are tested against. Each exported rule below is a platform
 * contract (docs/reference/platform-contracts.md) consumed by the mobile shell.
 */

export interface MobilePerfSettings {
  /** Share one in-flight request between identical concurrent reads. */
  dedupeConcurrent: boolean;
  /** Debounce for search typing before a request is issued (ms). */
  searchDebounceMs: number;
  /** Debounce for filter-value typing before a request is issued (ms). */
  filterDebounceMs: number;
  /** Extra debounce added on a slow connection (ms). */
  slowNetworkExtraDebounceMs: number;
  /** Fixed skeleton geometry (px): one list row, one card, the gap. */
  skeletonRowHeightPx: number;
  skeletonCardHeightPx: number;
  skeletonGapPx: number;
  skeletonRows: number;
  skeletonCards: number;
  /** Candidate image variant widths (px), smallest first. */
  imageWidths: readonly number[];
  /** Long-edge cap (px) for a photo taken in the app before upload. */
  photoMaxEdgePx: number;
  photoQuality: number;
  /** Warn-first budget (ms) for a mobile list/search request at p75. */
  requestBudgetP75Ms: number;
}

export const MOBILE_PERF_DEFAULTS: MobilePerfSettings = {
  dedupeConcurrent: true,
  searchDebounceMs: 300,
  filterDebounceMs: 350,
  slowNetworkExtraDebounceMs: 250,
  skeletonRowHeightPx: 56,
  skeletonCardHeightPx: 96,
  skeletonGapPx: 8,
  skeletonRows: 5,
  skeletonCards: 4,
  imageWidths: [160, 320, 480, 640, 960, 1280],
  photoMaxEdgePx: 1920,
  photoQuality: 85,
  requestBudgetP75Ms: 2500,
};

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Platform contract: any partial/unsafe input becomes a complete, safe settings object. */
export function resolveMobilePerfSettings(partial?: Partial<MobilePerfSettings> | null): MobilePerfSettings {
  const p = partial ?? {};
  const widths = [...new Set((p.imageWidths ?? MOBILE_PERF_DEFAULTS.imageWidths)
    .filter((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
    .map((w) => clampInt(w, 16, 3840, 16)))].sort((a, b) => a - b);
  return {
    dedupeConcurrent: p.dedupeConcurrent !== false,
    searchDebounceMs: clampInt(p.searchDebounceMs, 0, 2000, MOBILE_PERF_DEFAULTS.searchDebounceMs),
    filterDebounceMs: clampInt(p.filterDebounceMs, 0, 2000, MOBILE_PERF_DEFAULTS.filterDebounceMs),
    slowNetworkExtraDebounceMs: clampInt(p.slowNetworkExtraDebounceMs, 0, 2000, MOBILE_PERF_DEFAULTS.slowNetworkExtraDebounceMs),
    skeletonRowHeightPx: clampInt(p.skeletonRowHeightPx, 24, 160, MOBILE_PERF_DEFAULTS.skeletonRowHeightPx),
    skeletonCardHeightPx: clampInt(p.skeletonCardHeightPx, 48, 320, MOBILE_PERF_DEFAULTS.skeletonCardHeightPx),
    skeletonGapPx: clampInt(p.skeletonGapPx, 0, 32, MOBILE_PERF_DEFAULTS.skeletonGapPx),
    skeletonRows: clampInt(p.skeletonRows, 1, 20, MOBILE_PERF_DEFAULTS.skeletonRows),
    skeletonCards: clampInt(p.skeletonCards, 1, 12, MOBILE_PERF_DEFAULTS.skeletonCards),
    imageWidths: widths.length ? widths : MOBILE_PERF_DEFAULTS.imageWidths,
    photoMaxEdgePx: clampInt(p.photoMaxEdgePx, 640, 4096, MOBILE_PERF_DEFAULTS.photoMaxEdgePx),
    photoQuality: clampInt(p.photoQuality, 50, 100, MOBILE_PERF_DEFAULTS.photoQuality),
    requestBudgetP75Ms: clampInt(p.requestBudgetP75Ms, 250, 30000, MOBILE_PERF_DEFAULTS.requestBudgetP75Ms),
  };
}

/** Platform contract: reserved height (px) of a fixed-size skeleton; identical before and after data arrives. */
export function skeletonHeightPx(s: MobilePerfSettings, kind: 'list' | 'cards', count?: number): number {
  const n = Math.max(1, Math.round(count ?? (kind === 'list' ? s.skeletonRows : s.skeletonCards)));
  const each = kind === 'list' ? s.skeletonRowHeightPx : s.skeletonCardHeightPx;
  return n * each + (n - 1) * s.skeletonGapPx;
}

export type ConnectionClass = 'offline' | 'slow' | 'normal' | 'fast';

export interface ConnectionInfo {
  effectiveType?: string;
  downlinkMbps?: number;
  rttMs?: number;
  saveData?: boolean;
  online?: boolean;
}

/** Platform contract: classify the current connection; unknown information is 'normal', never a reason to block. */
export function classifyConnection(c?: ConnectionInfo | null): ConnectionClass {
  if (!c) return 'normal';
  if (c.online === false) return 'offline';
  if (c.saveData) return 'slow';
  const t = (c.effectiveType ?? '').toLowerCase();
  if (t === 'slow-2g' || t === '2g' || t === '3g') return 'slow';
  if (typeof c.downlinkMbps === 'number' && c.downlinkMbps > 0 && c.downlinkMbps < 1.5) return 'slow';
  if (typeof c.rttMs === 'number' && c.rttMs > 600) return 'slow';
  if (t === '4g' && (c.downlinkMbps ?? 0) >= 10) return 'fast';
  return 'normal';
}

/** Platform contract: effective debounce; slow connections wait longer so fewer, later requests are issued. */
export function effectiveDebounceMs(s: MobilePerfSettings, kind: 'search' | 'filter', conn: ConnectionClass): number {
  const base = kind === 'search' ? s.searchDebounceMs : s.filterDebounceMs;
  return conn === 'slow' || conn === 'offline' ? base + s.slowNetworkExtraDebounceMs : base;
}

/**
 * Platform contract: smallest sufficient image variant for a display slot. On a slow
 * connection the device-pixel-ratio boost is dropped (a slightly softer
 * image beats a much later one); the chosen width never exceeds the
 * largest configured variant.
 */
export function pickImageWidth(
  s: MobilePerfSettings,
  displayWidthPx: number,
  devicePixelRatio = 1,
  conn: ConnectionClass = 'normal',
): number {
  const dpr = conn === 'slow' || conn === 'offline' ? 1 : Math.min(3, Math.max(1, devicePixelRatio || 1));
  const need = Math.max(1, Math.ceil((displayWidthPx || 1) * dpr));
  return s.imageWidths.find((w) => w >= need) ?? s.imageWidths[s.imageWidths.length - 1]!;
}

/** Platform contract: loading policy; critical/first-viewport images are eager, everything else is lazy + async decode. */
export function imageLoading(critical: boolean): { loading: 'eager' | 'lazy'; decoding: 'sync' | 'async'; fetchPriority: 'high' | 'auto' } {
  return critical
    ? { loading: 'eager', decoding: 'sync', fetchPriority: 'high' }
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto' };
}

const abortError = (): Error => {
  try { return new DOMException('The request was aborted', 'AbortError'); }
  catch { const e = new Error('The request was aborted'); e.name = 'AbortError'; return e; }
};

/**
 * One coordinator per surface. `run` shares identical concurrent work by
 * key (forgotten on settle — not a cache). `runLatest` is the
 * search/filter channel: a newer call aborts the previous one and the
 * superseded caller is rejected with AbortError, so a stale answer can
 * never overwrite a newer one.
 */
export class MobileRequestCoordinator {
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly channels = new Map<string, { controller: AbortController; generation: number }>();

  constructor(private readonly settings: MobilePerfSettings = MOBILE_PERF_DEFAULTS) {}

  run<T>(key: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.settings.dedupeConcurrent) return work(new AbortController().signal);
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

  /** Abort a channel's in-flight request (screen closed, filter cleared). */
  cancelChannel(channel: string): void {
    this.channels.get(channel)?.controller.abort();
    this.channels.delete(channel);
  }

  get inFlightCount(): number { return this.inflight.size; }
}

/** Trailing-edge debounce with cancel/flush; only the last call's arguments are ever delivered. */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
): { call: (...args: A) => void; cancel: () => void; flush: () => void; pending: () => boolean } {
  let handle: ReturnType<typeof setTimeout> | null = null;
  let last: A | null = null;
  const fire = () => { handle = null; const args = last; last = null; if (args) fn(...args); };
  return {
    call: (...args: A) => {
      last = args;
      if (handle) clearTimeout(handle);
      handle = setTimeout(fire, Math.max(0, waitMs));
    },
    cancel: () => { if (handle) clearTimeout(handle); handle = null; last = null; },
    flush: () => { if (handle) { clearTimeout(handle); fire(); } },
    pending: () => handle !== null,
  };
}

/** Percentile (nearest-rank) of timing samples; empty input is null, never a fabricated zero. */
export function percentile(samples: readonly number[], p: number): number | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1]!;
}

export interface MobilePerfReport {
  samples: number;
  p50Ms: number | null;
  p75Ms: number | null;
  p95Ms: number | null;
  budgetP75Ms: number;
  /** Warn-first: over budget is a warning to investigate, never a block. */
  overBudget: boolean;
}

/** Platform contract: warn-first p75 budget report over timing samples; empty input is null percentiles. */
export function perfReport(s: MobilePerfSettings, samples: readonly number[]): MobilePerfReport {
  const p75 = percentile(samples, 75);
  return {
    samples: samples.length,
    p50Ms: percentile(samples, 50),
    p75Ms: p75,
    p95Ms: percentile(samples, 95),
    budgetP75Ms: s.requestBudgetP75Ms,
    overBudget: p75 !== null && p75 > s.requestBudgetP75Ms,
  };
}

/** Platform contract: time one request; the sample is reported even when the request fails. */
export async function measureRequest<T>(
  work: () => Promise<T>,
  onSample: (ms: number, ok: boolean) => void,
  now: () => number = () => Date.now(),
): Promise<T> {
  const start = now();
  try {
    const result = await work();
    onSample(Math.max(0, now() - start), true);
    return result;
  } catch (e) {
    onSample(Math.max(0, now() - start), false);
    throw e;
  }
}

/**
 * Slow-network simulation for tests/measurement: resolves after the
 * profile's latency (scaled, so a test stays fast while preserving the
 * ordering a slow link creates) and honours abort exactly like fetch.
 */
export const SLOW_NETWORK_PROFILES = {
  slow3g: { rttMs: 400, downlinkMbps: 0.4 },
  slow4g: { rttMs: 150, downlinkMbps: 1.6 },
} as const;

export function simulatedLatencyMs(profile: keyof typeof SLOW_NETWORK_PROFILES, payloadKb: number): number {
  const p = SLOW_NETWORK_PROFILES[profile];
  return Math.round(p.rttMs + (payloadKb * 8) / (p.downlinkMbps * 1000) * 1000);
}

export function simulateSlowRequest<T>(
  profile: keyof typeof SLOW_NETWORK_PROFILES,
  payloadKb: number,
  value: T,
  signal?: AbortSignal,
  scale = 0.01,
): Promise<T> {
  const wait = Math.max(1, Math.round(simulatedLatencyMs(profile, payloadKb) * scale));
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const handle = setTimeout(() => resolve(value), wait);
    signal?.addEventListener('abort', () => { clearTimeout(handle); reject(abortError()); }, { once: true });
  });
}
