import { act, renderHook } from '@testing-library/react';
import type { UIEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { useVirtualRows } from './useVirtual';

const scroll = (top: number) => ({ currentTarget: { scrollTop: top } }) as unknown as UIEvent<HTMLElement>;

describe('useVirtualRows (N-022 table windowing)', () => {
  it('renders every row below the threshold: no window, no spacers, no scroll handler', () => {
    const { result } = renderHook(() => useVirtualRows(100, 40, 150, 720));
    expect(result.current.on).toBe(false);
    expect(result.current.start).toBe(0);
    expect(result.current.end).toBe(100);
    expect(result.current.padTop).toBe(0);
    expect(result.current.padBottom).toBe(0);
    expect(result.current.onScroll).toBeUndefined();
  });

  it('windows the rows above the threshold and keeps the scroll height in the spacers', () => {
    const { result } = renderHook(() => useVirtualRows(500, 40, 150, 720));
    const r = result.current;
    expect(r.on).toBe(true);
    expect(r.start).toBe(0);
    expect(r.end).toBe(Math.ceil(720 / 40) + 6);
    expect(r.padTop).toBe(0);
    expect(r.padBottom).toBe((500 - Math.ceil(720 / 40) - 6) * 40);
    expect(r.onScroll).toBeDefined();
  });

  it('moves the window with the scroll position', () => {
    const { result } = renderHook(() => useVirtualRows(500, 40, 150, 720));
    act(() => {
      result.current.onScroll!(scroll(4000));
    });
    const r = result.current;
    expect(r.start).toBe(Math.floor(4000 / 40) - 6);
    expect(r.end).toBe(Math.ceil((4000 + 720) / 40) + 6);
    expect(r.padTop).toBe((Math.floor(4000 / 40) - 6) * 40);
    expect(r.padBottom).toBe((500 - Math.ceil((4000 + 720) / 40) - 6) * 40);
  });
});
