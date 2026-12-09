import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useVirtualRows } from './useVirtual';

describe('useVirtualRows aria', () => {
  it('reports the full row count and absolute row indexes (header counted)', () => {
    const { result } = renderHook(() => useVirtualRows(500));
    expect(result.current.on).toBe(true);
    expect(result.current.ariaRows()).toEqual({ 'aria-rowcount': 501 });
    expect(result.current.ariaRow(0)).toEqual({ 'aria-rowindex': 2 });
    expect(result.current.ariaRow(120)).toEqual({ 'aria-rowindex': 122 });
  });
  it('keeps the same contract below the windowing threshold', () => {
    const { result } = renderHook(() => useVirtualRows(10));
    expect(result.current.on).toBe(false);
    expect(result.current.ariaRows()).toEqual({ 'aria-rowcount': 11 });
  });
});
