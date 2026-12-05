import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import '@/i18n';
import { setLoadingPolish } from '@/lib/loadingPolish';
import type { Palette } from '@/components/EChart';

/** UX-14: the chart half of the unified loading rule - a chart-shaped skeleton until the engine arrives, the entrance once, quiet value slides after. */

interface Call { option: Record<string, unknown>; notMerge?: boolean }
const calls: Call[] = [];
vi.mock('@/lib/echarts', () => ({
  init: () => ({
    setOption: (o: Record<string, unknown>, nm?: boolean) => { calls.push({ option: o, notMerge: nm }); },
    resize: () => undefined,
    dispose: () => undefined,
    on: () => undefined,
  }),
}));

import { EChart, skeletonKindOf } from '@/components/EChart';

const bars = (vals: number[]) => (p: Palette) => ({
  xAxis: { type: 'category', data: vals.map((_, i) => `c${i}`) },
  yAxis: { type: 'value' },
  series: [{ type: 'bar', data: vals, itemStyle: { color: p.accent } }],
});
const ring = (vals: number[]) => (p: Palette) => ({ series: [{ type: 'pie', data: vals.map((v, i) => ({ name: `c${i}`, value: v, itemStyle: { color: p.accent } })) }] });

beforeEach(async () => {
  calls.length = 0;
  setLoadingPolish({ enabled: true, level: 'full' });
  await i18n.changeLanguage('en');
});
afterEach(() => setLoadingPolish({ enabled: true, level: 'full' }));

describe('EChart loading polish (UX-14)', () => {
  it('holds a chart-shaped skeleton until the engine is ready', async () => {
    render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    const sk = screen.getByTestId('ch-loading');
    expect(sk).toHaveAttribute('data-variant', 'chart');
    expect(sk.querySelectorAll('.motion-shimmer').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId('ch-loading')).toBeNull());
    expect(screen.getByTestId('ch')).toHaveAttribute('role', 'img');
  });

  it('draws the entrance once, then slides new values instead of redrawing', async () => {
    const r = render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.notMerge).toBe(true);
    r.rerender(<EChart build={bars([3, 4])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]!.notMerge).toBe(false);
    expect(JSON.stringify(calls[1]!.option)).toContain('[3,4]');
  });

  it('rebuilds when the chart shape changes (bars to a ring), because a merge cannot morph them', async () => {
    const r = render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(1));
    r.rerender(<EChart build={ring([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]!.notMerge).toBe(true);
  });

  it('freezes the motion when the loading polish is switched off', async () => {
    setLoadingPolish({ enabled: false, level: 'full' });
    render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.option.animation).toBe(false);
  });

  it('shortens the motion at the subtle level', async () => {
    setLoadingPolish({ enabled: true, level: 'subtle' });
    render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.option.animationDuration).toBe(300);
  });

  it('a level change after the draw only retunes the motion, without a rebuild', async () => {
    render(<EChart build={bars([1, 2])} label="x" testid="ch" />);
    await waitFor(() => expect(calls.length).toBe(1));
    act(() => setLoadingPolish({ enabled: false, level: 'full' }));
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]!.notMerge).toBe(false);
    expect(calls[1]!.option.animation).toBe(false);
  });
});

describe('EChart skeleton kind by chart kind (UX-14 gap on #1905)', () => {
  const line = (p: Palette) => ({ xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' }, series: [{ type: 'line', data: [1, 2], lineStyle: { color: p.accent } }] });

  it('derives the kind from the first series of the built option', () => {
    expect(skeletonKindOf({ series: [{ type: 'line' }] })).toBe('line');
    expect(skeletonKindOf({ series: [{ type: 'pie' }] })).toBe('pie');
    expect(skeletonKindOf({ series: { type: 'bar' } })).toBe('bar');
    expect(skeletonKindOf({})).toBe('bar');
    expect(skeletonKindOf(undefined)).toBe('bar');
  });

  it('a bar chart shows bars, a line chart a line with points, a ring chart a ring', () => {
    const { unmount } = render(<EChart build={bars([1, 2])} label="x" testid="kb" />);
    expect(screen.getByTestId('kb-loading')).toHaveAttribute('data-chart-kind', 'bar');
    expect(screen.queryByTestId('kb-loading-line')).toBeNull();
    unmount();
    const l = render(<EChart build={line} label="x" testid="kl" />);
    expect(screen.getByTestId('kl-loading')).toHaveAttribute('data-chart-kind', 'line');
    expect(screen.getByTestId('kl-loading-line').querySelectorAll('circle')).toHaveLength(6);
    l.unmount();
    render(<EChart build={ring([1, 2])} label="x" testid="kp" />);
    expect(screen.getByTestId('kp-loading')).toHaveAttribute('data-chart-kind', 'pie');
    expect(screen.getByTestId('kp-loading-ring')).toBeInTheDocument();
  });

  it('an explicit kind wins over the built option', () => {
    render(<EChart build={bars([1, 2])} kind="pie" label="x" testid="kx" />);
    expect(screen.getByTestId('kx-loading')).toHaveAttribute('data-chart-kind', 'pie');
  });

  it('keeps aria-busy and is static (no shimmer class) when the loading polish is off', () => {
    setLoadingPolish({ enabled: false, level: 'full' });
    render(<EChart build={line} label="x" testid="ks" />);
    const sk = screen.getByTestId('ks-loading');
    expect(sk).toHaveAttribute('aria-busy', 'true');
    expect(sk.innerHTML).not.toContain('motion-shimmer');
  });
});

