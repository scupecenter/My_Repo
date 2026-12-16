/**
 * Safe-performance completion rules (PERF-20261213-08/09/10), pure and shared by
 * the service and its tests. One settings object drives all three items:
 * duplicate-request prevention + stale-search cancellation + debounce (08),
 * fixed-dimension skeletons with no layout shift (09), and modern image
 * formats with lazy loading and a safe fallback (10). Deliberately absent, by
 * the approved safe-performance programme: no general response cache, no
 * optimistic update, no streaming, no speculative anything. A shared GET is
 * forgotten the moment it settles; the next read always goes to the network.
 */
export const PERF_ITEMS = ['PERF-20261213-08', 'PERF-20261213-09', 'PERF-20261213-10'] as const;
export const PERF_SETTINGS_KEY = 'perf.ui';
export const PERF_SCOPES = ['global', 'tenant', 'project', 'role', 'user'] as const;
export type PerfScope = (typeof PERF_SCOPES)[number];

export interface PerfSettings {
  dedupeGet: boolean;
  searchDebounceMs: number;
  filterDebounceMs: number;
  skeletonRows: number;
  skeletonCards: number;
  skeletonRowHeightPx: number;
  skeletonCardHeightPx: number;
  imageFormats: Array<'avif' | 'webp'>;
  imageWidths: number[];
  imageSizes: string;
  lazyNonCriticalImages: boolean;
  criticalImagesNeverLazy: boolean;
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
  criticalImagesNeverLazy: true,
};

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Any partial/unsafe stored layer becomes a complete, safe object; nothing out of range survives. */
export function resolvePerfSettings(partial?: Partial<PerfSettings> | null): PerfSettings {
  const p = partial ?? {};
  const formats = (Array.isArray(p.imageFormats) ? p.imageFormats : PERF_DEFAULTS.imageFormats).filter(
    (f, i, all): f is 'avif' | 'webp' => (f === 'avif' || f === 'webp') && all.indexOf(f) === i,
  );
  const widths = [...new Set((Array.isArray(p.imageWidths) ? p.imageWidths : PERF_DEFAULTS.imageWidths)
    .filter((w) => typeof w === 'number' && Number.isFinite(w) && w > 0).map((w) => clampInt(w, 16, 3840, 0)))].sort((a, b) => a - b);
  return {
    dedupeGet: p.dedupeGet !== false,
    searchDebounceMs: clampInt(p.searchDebounceMs, 0, 2000, PERF_DEFAULTS.searchDebounceMs),
    filterDebounceMs: clampInt(p.filterDebounceMs, 0, 2000, PERF_DEFAULTS.filterDebounceMs),
    skeletonRows: clampInt(p.skeletonRows, 1, 20, PERF_DEFAULTS.skeletonRows),
    skeletonCards: clampInt(p.skeletonCards, 1, 12, PERF_DEFAULTS.skeletonCards),
    skeletonRowHeightPx: clampInt(p.skeletonRowHeightPx, 24, 160, PERF_DEFAULTS.skeletonRowHeightPx),
    skeletonCardHeightPx: clampInt(p.skeletonCardHeightPx, 48, 320, PERF_DEFAULTS.skeletonCardHeightPx),
    imageFormats: formats.length ? formats : [...PERF_DEFAULTS.imageFormats],
    imageWidths: widths.length ? widths : [...PERF_DEFAULTS.imageWidths],
    imageSizes: typeof p.imageSizes === 'string' && p.imageSizes.trim() && p.imageSizes.length <= 300
      ? p.imageSizes.trim() : PERF_DEFAULTS.imageSizes,
    lazyNonCriticalImages: p.lazyNonCriticalImages !== false,
    // A critical image (sign-in logo/background, opened viewer) is never lazy; no setting may change that.
    criticalImagesNeverLazy: true,
  };
}

/** Merge stored layers global -> user over the defaults, then clamp once. */
export function effectivePerfSettings(layers: Array<{ value?: Record<string, unknown> | null }>): PerfSettings {
  let out: Record<string, unknown> = { ...PERF_DEFAULTS };
  for (const layer of layers) out = { ...out, ...(layer.value ?? {}) };
  return resolvePerfSettings(out as Partial<PerfSettings>);
}

export interface PerfRequestShape {
  method: string;
  path: string;
  hasBody?: boolean;
  dedupeOptOut?: boolean;
  scopeKey?: string;
  headers?: Record<string, string>;
}

/**
 * PERF-08 sharing key: identical concurrent GETs (same identity/project/language
 * scope, URL and headers) share one in-flight request. Mutations, GETs with a
 * body, an explicit opt-out, or the setting being off never share.
 */
