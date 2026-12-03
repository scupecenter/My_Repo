import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useVirtual } from './useVirtual';

describe('useVirtual while printing', () => {
  it('windows the rows on screen and renders every loaded row between beforeprint and afterprint', () => {
    const { result } = renderHook(() => useVirtual(500, 40, 400));
    expect(result.current.start).toBe(0);
    expect(result.current.end).toBeLessThan(30);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(result.current.end).toBe(500);
    expect(result.current.printing).toBe(true);
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(result.current.end).toBeLessThan(30);
    expect(result.current.printing).toBe(false);
  });
});
