import { describe, expect, it } from 'vitest';
import {
  PERF_DEFAULTS, effectivePerfSettings, perfDebouncePlan, perfDedupeKey,
  perfImagePlan, perfSkeletonPlan, resolvePerfSettings,
} from '../src/perf/perf.rules';

describe('perf settings (PERF-08/09/10)', () => {
  it('defaults are complete and safe; unsafe stored values are clamped, never trusted', () => {
    expect(resolvePerfSettings()).toEqual(PERF_DEFAULTS);
    const s = resolvePerfSettings({
      searchDebounceMs: 999_999, filterDebounceMs: -5, skeletonRows: 0, skeletonCards: 99,
      imageWidths: [1280, 320, 320, -1, 99_999], imageSizes: '  ',
    });
    expect(s.searchDebounceMs).toBe(2000);
    expect(s.filterDebounceMs).toBe(0);
    expect(s.skeletonRows).toBe(1);
    expect(s.skeletonCards).toBe(12);
    expect(s.imageWidths).toEqual([320, 1280, 3840]);
    expect(s.imageSizes).toBe(PERF_DEFAULTS.imageSizes);
    expect(s.criticalImagesNeverLazy).toBe(true);
  });

  it('stored layers merge global -> user over the defaults', () => {
    const s = effectivePerfSettings([
      { value: { searchDebounceMs: 400, skeletonRows: 8 } },
      { value: { searchDebounceMs: 120 } },
    ]);
    expect(s.searchDebounceMs).toBe(120);
    expect(s.skeletonRows).toBe(8);
    expect(s.filterDebounceMs).toBe(PERF_DEFAULTS.filterDebounceMs);
  });
});

describe('PERF-08 duplicate prevention and debounce', () => {
  it('identical concurrent GETs share; mutations, bodies and opt-outs never do', () => {
    const s = resolvePerfSettings();
    const a = perfDedupeKey(s, { method: 'GET', path: '/sites?limit=50', scopeKey: 'u1' });
    const b = perfDedupeKey(s, { method: 'GET', path: '/sites?limit=50', scopeKey: 'u1' });
    expect(a).toBe(b);
    expect(perfDedupeKey(s, { method: 'GET', path: '/sites?limit=50', scopeKey: 'u2' })).not.toBe(a);
    expect(perfDedupeKey(s, { method: 'POST', path: '/sites' })).toBeNull();
    expect(perfDedupeKey(s, { method: 'GET', path: '/sites', hasBody: true })).toBeNull();
    expect(perfDedupeKey(s, { method: 'GET', path: '/sites', dedupeOptOut: true })).toBeNull();
    expect(perfDedupeKey(resolvePerfSettings({ dedupeGet: false }), { method: 'GET', path: '/sites' })).toBeNull();
  });

  it('only the last typed value is handed on; the stale request is aborted', () => {
    const plan = perfDebouncePlan(resolvePerfSettings(), 'search', ['a', 'ab', 'abc'], 50);
    expect(plan.waitMs).toBe(250);
    expect(plan.handedOn).toEqual(['abc']);
    expect(plan.superseded).toEqual(['a', 'ab']);
    expect(plan.staleRequestAborted).toBe(true);
    expect(perfDebouncePlan(resolvePerfSettings(), 'filter', ['x', 'xy'], 500).handedOn).toEqual(['x', 'xy']);
  });
});

describe('PERF-09 fixed-dimension skeletons', () => {
  it('the reserved box equals the final box: zero layout shift, with aria', () => {
    for (const variant of ['list', 'table', 'cards', 'screen'] as const) {
      const plan = perfSkeletonPlan(resolvePerfSettings(), variant);
      expect(plan.reservedHeightPx).toBe(plan.finalHeightPx);
      expect(plan.layoutShiftPx).toBe(0);
      expect(plan.role).toBe('status');
      expect(plan.ariaBusy).toBe(true);
      expect(plan.emptyAndErrorReserveSameHeight).toBe(true);
    }
    expect(perfSkeletonPlan(resolvePerfSettings(), 'screen').reservedHeightPx).toBe(5 * 48 + 4 * 96);
  });
});

describe('PERF-10 modern images, lazy load, safe fallback', () => {
  it('offers AVIF then WebP only when variants exist, original always the fallback', () => {
    const s = resolvePerfSettings();
    const plan = perfImagePlan(s, { src: '/media/photo.{format}?w={w}', width: 640, height: 480 });
    expect(plan.offered.map((o) => o.type)).toEqual(['image/avif', 'image/webp']);
    expect(plan.offered[0]!.srcSet).toContain('320w');
    expect(plan.fallbackImg).toBe('/media/photo.jpg?w=640');
    expect(plan.aspectRatio).toBe('640 / 480');
    expect(plan.loading).toBe('lazy');
    const plain = perfImagePlan(s, { src: '/media/photo.jpg' });
    expect(plain.offered).toEqual([]);
    expect(plain.fallbackImg).toBe('/media/photo.jpg');
  });

  it('a critical image is eager, high priority and never lazy', () => {
    const plan = perfImagePlan(resolvePerfSettings(), { src: '/logo.png', critical: true, fallbackSrc: '/logo-fallback.png' });
    expect(plan.loading).toBe('eager');
    expect(plan.fetchPriority).toBe('high');
    expect(plan.criticalNeverLazy).toBe(true);
    expect(plan.fallbackSrc).toBe('/logo-fallback.png');
  });
});