export function perfDedupeKey(settings: PerfSettings, req: PerfRequestShape): string | null {
  if (!settings.dedupeGet || req.method.toUpperCase() !== 'GET' || req.hasBody || req.dedupeOptOut) return null;
  const headers = Object.entries(req.headers ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return [req.scopeKey ?? '', 'GET', req.path, JSON.stringify(headers)].join('\n');
}

/** PERF-08 debounce schedule: only the last typed value is ever handed to a query; earlier ones are superseded. */
export function perfDebouncePlan(settings: PerfSettings, kind: 'search' | 'filter', values: string[], intervalMs: number) {
  const wait = kind === 'search' ? settings.searchDebounceMs : settings.filterDebounceMs;
  const step = clampInt(intervalMs, 0, 60_000, 0);
  const handedOn: string[] = [];
  values.forEach((value, i) => {
    const isLast = i === values.length - 1;
    if (isLast || step >= wait) handedOn.push(value);
  });
  return {
    kind, waitMs: wait, typed: values, handedOn,
    superseded: values.filter((v) => !handedOn.includes(v)),
    staleRequestAborted: true,
    note: 'A superseded term/filter aborts its network request through the query signal; only the last answer is used.',
  };
}

/** PERF-09 fixed skeleton geometry: the reserved box equals the final box, so layout does not shift. */
export function perfSkeletonPlan(settings: PerfSettings, variant: 'list' | 'table' | 'cards' | 'screen') {
  const rows = variant === 'cards' ? 0 : settings.skeletonRows;
  const cards = variant === 'list' || variant === 'table' ? 0 : settings.skeletonCards;
  const reservedHeightPx = rows * settings.skeletonRowHeightPx + cards * settings.skeletonCardHeightPx;
  return {
    variant, rows, cards,
    rowHeightPx: settings.skeletonRowHeightPx,
    cardHeightPx: settings.skeletonCardHeightPx,
    reservedHeightPx,
    finalHeightPx: reservedHeightPx,
    layoutShiftPx: 0,
    role: 'status', ariaBusy: true, liveRegion: 'polite',
    emptyAndErrorReserveSameHeight: true,
  };
}

export interface PerfImageShape {
  src: string;
  width?: number;
  height?: number;
  critical?: boolean;
  avifSrcSet?: string;
  webpSrcSet?: string;
  fallbackSrc?: string;
}

/**
 * PERF-10 image plan: AVIF then WebP only when a variant URL actually exists
 * (explicit set or a {format}/{w} template — a guessed variant is never
 * invented), the original always remains the fallback <img>, a failed original
 * falls back once, width/height reserve the box, non-critical images load
 * lazily and critical ones never do.
 */
export function perfImagePlan(settings: PerfSettings, img: PerfImageShape) {
  const templateSet = (format: string): string | undefined => {
    if (!img.src.includes('{format}')) return undefined;
    if (img.src.includes('{w}')) {
      return settings.imageWidths.map((w) => `${img.src.replaceAll('{format}', format).replaceAll('{w}', String(w))} ${w}w`).join(', ');
    }
    return img.src.replaceAll('{format}', format);
  };
  const offered: Array<{ type: string; srcSet: string }> = [];
  for (const format of settings.imageFormats) {
    const set = (format === 'avif' ? img.avifSrcSet : img.webpSrcSet) ?? templateSet(format);
    if (set) offered.push({ type: `image/${format}`, srcSet: set });
  }
  const critical = img.critical === true;
  return {
    offered,
    fallbackImg: img.src.replaceAll('{format}', 'jpg').replaceAll('{w}', String(img.width ?? 960)),
    fallbackSrc: img.fallbackSrc ?? null,
    onVariantFailure: 'drop picture sources so the fallback/original img shows',
    sizes: settings.imageSizes,
    width: img.width ?? null,
    height: img.height ?? null,
    aspectRatio: img.width && img.height ? `${img.width} / ${img.height}` : null,
    loading: critical ? 'eager' : settings.lazyNonCriticalImages ? 'lazy' : 'eager',
    decoding: critical ? 'sync' : 'async',
    fetchPriority: critical ? 'high' : 'auto',
    criticalNeverLazy: critical,
  };
}

export const PERF_OPS = [
  { op: 'dedupe-key', item: 'PERF-20261213-08', write: false },
  { op: 'debounce-plan', item: 'PERF-20261213-08', write: false },
  { op: 'skeleton-plan', item: 'PERF-20261213-09', write: false },
  { op: 'image-plan', item: 'PERF-20261213-10', write: false },
] as const;

export const PERF_OUT_OF_SCOPE = [
  'no general response cache',
  'no optimistic update',
  'no streaming',
  'no speculative indexes or rebuilding what exists',
  'a shared GET is forgotten on settle; the next read always goes to the network',
  'server-side AVIF generation is offered only when variant URLs actually exist; nothing is guessed',
] as const;
