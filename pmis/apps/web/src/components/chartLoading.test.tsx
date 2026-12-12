import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setExtra } from '@/lib/uiExtras';
import { applyMotion } from '@/lib/motion';
import { ChartSkeleton } from './ChartSkeleton';

const setOption = vi.fn();
vi.mock('@/lib/echarts', () => ({
  init: () => ({ setOption, on: () => undefined, resize: () => undefined, dispose: () => undefined }),
}));

afterEach(() => { applyMotion('auto'); act(() => { setExtra('chart_polish', false); }); setOption.mockClear(); });
beforeEach(() => { applyMotion('auto'); });

/** UX-14: the placeholder has the shape of the chart kind, and the chart replaces it at the same size. */
describe('chart skeleton by kind', () => {
  it('draws bars, a polyline or a ring', () => {
    const { rerender } = render(<ChartSkeleton kind="bar" testid="sk" />);
    expect(screen.getAllByTestId('sk-bar')).toHaveLength(7);
    rerender(<ChartSkeleton kind="line" testid="sk" />);
    expect(screen.getByTestId('sk-line')).toBeInTheDocument();
    expect(screen.queryByTestId('sk-bar')).toBeNull();
    rerender(<ChartSkeleton kind="pie" testid="sk" />);
    expect(screen.getByTestId('sk-ring')).toBeInTheDocument();
    expect(screen.getByTestId('sk')).toHaveAttribute('aria-busy', 'true');
  });
  it('is static when motion is reduced', () => {
    render(<ChartSkeleton testid="sk" />);
    expect(screen.getByTestId('sk')).toHaveAttribute('data-shimmer', 'on');
    applyMotion('reduced');
    render(<ChartSkeleton testid="sk2" />);
    expect(screen.getByTestId('sk2')).toHaveAttribute('data-shimmer', 'off');
    expect(screen.getByTestId('sk2').className).not.toContain('motion-shimmer');
  });
});

describe('EChart loading and entrance', () => {
  it('shows the skeleton of its kind until the first draw, then the chart alone', async () => {
    const { EChart } = await import('./EChart');
    render(<EChart build={() => ({ series: [{ type: 'bar' }] })} label="Demo" testid="c" kind="line" />);
    expect(screen.getByTestId('c-skeleton')).toHaveAttribute('data-kind', 'line');
    await waitFor(() => expect(screen.queryByTestId('c-skeleton')).toBeNull());
    expect(screen.getByTestId('c')).toHaveAttribute('role', 'img');
    expect(setOption).toHaveBeenCalled();
  });
  it('rebuilds on every refresh by default, and merges the same chart when smooth updates are on', async () => {
    const { EChart } = await import('./EChart');
    const b1 = () => ({ series: [{ type: 'bar', data: [1] }] });
    const b2 = () => ({ series: [{ type: 'bar', data: [2] }] });
    const r = render(<EChart build={b1} label="Demo" testid="c" />);
    await waitFor(() => expect(screen.queryByTestId('c-skeleton')).toBeNull());
    setOption.mockClear();
    r.rerender(<EChart build={b2} label="Demo" testid="c" />);
    expect(setOption.mock.calls.at(-1)?.[1]).toBe(true); // off: replaces, as before
    act(() => { setExtra('chart_polish', true); });
    setOption.mockClear();
    const b3 = () => ({ series: [{ type: 'bar', data: [3] }] });
    r.rerender(<EChart build={b3} label="Demo" testid="c" />);
    expect(setOption.mock.calls.at(-1)?.[1]).toBe(false); // on, same shape: merges, values slide
    const b4 = () => ({ series: [{ type: 'line', data: [3] }] });
    r.rerender(<EChart build={b4} label="Demo" testid="c" />);
    expect(setOption.mock.calls.at(-1)?.[1]).toBe(true); // shape changed: rebuilds
  });
  it('the smooth-updates switch starts off', async () => {
    const { getExtra } = await import('@/lib/uiExtras');
    expect(getExtra('chart_polish')).toBe(false);
    expect(getExtra('chart_png')).toBe(true);
  });
});
