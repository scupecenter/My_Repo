import { render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LazyBlock } from './LazyBlock';

describe('LazyBlock (DB-P6)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('shows a skeleton and mounts the card only when it comes into view', () => {
    let cb: (e: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal('IntersectionObserver', class { constructor(c: typeof cb) { cb = c; } observe() {} disconnect() {} });
    const mount = vi.fn();
    const Card = () => { mount(); return <p>card</p>; };
    render(<LazyBlock><Card /></LazyBlock>);
    expect(screen.getByTestId('dash-lazy-skeleton')).toBeTruthy();
    expect(mount).not.toHaveBeenCalled();
    act(() => cb([{ isIntersecting: true }]));
    expect(screen.getByText('card')).toBeTruthy();
    expect(mount).toHaveBeenCalled();
  });
  it('mounts at once when eager or without IntersectionObserver', () => {
    render(<LazyBlock eager><p>now</p></LazyBlock>);
    expect(screen.getByText('now')).toBeTruthy();
  });
});
