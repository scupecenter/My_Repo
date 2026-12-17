import { useEffect, useState } from 'react';

/**
 * UI performance settings (one place, safe defaults): concurrent duplicate GETs share one network
 * request, search/filter typing is debounced and the stale request is aborted, main screens show a
 * fixed-size skeleton, and non-critical images/routes load lazily while critical ones never do.
 * There is deliberately no general response cache, no optimistic update and no streaming here:
 * a shared GET is forgotten the moment it settles, so the next read always goes to the network.
 */
export interface PerfSettings {
  /** Share one in-flight network request between identical concurrent GETs. */
  dedupeGet: boolean;
  /** Debounce for global search typing (ms). */
  searchDebounceMs: number;
  /** Debounce for filter-value search typing (ms). */
  filterDebounceMs: number;
  /** Rows/cards a main-screen skeleton reserves before data arrives. */
  skeletonRows: number;
  skeletonCards: number;
  /** Fixed skeleton geometry (px): the reserved box equals the final box, so layout does not shift. */
  skeletonRowHeightPx: number;
  skeletonCardHeightPx: number;
  /** Modern image formats offered first, in order, when a variant URL exists. */
  imageFormats: readonly ('avif' | 'webp')[];
  /** Candidate widths (px) for responsive image variants, smallest first. */
  imageWidths: readonly number[];
  /** `sizes` used when a caller does not give its own. */
  imageSizes: string;
  /** Non-critical images load lazily; critical ones never do (no setting may change that). */
  lazyNonCriticalImages: boolean;
}

export const PERF_DEFAULTS: PerfSettings = {
  dedupeGet: true,
  searchDebounceMs: 250,
  filterDebounceMs: 300,
  skeletonRows: 5,
  skeletonCards: 4,
  skeletonRowHeightPx: 48,
  skeletonCardHeightPx: 96,
  imageFormats: ['avif', 'webp'],
  imageWidths: [320, 640, 960, 1280],
  imageSizes: '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw',
  lazyNonCriticalImages: true,
};

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Any partial/unsafe input becomes a complete, safe settings object; nothing out of range survives. */
export function resolvePerfSettings(partial?: Partial<PerfSettings> | null): PerfSettings {
  const p = partial ?? {};
  const formats = (p.imageFormats ?? PERF_DEFAULTS.imageFormats).filter(
    (f, i, all): f is 'avif' | 'webp' => (f === 'avif' || f === 'webp') && all.indexOf(f) === i,
  );
  const widths = [...new Set((p.imageWidths ?? PERF_DEFAULTS.imageWidths).filter((w) => typeof w === 'number' && Number.isFinite(w) && w > 0).map((w) => clampInt(w, 16, 3840, 0)))].sort((a, b) => a - b);
  return {
    dedupeGet: p.dedupeGet !== false,
    searchDebounceMs: clampInt(p.searchDebounceMs, 0, 2000, PERF_DEFAULTS.searchDebounceMs),
    filterDebounceMs: clampInt(p.filterDebounceMs, 0, 2000, PERF_DEFAULTS.filterDebounceMs),
    skeletonRows: clampInt(p.skeletonRows, 1, 20, PERF_DEFAULTS.skeletonRows),
    skeletonCards: clampInt(p.skeletonCards, 1, 12, PERF_DEFAULTS.skeletonCards),
    skeletonRowHeightPx: clampInt(p.skeletonRowHeightPx, 24, 160, PERF_DEFAULTS.skeletonRowHeightPx),
    skeletonCardHeightPx: clampInt(p.skeletonCardHeightPx, 48, 320, PERF_DEFAULTS.skeletonCardHeightPx),
    imageFormats: formats.length ? formats : PERF_DEFAULTS.imageFormats,
    imageWidths: widths.length ? widths : PERF_DEFAULTS.imageWidths,
    imageSizes: typeof p.imageSizes === 'string' && p.imageSizes.trim() && p.imageSizes.length <= 300 ? p.imageSizes.trim() : PERF_DEFAULTS.imageSizes,
    lazyNonCriticalImages: p.lazyNonCriticalImages !== false,
  };
}

let current: PerfSettings = PERF_DEFAULTS;
/** The effective settings (defaults until a settings screen overrides them through `setPerfSettings`). */
export const perfSettings = (): PerfSettings => current;
export function setPerfSettings(partial?: Partial<PerfSettings> | null): PerfSettings {
  current = resolvePerfSettings(partial);
  return current;
}

/**
 * The value after typing settles: every change restarts the timer, so only the last value is ever
 * handed to a search/filter query (the previous query's request is aborted by its signal, see
 * api/search.ts and api/views.ts). `ms` is clamped to a safe range.
 */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const wait = clampInt(ms, 0, 2000, PERF_DEFAULTS.searchDebounceMs);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setShown(value), wait);
    return () => clearTimeout(handle);
  }, [value, wait]);
  return shown;
}
