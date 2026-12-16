import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERF_DEFAULTS, resolvePerfSettings, setPerfSettings, useDebouncedValue } from './perf';

describe('perf settings', () => {
  afterEach(() => { setPerfSettings(null); vi.useRealTimers(); });

  it('defaults are complete and safe', () => {
    const s = resolvePerfSettings();
    expect(s).toEqual(PERF_DEFAULTS);
    expect(s.dedupeGet).toBe(true);
    expect(s.imageFormats).toEqual(['avif', 'webp']);
  });

  it('clamps unsafe values instead of trusting them', () => {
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
  });
});

describe('useDebouncedValue', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('only the last typed value is handed on', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 250), { initialProps: { v: 'a' } });
    rerender({ v: 'ab' });
    act(() => { vi.advanceTimersByTime(200); });
    rerender({ v: 'abc' });
    act(() => { vi.advanceTimersByTime(249); });
    expect(result.current).toBe('a');
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe('abc');
  });
});
