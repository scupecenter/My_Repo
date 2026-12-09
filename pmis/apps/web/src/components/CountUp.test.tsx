import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountUp } from './CountUp';

/** UX-14: the count-up runs once on first load; refreshes and revisits swap quietly. */

let polish = { enabled: true, countUp: true, skeleton: true, charts: true, subtle: false, countUpMs: 600, shimmer: true };
vi.mock('@/lib/loadingPolish', () => ({ useLoadingPolish: () => polish }));
let reduced = false;
vi.mock('@/lib/motion', () => ({ motionReduced: () => reduced }));

const fmt = (n: number) => String(Math.round(n));

let cbs: Map<number, FrameRequestCallback>;
let now: number;
beforeEach(() => {
  polish = { enabled: true, countUp: true, skeleton: true, charts: true, subtle: false, countUpMs: 600, shimmer: true };
  reduced = false;
  cbs = new Map();
  now = 1000;
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cbs.set(++id, cb); return id; });
  vi.stubGlobal('cancelAnimationFrame', (i: number) => { cbs.delete(i); });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const step = (ms: number) => {
  now += ms;
  const list = [...cbs.values()];
  cbs.clear();
  act(() => list.forEach((cb) => cb(now)));
};

describe('CountUp (UX-14)', () => {
  it('counts from zero to the value once when the first load arrives', () => {
    const { rerender } = render(<CountUp value={null} format={fmt} data-testid="n" />);
    expect(cbs.size).toBe(0); // nothing to show yet
    rerender(<CountUp value={100} format={fmt} data-testid="n" />); // the data arrives
    expect(cbs.size).toBe(1); // the animation is running
    step(300); // halfway: ease-out cubic -> 87.5 -> 88
    expect(screen.getByTestId('n').textContent).toBe('88');
    step(300); // done
    expect(screen.getByTestId('n').textContent).toBe('100');
    expect(cbs.size).toBe(0);
  });

  it('does not count again when a refresh brings the same value', () => {
    const { rerender } = render(<CountUp value={100} format={fmt} data-testid="n" />);
    step(600);
    rerender(<CountUp value={100} format={fmt} data-testid="n" />);
    expect(cbs.size).toBe(0);
    expect(screen.getByTestId('n').textContent).toBe('100');
  });

  it('swaps a changed value quietly, with no count-up', () => {
    const { rerender } = render(<CountUp value={100} format={fmt} data-testid="n" />);
    step(600);
    rerender(<CountUp value={250} format={fmt} data-testid="n" />);
    expect(cbs.size).toBe(0);
    expect(screen.getByTestId('n').textContent).toBe('250');
  });

  it('shows the final number at once when the polish is off or motion is reduced', () => {
    polish = { enabled: false, countUp: false, skeleton: false, charts: false, subtle: false, countUpMs: 600, shimmer: false };
    const { rerender } = render(<CountUp value={null} format={fmt} data-testid="n" />);
    rerender(<CountUp value={100} format={fmt} data-testid="n" />);
    expect(cbs.size).toBe(0);
    expect(screen.getByTestId('n').textContent).toBe('100');
  });

  it('shows the final number at once under reduced motion', () => {
    reduced = true;
    const { rerender } = render(<CountUp value={null} format={fmt} data-testid="n" />);
    rerender(<CountUp value={100} format={fmt} data-testid="n" />);
    expect(cbs.size).toBe(0);
    expect(screen.getByTestId('n').textContent).toBe('100');
  });

  it('renders the placeholder for a missing value', () => {
    render(<CountUp value={null} format={fmt} data-testid="n" />);
    expect(screen.getByTestId('n').textContent).toBe('–');
    expect(cbs.size).toBe(0);
  });
});
