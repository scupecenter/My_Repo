import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SiteGantt } from './SiteGantt';

const node = (code: string, planned?: string, actual?: string) => ({ code, kind: 'milestone', name_en: code, state: 'planned', planned_date: planned, actual_date: actual });

describe('SiteGantt', () => {
  it('draws the dependency lines, flags an order conflict and shows the today line', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-02-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-dep-B').getAttribute('data-conflict')).toBe('false');
    expect(screen.getByTestId('gantt-dep-C').getAttribute('data-conflict')).toBe('true');
    expect(screen.queryByTestId('gantt-dep-A')).toBeNull();
    expect(screen.getByTestId('gantt-conflicts')).toBeTruthy();
    expect(screen.getByTestId('gantt-today')).toBeTruthy();
  });
  it('renders nothing without dates', () => {
    const { container } = render(<SiteGantt site={{ pipeline: [node('A')] } as never} />);
    expect(container.innerHTML).toBe('');
  });
  it('marks the open stages as the critical path and says which one added the most delay', () => {
    const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-01' }, { ...node('C', '2026-04-01'), baseline_date: '2026-03-25' }] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-row-A').getAttribute('data-critical')).toBe('false');
    expect(screen.getByTestId('gantt-row-B').getAttribute('data-critical')).toBe('true');
    expect(screen.getByTestId('gantt-row-C').getAttribute('data-critical')).toBe('true');
    expect(screen.getByTestId('gantt-critical-summary')).toBeTruthy();
  });

  it('what-if draws ghosts for the stages that would move and nothing is saved', () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-03-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-whatif-result')).toBeNull();
    fireEvent.change(screen.getByTestId('gantt-whatif-stage'), { target: { value: 'B' } });
    fireEvent.change(screen.getByTestId('gantt-whatif-days'), { target: { value: '10' } });
    expect(screen.getByTestId('gantt-whatif-result')).toBeTruthy();
    expect(screen.getByTestId('gantt-ghost-B')).toBeTruthy();
    expect(screen.getByTestId('gantt-ghost-C')).toBeTruthy();
    expect(screen.queryByTestId('gantt-ghost-A')).toBeNull();
    fireEvent.click(screen.getByTestId('gantt-whatif-reset'));
    expect(screen.queryByTestId('gantt-ghost-B')).toBeNull();
  });

  it('switches to the network layout: the same stages as boxes, a red arrow where the order is broken (C-092)', async () => {
    const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01'), node('C', '2026-02-20')] } as never;
    render(<SiteGantt site={site} today="2026-02-25" />);
    await userEvent.click(screen.getByTestId('gantt-view-network'));
    expect(screen.getByTestId('net-node-A')).toBeTruthy();
    expect(screen.getByTestId('net-edge-B').getAttribute('data-conflict')).toBe('false');
    expect(screen.getByTestId('net-edge-C').getAttribute('data-conflict')).toBe('true');
    expect(screen.queryByTestId('gantt-row-A')).toBeNull();
  });
  it('shows the float of each open stage, marks it near critical or critical, and hides it when switched off (GAP2-03)', () => {
    const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-25' }, { ...node('C', '2026-04-01'), baseline_date: '2026-03-27' }] } as never;
    const { unmount } = render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-float-A')).toBeNull();
    expect(screen.getByTestId('gantt-float-C').getAttribute('data-float-state')).toBe('critical');
    expect(screen.getByTestId('gantt-cpm-summary')).toBeTruthy();
    expect(screen.getByTestId('gantt-cpm-negative')).toBeTruthy();
    unmount();
    render(<SiteGantt site={site} today="2026-02-25" cpm={{ show_float: false }} />);
    expect(screen.queryByTestId('gantt-float-C')).toBeNull();
  });
});

describe('SiteGantt options (V-4)', () => {
  const site = { pipeline: [node('A', undefined, '2026-02-10'), node('B', '2026-03-01')] } as never;
  it('draws a ghost bar from the baseline to the current date and an elbow connector', () => {
    const withBase = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-05' }, { ...node('B', '2026-02-20'), baseline_date: '2026-02-25' }] } as never;
    render(<SiteGantt site={withBase} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-ghost-A').getAttribute('data-slip')).toBe('late');
    expect(screen.getByTestId('gantt-ghost-B').getAttribute('data-slip')).toBe('early');
    expect(screen.getByTestId('gantt-dep-v-B')).toBeTruthy();
  });
  it('hides the connectors and the ghost bars when the settings are off', () => {
    const withBase = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-05' }, node('B', '2026-03-01')] } as never;
    render(<SiteGantt site={withBase} today="2026-02-25" showDeps={false} showGhost={false} />);
    expect(screen.queryByTestId('gantt-ghost-A')).toBeNull();
    expect(screen.queryByTestId('gantt-dep-B')).toBeNull();
    expect(screen.queryByTestId('gantt-dep-v-B')).toBeNull();
    expect(screen.queryByTestId('gantt-conflicts')).toBeNull();
  });
  it('no ghost bar without a baseline or when the date is the baseline', () => {
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId(/^gantt-ghost-/)).toBeNull();
  });
});

describe('SiteGantt critical path switch (UX-8, the path itself is #588)', () => {
  const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-01' }] } as never;
  it('shows the critical path by default and hides it when the setting is off', () => {
    const { unmount } = render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.getByTestId('gantt-critical-summary')).toBeTruthy();
    unmount();
    render(<SiteGantt site={site} today="2026-02-25" showCritical={false} />);
    expect(screen.queryByTestId('gantt-critical-summary')).toBeNull();
    expect(screen.getByTestId('gantt-row-B').getAttribute('data-critical')).toBe('false');
  });
});

describe('SiteGantt saved baseline (V-4)', () => {
  const site = { pipeline: [{ ...node('A', undefined, '2026-02-10'), baseline_date: '2026-02-01' }, { ...node('B', '2026-03-20'), baseline_date: '2026-03-01' }] } as never;
  it('lists the saved plans and draws the ghost bars against the picked one', async () => {
    const picks: string[] = [];
    const { rerender } = render(<SiteGantt site={site} today="2026-02-25" plans={[{ id: 'p1', label: 'Plan Q1' }]} onPlan={(id) => picks.push(id)} />);
    expect(screen.getByTestId('gantt-ghost-B').getAttribute('title')).toBe('gantt.ghost_late');
    await userEvent.selectOptions(screen.getByTestId('gantt-baseline-pick'), 'p1');
    expect(picks).toEqual(['p1']);
    rerender(<SiteGantt site={site} today="2026-02-25" plans={[{ id: 'p1', label: 'Plan Q1' }]} planId="p1" onPlan={() => undefined} saved={{ A: '2026-02-10', B: '2026-03-20' }} />);
    expect(screen.queryByTestId('gantt-ghost-B')).toBeNull();
    expect(screen.getByTestId('gantt-baseline-note')).toBeTruthy();
  });
  it('has no picker without saved plans', () => {
    render(<SiteGantt site={site} today="2026-02-25" />);
    expect(screen.queryByTestId('gantt-baseline-pick')).toBeNull();
  });
});
